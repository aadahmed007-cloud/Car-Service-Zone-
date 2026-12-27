import 'dotenv/config';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { sql } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import { apiRouter, publicLogoRouter } from './src/server/apiRouter.ts';
import { authRouter } from './src/server/authRouter.ts';
import { parseAllowedEmails } from './src/middleware/auth.ts';
import { buildAllowedOrigins, enforceSameOriginForMutations, getClientIp, logSecurityEvent } from './src/server/security.ts';
import { PgRateLimitStore } from './src/server/pgRateLimitStore.ts';

const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

// Warn loudly in production when runtime secrets/config are missing while keeping endpoints fail-closed (HTTP 403/500)
// instead of exiting before binding PORT (which causes Cloud Run HEALTH_CHECK_CONTAINER_ERROR).
if (isProduction) {
  const requiredVars = ['SQL_HOST', 'SQL_USER', 'SQL_PASSWORD', 'SQL_DB_NAME'];
  const missing = requiredVars.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    console.error('[STARTUP WARNING] Missing runtime database environment variables:', missing.join(', '));
  }
  if (parseAllowedEmails().size === 0) {
    console.error('[STARTUP WARNING] ALLOWED_EMAILS is missing or empty in production; new Google sign-ins will remain blocked (HTTP 403) until configured.');
  }
  const ownerSetupToken = (process.env['OWNER_SETUP_TOKEN'] ?? '').trim();
  if (ownerSetupToken.length < 24) {
    console.error('[STARTUP WARNING] OWNER_SETUP_TOKEN is missing or shorter than 24 characters in production; POST /api/auth/setup will remain blocked (HTTP 403) until configured.');
  }
  const hmacSecret = (process.env['BACKUP_TOKEN_SECRET'] ?? process.env['SESSION_SECRET'] ?? '').trim();
  if (hmacSecret.length < 32) {
    console.error('[STARTUP WARNING] BACKUP_TOKEN_SECRET / SESSION_SECRET is missing or shorter than 32 characters in production; pre-restore backup tokens require a stable configured secret.');
  }
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Strict CORS allowlist (never '*' with authenticated APIs)
const allowedOrigins = buildAllowedOrigins();
const allowedHosts = new Set<string>();
for (const origin of allowedOrigins) {
  try {
    allowedHosts.add(new URL(origin).host.toLowerCase());
  } catch {
    // ignore invalid origin
  }
}

// Enforce HTTPS redirect behind reverse proxy in production (validated against allowed hosts to prevent Host Header Injection)
if (isProduction) {
  app.use((req, res, next) => {
    const proto = req.headers['x-forwarded-proto'];
    if (proto === 'http') {
      const rawHost = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
      const normalizedHost = rawHost.toLowerCase();
      const hostName = normalizedHost.split(':')[0] || '';
      const isLoopback = hostName === '127.0.0.1' || hostName === 'localhost' || hostName === '[::1]';
      if (isLoopback || req.path === '/api/health') {
        next();
        return;
      }
      if (normalizedHost && allowedHosts.has(normalizedHost)) {
        res.redirect(301, `https://${rawHost}${req.originalUrl}`);
        return;
      }
      if (allowedHosts.size > 0) {
        const canonicalOrigin = [...allowedOrigins].find((o) => o.startsWith('https://'));
        if (canonicalOrigin) {
          res.redirect(301, `${canonicalOrigin}${req.originalUrl}`);
          return;
        }
      }
    }
    next();
  });
}

// Security headers (CSP, HSTS, nosniff, referrer policy, frame-ancestors compatible with AI Studio preview & popups)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: isProduction
          ? ["'self'", 'https://apis.google.com', 'https://www.gstatic.com']
          : ["'self'", "'unsafe-inline'", "'unsafe-eval'", 'https://apis.google.com', 'https://www.gstatic.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: isProduction
          ? ["'self'", 'data:', 'blob:']
          : ["'self'", 'data:', 'blob:', 'https:', 'http:'],
        connectSrc: [
          "'self'",
          'https://identitytoolkit.googleapis.com',
          'https://securetoken.googleapis.com',
          'https://www.googleapis.com',
          'https://firebase.googleapis.com',
          'https://apis.google.com',
        ],
        frameSrc: [
          "'self'",
          'https://*.firebaseapp.com',
          'https://accounts.google.com',
        ],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors:
          process.env['ALLOW_IFRAME_PREVIEW'] === 'false'
            ? ["'self'"]
            : [
                "'self'",
                'https://aistudio.google.com',
                'https://*.google.com',
                'https://*.googleusercontent.com',
                'https://*.run.app',
              ],
        upgradeInsecureRequests: isProduction ? [] : null,
      },
    },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginEmbedderPolicy: false,
    hsts: isProduction
      ? { maxAge: 31536000, includeSubDomains: true, preload: false }
      : false,
    frameguard: false,
    noSniff: true,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }),
);

// Additional defense-in-depth Permissions-Policy header
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  next();
});

