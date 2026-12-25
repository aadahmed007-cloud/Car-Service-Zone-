import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  BACKUP_APPLICATION_NAME,
  BACKUP_FORMAT_VERSION,
  BACKUP_MAX_FILE_BYTES,
  BACKUP_REPLACEMENT_CONFIRM_PHRASE,
  BACKUP_SCHEMA_VERSION,
  type BackupDataPayload,
  type BackupV2Document,
} from '../../src/types/backup.ts';
import {
  analyzeAndValidateBackupPayload,
  canonicalizeBackupForComparison,
  computeFinancialSummary,
  computeRecordCounts,
  computeWorkspaceBusinessStateChecksum,
  isValidCalendarOrIsoDate,
} from '../../src/server/backupValidation.ts';
import {
  assertBackupPayloadWithinLimit,
  BackupHttpError,
  FILE_SIZE_LIMIT_ERROR_MESSAGE,
  issuePreRestoreToken,
  normalizeRestoreRequestBody,
  verifyPreRestoreToken,
} from '../../src/server/backupService.ts';

function buildFixtureData(): BackupDataPayload {
  return {
    settings: {
      name: 'ورشة النخبة لصيانة السيارات',
      tagline: 'صيانة ميكانيكا وكهرباء',
      phone: '01012345678',
      email: 'info@elite-garage.example',
      address: 'القاهرة - المنطقة الصناعية',
      vatNumber: '30011223344',
      vatPercentage: 14,
      currency: 'ج.م',
      invoicePrefix: 'INV-2026-',
      workOrderPrefix: 'JC-2026-',
      footerNote: 'شكراً لزيارتكم',
      logoUrl: '',
      updatedAt: '2026-10-10T10:00:00.000Z',
    },
    customers: [
      {
        id: 'cust-1',
        name: 'أحمد محمود علي',
        phone: '01099887766',
        email: 'ahmed@example.com',
        address: 'مدينة نصر',
        notes: 'عميل دائم',
        createdAt: '2026-09-01',
      },
    ],
    vehicles: [
      {
        id: 'veh-1',
        customerId: 'cust-1',
        customerName: 'أحمد محمود علي',
        plateNumber: 'س ج د 4521',
        make: 'تويوتا',
        model: 'كورولا',
        year: 2022,
        chassisNumber: 'JTDBU4EE9B9123456',
        color: 'فضي',
        currentMileage: 54000,
      },
    ],
    staffMembers: [
      {
        id: 'staff-1',
        name: 'م. كريم فؤاد',
        username: 'karim_tech',
        role: 'technician',
        phone: '01122334455',
        isActive: true,
        createdAt: '2026-08-01T08:00:00.000Z',
      },
    ],
    suppliers: [
      {
        id: 'sup-1',
        name: 'شركة النور لقطع الغيار',
        phone: '01233445566',
        email: 'sales@noor-parts.example',
        address: 'التوفيقية',
        totalOrders: 1,
      },
    ],
    parts: [
      {
        id: 'part-1',
        sku: 'OIL-5W30-01',
        name: 'زيت محرك 5W30',
        category: 'زيوت وسوائل',
        quantityInStock: 14,
        reorderLevel: 5,
        purchasePrice: 450,
        salePrice: 650,
        supplierId: 'sup-1',
        supplierName: 'شركة النور لقطع الغيار',
        status: 'in_stock',
      },
    ],
    purchaseOrders: [
      {
        id: 'PO-2026-001',
        supplierId: 'sup-1',
        supplierName: 'شركة النور لقطع الغيار',
        orderDate: '2026-09-15',
        status: 'received',
        items: [
          {
            partId: 'part-1',
            partName: 'زيت محرك 5W30',
            quantity: 20,
            unitCost: 450,
            totalCost: 9000,
          },
        ],
        totalAmount: 9000,
        receivedDate: '2026-09-16',
      },
    ],
    workOrders: [
      {
        id: 'JC-2026-001',
        vehicleId: 'veh-1',
        customerId: 'cust-1',
        customerName: 'أحمد محمود علي',
        vehicleName: 'تويوتا كورولا',
        plateNumber: 'س ج د 4521',
        chassisNumber: 'JTDBU4EE9B9123456',
        currentMileage: 54000,
        technicianId: 'staff-1',
        technicianName: 'م. كريم فؤاد',
        status: 'delivered',
        reportedIssues: 'صيانة دورية وتغيير زيت',
        inspectionNotes: 'فحص شامل سليم',
        checkInDate: '2026-10-01',
        estimatedCompletionDate: '2026-10-01',
        completionDate: '2026-10-01',
        services: [
          {
            id: 'srv-row-1',
            serviceId: 'srv-oil',
            serviceName: 'تغيير زيت وفلتر',
            cost: 300,
            technicianId: 'staff-1',
            technicianName: 'م. كريم فؤاد',
            status: 'completed',
          },
        ],
        parts: [
          {
            id: 'wp-1',
            partId: 'part-1',
            partName: 'زيت محرك 5W30',
            partSku: 'OIL-5W30-01',
            quantity: 1,
            unitPrice: 650,
            totalPrice: 650,
          },
        ],
        laborTotal: 300,
        partsTotal: 650,
        estimatedCost: 950,
        finalCost: 950,
        invoiceId: 'INV-2026-001',
        createdBy: 'أحمد المالك',
        createdAt: '2026-10-01T09:00:00.000Z',
      },
    ],
    invoices: [
      {
        id: 'INV-2026-001',
        workOrderId: 'JC-2026-001',
        customerName: 'أحمد محمود علي',
        vehicleName: 'تويوتا كورولا',
        plateNumber: 'س ج د 4521',
        issueDate: '2026-10-01',
        subtotal: 950,
        discount: 0,
        taxAmount: 133,
        totalAmount: 1083,
        paidAmount: 600,
        remainingAmount: 483,
        status: 'partial',
        paymentMethod: 'cash',
        cashBox: 'الخزينة الرئيسية',
        itemsSummary: [
          { description: 'تغيير زيت وفلتر', amount: 300 },
          { description: 'زيت محرك 5W30', amount: 650 },
        ],
        createdAt: '2026-10-01T11:00:00.000Z',
      },
    ],
    payments: [
      {
        id: 'pay-1',
        invoiceId: 'INV-2026-001',
        amount: 400,
        paymentMethod: 'cash',
        paymentDate: '2026-10-01',
        cashBox: 'الخزينة الرئيسية',
        receivedBy: 'أحمد المالك',
        createdAt: '2026-10-01T11:05:00.000Z',
      },
      {
        id: 'pay-2',
        invoiceId: 'INV-2026-001',
        amount: 200,
        paymentMethod: 'transfer',
        paymentDate: '2026-10-02',
        cashBox: 'الحساب البنكي',
        receivedBy: 'أحمد المالك',
        createdAt: '2026-10-02T12:00:00.000Z',
      },
    ],
    expenses: [
      {
        id: 'exp-1',
        category: 'فواتير خدمات',
        amount: 500,
        expenseDate: '2026-10-03',
        description: 'فاتورة كهرباء الورشة',
        cashBox: 'الخزينة الرئيسية',
        paidBy: 'أحمد المالك',
        createdAt: '2026-10-03T13:00:00.000Z',
      },
    ],
    cashBoxes: [
      { id: 'cb-1', name: 'الخزينة الرئيسية', balance: 12500 },
      { id: 'cb-2', name: 'الحساب البنكي', balance: 28000 },
    ],
    cashBoxTransfers: [
      {
        id: 'tr-1',
        fromCashBox: 'الخزينة الرئيسية',
        toCashBox: 'الحساب البنكي',
        amount: 2000,
        transferDate: '2026-10-04',
        notes: 'توريد نقدي للبنك',
        createdBy: 'أحمد المالك',
        createdAt: '2026-10-04T15:00:00.000Z',
      },
    ],
    shiftClosures: [
      {
        id: 'sh-1',
        cashBox: 'الخزينة الرئيسية',
        shiftDate: '2026-10-04',
        expectedBalance: 12500,
        countedBalance: 12500,
        difference: 0,
        cashCollected: 400,
        cardCollected: 0,
        transferCollected: 200,
        expensesTotal: 500,
        notes: 'تقفيل مطابق',
        closedBy: 'أحمد المالك',
        createdAt: '2026-10-04T21:00:00.000Z',
      },
    ],
    supplierPayments: [
      {
        id: 'sp-1',
        supplierId: 'sup-1',
        supplierName: 'شركة النور لقطع الغيار',
        purchaseOrderId: 'PO-2026-001',
        amount: 4500,
        paymentMethod: 'transfer',
        cashBox: 'الحساب البنكي',
        paymentDate: '2026-10-05',
        notes: 'دفعة أولى من أمر الشراء',
        paidBy: 'أحمد المالك',
        createdAt: '2026-10-05T10:00:00.000Z',
      },
    ],
    invoiceReturns: [
      {
        id: 'ret-1',
        invoiceId: 'INV-2026-001',
        workOrderId: 'JC-2026-001',
        customerName: 'أحمد محمود علي',
        plateNumber: 'س ج د 4521',
        returnDate: '2026-10-06',
        reason: 'مرتجع قطعة إضافية',
        restockParts: true,
        returnedParts: [
          {
            partId: 'part-1',
            partName: 'زيت محرك 5W30',
            quantity: 1,
            unitPrice: 100,
            totalAmount: 100,
          },
        ],
        serviceCreditAmount: 0,
        subtotalCredit: 100,
        taxCredit: 14,
        totalCredit: 114,
        refundAmount: 0,
        createdBy: 'أحمد المالك',
        createdAt: '2026-10-06T11:00:00.000Z',
      },
    ],
    serviceBookings: [
      {
        id: 'bk-1',
        kind: 'appointment',
        customerId: 'cust-1',
        customerName: 'أحمد محمود علي',
        vehicleId: 'veh-1',
        vehicleName: 'تويوتا كورولا',
        plateNumber: 'س ج د 4521',
        scheduledDate: '2026-10-15',
        scheduledTime: '10:30',
        requestedServices: 'فحص فرامل أمامية',
        estimatedCost: 450,
        notes: 'عميل صباحي',
        status: 'scheduled',
        createdBy: 'أحمد المالك',
        createdAt: '2026-10-07T09:00:00.000Z',
      },
    ],
    notifications: [
      {
        id: 'notif-1',
        title: 'موعد صيانة',
        message: 'حجز عميل أحمد محمود علي',
        type: 'info',
        date: '2026-10-07',
        isRead: false,
        createdAt: '2026-10-07T09:05:00.000Z',
      },
    ],
    historicalActivityLogs: [
      {
        id: 'log-original-1',
        userName: 'أحمد المالك',
        action: 'إنشاء فاتورة',
        details: 'فاتورة INV-2026-001',
        severity: 'info',
        timestamp: '2026-10-01 11:00',
        createdAt: '2026-10-01T11:00:00.000Z',
      },
    ],
    uploadedLogoFiles: [],
  };
}

