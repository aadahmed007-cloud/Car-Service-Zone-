import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { uploadedFiles } from '../db/schema.ts';
import {
  getInvoiceByIdForWorkspace,
  getPaginatedInvoices,
  getWorkspaceBootstrap,
  getWorkspaceReportsData,
} from '../db/queries.ts';
import { requireAuth, requireRole, type AuthRequest } from '../middleware/auth.ts';
import { sanitizeHttpError } from './security.ts';
import {
  computeInvoiceValuesWithExecutor,
} from './workshopFinance.ts';
import { backupRouter } from './routes/backupRouter.ts';
import { bookingsRouter } from './routes/bookingsRouter.ts';
import { customersVehiclesRouter } from './routes/customersVehiclesRouter.ts';
import { expensesCashBoxRouter } from './routes/expensesCashBoxRouter.ts';
import { invoicesPaymentsRouter } from './routes/invoicesPaymentsRouter.ts';
import { partsRouter } from './routes/partsRouter.ts';
import { settingsRouter } from './routes/settingsRouter.ts';
import { staffAdminRouter } from './routes/staffAdminRouter.ts';
import { suppliersPurchasingRouter } from './routes/suppliersPurchasingRouter.ts';
import { workOrdersRouter } from './routes/workOrdersRouter.ts';
import { UPLOAD_ROOT, parseParamId } from './routes/routeHelpers.ts';

async function computeInvoiceValues(
  workspaceId: number,
  subtotal: number,
  requestedDiscount: number,
) {
  return computeInvoiceValuesWithExecutor(db, workspaceId, subtotal, requestedDiscount);
}

export const publicLogoRouter = Router();

// Serves validated uploaded raster logos outside public/ with safe headers (no SVG/HTML execution)
publicLogoRouter.get('/logo/:id', async (req, res) => {
  const id = parseParamId(req.params.id, res);
  if (!id) return;
  try {
    const [row] = await db.select().from(uploadedFiles).where(eq(uploadedFiles.id, id)).limit(1);
    if (!row) {
      res.status(404).end();
      return;
    }
    if (path.basename(row.storageName) !== row.storageName) {
      res.status(400).end();
      return;
    }
    const targetPath = path.resolve(UPLOAD_ROOT, row.storageName);
    if (!targetPath.startsWith(UPLOAD_ROOT + path.sep)) {
      res.status(400).end();
      return;
    }
    const content = await fs.readFile(targetPath);
    res.setHeader('Content-Type', row.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(content);
  } catch {
    res.status(404).end();
  }
});

export const apiRouter = Router();

// All routes below require verified Firebase Auth Bearer ID token
apiRouter.use(requireAuth);

apiRouter.get('/me', (req: AuthRequest, res) => {
  res.json({ user: req.authUser });
});

apiRouter.get('/bootstrap', async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const data = await getWorkspaceBootstrap(user.workspaceId, user.role);
    res.json({ user, data });
  } catch (err) {
    res.status(500).json({ error: sanitizeHttpError(err) });
  }
});

apiRouter.get(
  '/invoices',
  requireRole('owner', 'accountant', 'receptionist'),
  async (req: AuthRequest, res) => {
    const user = req.authUser!;
    try {
      const pageRaw = Number(req.query.page ?? 1);
      const limitRaw = Number(req.query.limit ?? 50);
      const statusRaw = typeof req.query.status === 'string' ? req.query.status : 'all';
      const qRaw = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
      const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
      const limit = Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(100, Math.floor(limitRaw)) : 50;
      const status =
        statusRaw === 'paid' || statusRaw === 'pending' || statusRaw === 'cancelled'
          ? statusRaw
          : 'all';

      const result = await getPaginatedInvoices(user.workspaceId, {
        page,
        limit,
        status,
        q: qRaw,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: sanitizeHttpError(err) });
    }
  },
);

apiRouter.get(
  '/invoices/:id',
  requireRole('owner', 'accountant', 'receptionist'),
  async (req: AuthRequest, res) => {
    const id = parseParamId(req.params.id, res);
    if (!id) return;
    const user = req.authUser!;
    try {
      const invoice = await getInvoiceByIdForWorkspace(user.workspaceId, id);
      if (!invoice) {
        res.status(404).json({ error: 'الفاتورة غير موجودة.' });
        return;
      }
      res.json({ invoice });
    } catch (err) {
      res.status(500).json({ error: sanitizeHttpError(err) });
    }
  },
);

apiRouter.get(
  '/reports/data',
  requireRole('owner', 'accountant', 'receptionist'),
  async (req: AuthRequest, res) => {
    const user = req.authUser!;
    try {
      const data = await getWorkspaceReportsData(user.workspaceId, user.role);
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: sanitizeHttpError(err) });
    }
  },
);

// ---- ACTIVITY LOGS, SETTINGS & SECURE LOGO UPLOAD ----
apiRouter.use(settingsRouter);

// ---- CUSTOMERS & VEHICLES ----
apiRouter.use(customersVehiclesRouter);

// ---- PARTS / INVENTORY ----
apiRouter.use(partsRouter);

// ---- SUPPLIERS & PURCHASE ORDERS ----
apiRouter.use(suppliersPurchasingRouter);

// ---- WORK ORDERS ----
apiRouter.use(workOrdersRouter);

// ---- INVOICES & PAYMENTS (SERVER-COMPUTED TOTALS) ----
apiRouter.use(invoicesPaymentsRouter);

// ---- EXPENSES & CASH BOX ----
apiRouter.use(expensesCashBoxRouter);

// ---- SERVICE BOOKINGS & QUOTES ----
apiRouter.use(bookingsRouter);

// ---- STAFF / TECHNICIANS & ADMIN (OWNER ONLY) ----
apiRouter.use(staffAdminRouter);

// ---- NOTIFICATIONS, BACKUP & CLEAR ALL DATA ----
apiRouter.use(backupRouter);