// Block access to exposed sensitive/internal paths before any static handler.
// Decode URL-encoding safely first so /%2eenv or /%2egit cannot bypass the filter.
// Note: /node_modules is blocked in production, while Vite dev mode needs /node_modules/.vite/* to boot the app.
const BLOCKED_PATH_RE = isProduction
  ? /^\/(?:\.env(?:\.[^/]+)?|\.git|\.github|storage|drizzle|electron|tests|server\.ts|src\/db|node_modules|package\.json|bun\.lock|tsconfig\.json|vite\.config\.ts|firebase-applet-config\.json)(?:\/|$)|\.(?:sql|bak|log|env|orig|tmp|swp)$/i
  : /^\/(?:\.env(?:\.[^/]+)?|\.git|\.github|storage|drizzle|electron|tests|server\.ts|src\/db|package\.json|bun\.lock|tsconfig\.json|vite\.config\.ts)(?:\/|$)|\.(?:sql|bak|log|env|orig|tmp|swp)$/i;
app.use((req, res, next) => {
  let decodedPath = req.path;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    res.status(400).end();
    return;
  }
  if (BLOCKED_PATH_RE.test(decodedPath) || BLOCKED_PATH_RE.test(req.path)) {
    res.status(404).end();
    return;
  }
  next();
});

app.use(
  '/api',
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    credentials: true, // Strictly scoped to explicit allowedOrigins for HttpOnly session cookies
    maxAge: 600,
  }),
);

// Defense-in-depth Origin/CSRF guard on state-changing API calls
app.use('/api', enforceSameOriginForMutations(allowedOrigins));

// Health check before DB-backed rate limiter so container startup probes respond immediately
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Rate limiting returning HTTP 429 (backed by shared PostgreSQL store)
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: new PgRateLimitStore('api:'),
  handler: (req, res) => {
    void logSecurityEvent({
      userName: 'غير معروف',
      action: 'تجاوز حد الطلبات (429)',
      details: `تجاوز معدل الطلبات العام على ${req.path}`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.status(429).json({ error: 'عدد الطلبات مرتفع جداً. يرجى الانتظار دقيقة ثم المحاولة.' });
  },
});
const mutationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: (req) => !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method),
  store: new PgRateLimitStore('mutation:'),
  handler: (req, res) => {
    void logSecurityEvent({
      userName: 'غير معروف',
      action: 'تجاوز حد طلبات التعديل (429)',
      details: `تجاوز حد طلبات التعديل على ${req.method} ${req.path}`,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });
    res.status(429).json({ error: 'تم تجاوز الحد المسموح به من عمليات التعديل. يرجى الانتظار دقيقة ثم المحاولة.' });
  },
});

app.use('/api', mutationLimiter);
app.use('/api', apiLimiter);

// Tighter body size limits per route (11mb parser gives JSON wrapper headroom over the 10 MiB raw backup limit)
app.use('/api/backup/import', express.json({ limit: '11mb' }));
app.use('/api/backup/preview', express.json({ limit: '11mb' }));
app.use('/api/upload/logo', express.json({ limit: '4mb' }));
app.use('/api', express.json({ limit: '2mb' }));

// Public validated logo endpoint (outside public/, strict headers)
app.use('/api/public', publicLogoRouter);

// Username/password authentication endpoints (public, rate-limited & lockout-protected)
app.use('/api/auth', authRouter);

// Authenticated API routes
app.use('/api', apiRouter);

// Unknown /api route handler (always JSON, no stack trace)
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'المسار المطلوب غير موجود.' });
});

// Global error handler hiding stack traces & internal details
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
    const isBackupRoute = req.path.startsWith('/api/backup/');
    res.status(413).json({
      error: isBackupRoute
        ? 'حجم ملف النسخة الاحتياطية يتجاوز الحد الأقصى المسموح به (10 ميجابايت).'
        : 'حجم البيانات المرسلة أكبر من الحد المسموح به.',
    });
    return;
  }
  console.error('Unhandled server error:', req.method, req.path, err instanceof Error ? err.message : 'unknown');
  res.status(500).json({ error: 'حدث خطأ غير متوقع. يرجى المحاولة لاحقاً.' });
});

async function verifyRequiredSecurityTables(): Promise<void> {
  const requiredTables = ['rate_limits', 'auth_lockouts', 'user_sessions', 'workspace_counters'];
  const result = await db.execute(sql`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('rate_limits', 'auth_lockouts', 'user_sessions', 'workspace_counters')
  `);
  const existing = new Set(
    (result.rows as Array<{ table_name: string }>).map((row) => row.table_name),
  );
  const missing = requiredTables.filter((name) => !existing.has(name));
  if (missing.length > 0) {
    throw new Error(
      `Missing required database table(s): ${missing.join(', ')}. Apply the migration in drizzle/ before starting the server (e.g. npx drizzle-kit migrate --config=src/db/drizzle.config.ts or npx drizzle-kit push --config=src/db/drizzle.config.ts).`,
    );
  }
}

async function startServer() {
  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    app.use(
      express.static(distDir, {
        dotfiles: 'ignore',
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      // Never return HTML for missing JS/CSS/font/image asset files (prevents white-screen MIME failures)
      if (
        req.path.startsWith('/assets/') ||
        /\.(?:js|mjs|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|json)$/i.test(req.path)
      ) {
        res.status(404).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(indexHtmlPath);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Car Service Zone server listening on port ${PORT} (${isProduction ? 'production' : 'development'})`);
    // Verify required security tables asynchronously after binding PORT so cold-start DB latency
    // does not trigger Cloud Run container health-check timeouts.
    void verifyRequiredSecurityTables().catch((err) => {
      console.error('[DB CHECK WARNING]', err instanceof Error ? err.message : err);
    });
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