function buildV2Backup(data: BackupDataPayload = buildFixtureData()): BackupV2Document {
  return {
    metadata: {
      application: BACKUP_APPLICATION_NAME,
      backupVersion: BACKUP_FORMAT_VERSION,
      exportedAt: '2026-10-10T12:00:00.000Z',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      recordCounts: computeRecordCounts(data),
      financialSummary: computeFinancialSummary(data),
      excludedEntities: [],
      notes: [],
    },
    data,
  };
}

const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
function test(name: string, fn: () => void | Promise<void>) {
  tests.push({ name, fn });
}

test('Validates real calendar dates and rejects impossible ISO dates', () => {
  assert.equal(isValidCalendarOrIsoDate('2026-10-10'), true);
  assert.equal(isValidCalendarOrIsoDate('2026-10-10T12:30:45.123Z'), true);
  assert.equal(isValidCalendarOrIsoDate('2026-02-30'), false);
  assert.equal(isValidCalendarOrIsoDate('2026-13-01'), false);
  assert.equal(isValidCalendarOrIsoDate('not-a-date'), false);
});

test('Accepts complete v2.0 backup with Arabic UTF-8 text and computes exact summary', () => {
  const doc = JSON.parse(JSON.stringify(buildV2Backup())) as BackupV2Document;
  const res = analyzeAndValidateBackupPayload(doc);
  assert.equal(res.isValidForRestore, true, `Errors: ${JSON.stringify(res.errors)}`);
  assert.equal(res.formatKind, 'v2');
  assert.equal(res.errors.length, 0);
  assert.equal(res.missingCollections.length, 0);
  assert.equal(res.normalizedData?.customers[0]?.name, 'أحمد محمود علي');
  assert.equal(res.recordCounts.payments, 2);
  assert.equal(res.financialSummary.totalCashBoxBalance, 40500);
});

test('Rejects invalid / malformed backup payloads cleanly', () => {
  assert.equal(analyzeAndValidateBackupPayload(null).isValidForRestore, false);
  assert.equal(analyzeAndValidateBackupPayload([]).isValidForRestore, false);
  assert.equal(analyzeAndValidateBackupPayload({ random: 123 }).isValidForRestore, false);
  assert.equal(
    analyzeAndValidateBackupPayload({ metadata: 'bad', data: {} }).formatKind,
    'invalid',
  );
});

test('Rejects unsupported backupVersion and schemaVersion clearly', () => {
  const badBackupVer = buildV2Backup();
  badBackupVer.metadata.backupVersion = '9.9';
  const r1 = analyzeAndValidateBackupPayload(badBackupVer);
  assert.equal(r1.isValidForRestore, false);
  assert.equal(r1.formatKind, 'unsupported');
  assert.ok(r1.errors[0]?.includes('9.9'));

  const badSchemaVer = buildV2Backup();
  badSchemaVer.metadata.schemaVersion = '1999.0';
  const r2 = analyzeAndValidateBackupPayload(badSchemaVer);
  assert.equal(r2.isValidForRestore, false);
  assert.equal(r2.formatKind, 'unsupported');
  assert.ok(r2.errors[0]?.includes('1999.0'));

  const badLegacyVer = { version: '77.0', settings: {}, customers: [] };
  const r3 = analyzeAndValidateBackupPayload(badLegacyVer);
  assert.equal(r3.isValidForRestore, false);
  assert.equal(r3.formatKind, 'unsupported');
});

test('Never silently defaults missing collections to empty arrays and rejects incomplete v2 backups', () => {
  const doc = buildV2Backup();
  const dataObj = doc.data as unknown as Record<string, unknown>;
  delete dataObj.payments;
  delete dataObj.shiftClosures;

  const res = analyzeAndValidateBackupPayload(doc);
  assert.equal(res.isValidForRestore, false);
  assert.ok(res.missingCollections.includes('مدفوعات الفواتير'));
  assert.ok(res.missingCollections.includes('إغلاقات الوردية اليومية'));
});

test('Rejects duplicate IDs, duplicate SKUs, and duplicate cashBox names', () => {
  const docDupId = buildV2Backup();
  docDupId.data.customers.push({ ...docDupId.data.customers[0]! });
  docDupId.metadata.recordCounts = computeRecordCounts(docDupId.data);
  const r1 = analyzeAndValidateBackupPayload(docDupId);
  assert.equal(r1.isValidForRestore, false);
  assert.ok(r1.errors.some((e) => e.includes('معرّفات مكررة')));

  const docDupSku = buildV2Backup();
  docDupSku.data.parts.push({ ...docDupSku.data.parts[0]!, id: 'part-2' });
  docDupSku.metadata.recordCounts = computeRecordCounts(docDupSku.data);
  const r2 = analyzeAndValidateBackupPayload(docDupSku);
  assert.equal(r2.isValidForRestore, false);
  assert.ok(r2.errors.some((e) => e.includes('SKU')));

  const docDupCb = buildV2Backup();
  docDupCb.data.cashBoxes.push({ id: 'cb-3', name: 'الخزينة الرئيسية', balance: 0 });
  docDupCb.metadata.recordCounts = computeRecordCounts(docDupCb.data);
  const r3 = analyzeAndValidateBackupPayload(docDupCb);
  assert.equal(r3.isValidForRestore, false);
  assert.ok(r3.errors.some((e) => e.includes('اسم الخزينة مكرر')));
});

test('Rejects broken foreign-key references across entities', () => {
  const doc = buildV2Backup();
  doc.data.payments[0]!.invoiceId = 'INV-MISSING';
  doc.data.vehicles[0]!.customerId = 'CUST-MISSING';
  doc.data.cashBoxTransfers[0]!.toCashBox = doc.data.cashBoxTransfers[0]!.fromCashBox;

  const res = analyzeAndValidateBackupPayload(doc);
  assert.equal(res.isValidForRestore, false);
  assert.ok(res.errors.some((e) => e.includes('INV-MISSING')));
  assert.ok(res.errors.some((e) => e.includes('CUST-MISSING')));
  assert.ok(res.errors.some((e) => e.includes('نفس الخزينة')));
});

test('Rejects mismatched metadata.recordCounts in v2.0 backups', () => {
  const doc = buildV2Backup();
  doc.metadata.recordCounts.invoices = 99;
  const res = analyzeAndValidateBackupPayload(doc);
  assert.equal(res.isValidForRestore, false);
  assert.ok(res.errors.some((e) => e.includes('عدم تطابق عدد السجلات')));
});

test('Handles legacy 1.0/2.0.0 backups: accepts complete legacy with warning, rejects incomplete 7-entity legacy with explicit list', () => {
  const baseData = buildFixtureData();
  const incompleteLegacy = {
    version: '2.0.0',
    appName: BACKUP_APPLICATION_NAME,
    exportedAt: '2026-09-20T10:00:00.000Z',
    settings: baseData.settings,
    customers: baseData.customers,
    vehicles: baseData.vehicles,
    parts: baseData.parts,
    suppliers: baseData.suppliers,
    workOrders: baseData.workOrders,
    invoices: baseData.invoices,
    cashBoxes: baseData.cashBoxes,
  };
  const rIncomplete = analyzeAndValidateBackupPayload(incompleteLegacy);
  assert.equal(rIncomplete.isValidForRestore, false);
  assert.equal(rIncomplete.formatKind, 'legacy_incomplete');
  assert.ok(rIncomplete.missingCollections.includes('مدفوعات الفواتير'));
  assert.ok(rIncomplete.missingCollections.includes('أوامر الشراء'));

  const completeLegacy = {
    version: '2.0.0',
    appName: BACKUP_APPLICATION_NAME,
    exportedAt: '2026-09-20T10:00:00.000Z',
    ...baseData,
  };
  const rComplete = analyzeAndValidateBackupPayload(completeLegacy);
  assert.equal(rComplete.isValidForRestore, true, `Errors: ${JSON.stringify(rComplete.errors)}`);
  assert.equal(rComplete.formatKind, 'legacy_complete');
  assert.ok(rComplete.warnings.length >= 1);
});

test('Canonical round-trip comparison ignores export timestamps and new restore audit logs only', () => {
  const original = buildV2Backup();
  const restoredReExport = buildV2Backup();
  restoredReExport.metadata.exportedAt = '2026-12-25T15:00:00.000Z';
  restoredReExport.data.settings.updatedAt = '2026-12-25T15:00:00.000Z';
  restoredReExport.data.historicalActivityLogs = [
    {
      ...original.data.historicalActivityLogs[0]!,
      id: 'hist-5-log-original-1',
    },
    {
      id: 'log-new-restore-event',
      userName: 'أحمد المالك',
      action: 'استعادة نسخة احتياطية',
      details: 'تمت الاستعادة',
      severity: 'warning',
      timestamp: '2026-12-25 15:00',
      createdAt: '2026-12-25T15:00:00.000Z',
    },
  ];
  restoredReExport.metadata.recordCounts = computeRecordCounts(restoredReExport.data);

  assert.deepEqual(
    canonicalizeBackupForComparison(original),
    canonicalizeBackupForComparison(restoredReExport),
  );
});

test('HMAC pre-restore safety token verifies workspace/user/expiry and rejects tampering', () => {
  const now = 1_700_000_000_000;
  const token = issuePreRestoreToken({
    workspaceId: 42,
    userId: 7,
    checksum: 'abc123def456',
    nowMs: now,
  });

  assert.deepEqual(verifyPreRestoreToken(token, 42, 7, now + 1000), {
    valid: true,
    checksum: 'abc123def456',
  });
  assert.equal(verifyPreRestoreToken(token, 99, 7, now + 1000).valid, false);
  assert.equal(verifyPreRestoreToken(token, 42, 8, now + 1000).valid, false);
  assert.equal(verifyPreRestoreToken(token, 42, 7, now + 31 * 60 * 1000).valid, false);
  assert.equal(verifyPreRestoreToken(`${token}tamper`, 42, 7, now + 1000).valid, false);
});

test('Normalizes restore request envelopes safely', () => {
  const doc = buildV2Backup();
  const wrapped = normalizeRestoreRequestBody({
    backup: doc,
    mode: 'replace_existing',
    preRestoreToken: 'tok-123',
    confirmReplace: true,
    confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
  });
  assert.equal(wrapped.mode, 'replace_existing');
  assert.equal(wrapped.confirmReplace, true);
  assert.equal(wrapped.preRestoreToken, 'tok-123');
  assert.equal(wrapped.confirmationPhrase, BACKUP_REPLACEMENT_CONFIRM_PHRASE);

  const direct = normalizeRestoreRequestBody(doc);
  assert.equal(direct.mode, 'empty_workspace');
  assert.equal(direct.confirmReplace, false);
});

test('Business-state checksum detects every field/offsetting edit and ignores volatile export timestamps', () => {
  const baseA = buildFixtureData();
  const baseB = JSON.parse(JSON.stringify(baseA)) as BackupDataPayload;
  baseB.settings.updatedAt = '2026-12-31T23:59:59.000Z';
  baseB.historicalActivityLogs.push({
    id: 'log-safety-snap',
    userName: 'أحمد المالك',
    action: 'إنشاء نسخة أمان قبل الاستعادة',
    details: 'Checksum check',
    severity: 'info',
    timestamp: '2026-12-31 23:59',
    createdAt: '2026-12-31T23:59:59.000Z',
  });
  assert.equal(
    computeWorkspaceBusinessStateChecksum(baseA),
    computeWorkspaceBusinessStateChecksum(baseB),
    'Volatile settings.updatedAt and audit log events must not alter business-state checksum',
  );

  // Single field change with identical record counts & financial totals (customer phone)
  const phoneModified = JSON.parse(JSON.stringify(baseA)) as BackupDataPayload;
  phoneModified.customers[0]!.phone = '01000000999';
  assert.notEqual(
    computeWorkspaceBusinessStateChecksum(baseA),
    computeWorkspaceBusinessStateChecksum(phoneModified),
  );

  // Two financially offsetting edits keeping counts & totalCashBoxBalance identical
  const offsetting = JSON.parse(JSON.stringify(baseA)) as BackupDataPayload;
  offsetting.cashBoxes[0]!.balance += 500;
  offsetting.cashBoxes[1]!.balance -= 500;
  assert.equal(
    computeFinancialSummary(baseA).totalCashBoxBalance,
    computeFinancialSummary(offsetting).totalCashBoxBalance,
  );
  assert.notEqual(
    computeWorkspaceBusinessStateChecksum(baseA),
    computeWorkspaceBusinessStateChecksum(offsetting),
  );
});

test('SCENARIO F (HTTP Size Limits): Accepts up to 10 MiB raw backups across preview & replacement import and rejects >10 MiB with 413', async () => {
  // Mirrors body parser limits configured in server.ts lines 226-229 and backupService assertBackupPayloadWithinLimit
  const app = express();
  app.use('/api/backup/import', express.json({ limit: '11mb' }));
  app.use('/api/backup/preview', express.json({ limit: '11mb' }));
  app.post('/api/backup/preview', (req, res) => {
    try {
      const payload = req.body && typeof req.body === 'object' && 'backup' in req.body ? req.body.backup : req.body;
      const bytes = assertBackupPayloadWithinLimit(payload);
      res.json({ ok: true, bytes });
    } catch (err) {
      if (err instanceof BackupHttpError) {
        res.status(err.statusCode).json({ error: err.message, ...(err.details || {}) });
        return;
      }
      res.status(500).json({ error: 'unexpected' });
    }
  });
  app.post('/api/backup/import', (req, res) => {
    try {
      const normalized = normalizeRestoreRequestBody(req.body);
      const bytes = assertBackupPayloadWithinLimit(normalized.rawPayload);
      res.json({ ok: true, bytes });
    } catch (err) {
      if (err instanceof BackupHttpError) {
        res.status(err.statusCode).json({ error: err.message, ...(err.details || {}) });
        return;
      }
      res.status(500).json({ error: 'unexpected' });
    }
  });
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({
        error: req.path.startsWith('/api/backup/')
          ? FILE_SIZE_LIMIT_ERROR_MESSAGE
          : 'حجم البيانات المرسلة أكبر من الحد المسموح به.',
      });
      return;
    }
    res.status(500).json({ error: 'error' });
  });

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind ephemeral HTTP server');
    }
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Build a realistic 1.5 MB synthetic backup payload
    const mediumBackup = buildV2Backup();
    for (let i = 0; i < 6000; i += 1) {
      mediumBackup.data.notifications.push({
        id: `notif-sz-${i}`,
        title: `تنبيه صيانة رقم ${i}`,
        message: 'رسالة تنبيه مخزنية دورية لفحص حجم النسخة الاحتياطية - ' + 'A'.repeat(120),
        type: 'info',
        date: '2026-10-10',
        isRead: true,
      });
    }
    mediumBackup.metadata.recordCounts = computeRecordCounts(mediumBackup.data);
    assert.equal(analyzeAndValidateBackupPayload(mediumBackup).isValidForRestore, true);

    const previewMediumRes = await fetch(`${baseUrl}/api/backup/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backup: mediumBackup }),
    });
    assert.equal(previewMediumRes.status, 200);

    const sampleToken = issuePreRestoreToken({ workspaceId: 1, userId: 1, checksum: 'a'.repeat(64) });
    const importMediumRes = await fetch(`${baseUrl}/api/backup/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        backup: mediumBackup,
        mode: 'replace_existing',
        preRestoreToken: sampleToken,
        confirmReplace: true,
        confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
      }),
    });
    assert.equal(importMediumRes.status, 200);

    // Near exact 10 MiB (10,485,760 bytes) raw backup limit:
    // Both preview AND full replacement import (with preRestoreToken & confirmationPhrase wrapper) MUST succeed cleanly!
    const zeroNoteDoc = JSON.parse(JSON.stringify(buildV2Backup())) as BackupV2Document;
    zeroNoteDoc.data.settings.footerNote = '';
    const zeroNoteBytes = Buffer.byteLength(JSON.stringify(zeroNoteDoc), 'utf8');
    const padLength = BACKUP_MAX_FILE_BYTES - zeroNoteBytes - 200; // raw backup = 10,485,560 bytes <= 10 MiB
    const boundaryDoc = JSON.parse(JSON.stringify(zeroNoteDoc)) as BackupV2Document;
    boundaryDoc.data.settings.footerNote = 'X'.repeat(padLength);
    const rawBoundaryBytes = Buffer.byteLength(JSON.stringify(boundaryDoc), 'utf8');
    const replaceEnvelopeBytes = Buffer.byteLength(
      JSON.stringify({
        backup: boundaryDoc,
        mode: 'replace_existing',
        preRestoreToken: sampleToken,
        confirmReplace: true,
        confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
      }),
      'utf8',
    );
    assert.ok(rawBoundaryBytes <= BACKUP_MAX_FILE_BYTES, `Expected raw backup <= 10MiB, got ${rawBoundaryBytes}`);
    assert.ok(replaceEnvelopeBytes > BACKUP_MAX_FILE_BYTES, `Expected full envelope > 10MiB, got ${replaceEnvelopeBytes}`);

    const boundaryPreviewRes = await fetch(`${baseUrl}/api/backup/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backup: boundaryDoc }),
    });
    const boundaryImportRes = await fetch(`${baseUrl}/api/backup/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        backup: boundaryDoc,
        mode: 'replace_existing',
        preRestoreToken: sampleToken,
        confirmReplace: true,
        confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
      }),
    });
    assert.equal(boundaryPreviewRes.status, 200);
    assert.equal(boundaryImportRes.status, 200);

    // Just 1 byte over 10 MiB raw limit -> rejected with 413 Arabic message on export, preview, and import
    const justOverDoc = JSON.parse(JSON.stringify(zeroNoteDoc)) as BackupV2Document;
    justOverDoc.data.settings.footerNote = 'Z'.repeat(BACKUP_MAX_FILE_BYTES - zeroNoteBytes + 1);
    assert.equal(
      Buffer.byteLength(JSON.stringify(justOverDoc), 'utf8'),
      BACKUP_MAX_FILE_BYTES + 1,
    );
    assert.throws(
      () => assertBackupPayloadWithinLimit(justOverDoc),
      (err) => err instanceof BackupHttpError && err.statusCode === 413 && err.message === FILE_SIZE_LIMIT_ERROR_MESSAGE,
    );

    const justOverPreviewRes = await fetch(`${baseUrl}/api/backup/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backup: justOverDoc }),
    });
    assert.equal(justOverPreviewRes.status, 413);
    const justOverPreviewBody = (await justOverPreviewRes.json()) as { error?: string };
    assert.equal(justOverPreviewBody.error, FILE_SIZE_LIMIT_ERROR_MESSAGE);

    const justOverImportRes = await fetch(`${baseUrl}/api/backup/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        backup: justOverDoc,
        mode: 'replace_existing',
        preRestoreToken: sampleToken,
        confirmReplace: true,
        confirmationPhrase: BACKUP_REPLACEMENT_CONFIRM_PHRASE,
      }),
    });
    assert.equal(justOverImportRes.status, 413);

    // Over 11 MiB -> rejected at Express parser middleware with Arabic 413 message
    const overParserDoc = JSON.parse(JSON.stringify(zeroNoteDoc)) as BackupV2Document;
    overParserDoc.data.settings.footerNote = 'Y'.repeat(11_600_000);
    const overParserRes = await fetch(`${baseUrl}/api/backup/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backup: overParserDoc }),
    });
    assert.equal(overParserRes.status, 413);
    const overParserBody = (await overParserRes.json()) as { error?: string };
    assert.equal(overParserBody.error, FILE_SIZE_LIMIT_ERROR_MESSAGE);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function main() {
  let passed = 0;
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      passed += 1;
      console.log(`PASS: ${t.name}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL: ${t.name}`);
      console.error(err);
    }
  }

  console.log(`\nUnit test summary: ${passed} passed, ${failed} failed (total ${tests.length}).`);
  if (failed > 0) {
    process.exit(1);
  }
}

void main();
