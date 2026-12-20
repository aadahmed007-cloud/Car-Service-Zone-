#!/usr/bin/env node
/**
 * Car Service Zone — Staging/Test Security Verification Suite (Node 20+ native fetch)
 *
 * SAFETY:
 *   - MUST run against an isolated staging/test server & database ONLY.
 *   - Never writes to real production data.
 *   - Requires SECURITY_TEST_CONFIRM=yes (refuses NODE_ENV=production).
 *   - Refuses non-localhost targets unless SECURITY_TEST_ALLOW_REMOTE=yes.
 */

import crypto from 'node:crypto';

if (process.env.NODE_ENV === 'production') {
  console.error('رفض التشغيل: لا يمكن تشغيل اختبارات الأمان عند NODE_ENV=production.');
  process.exit(1);
}

if (process.env.SECURITY_TEST_CONFIRM !== 'yes') {
  console.error(
    'رفض التشغيل لحماية البيانات: ضع SECURITY_TEST_CONFIRM=yes للتأكيد أنك تشغّل الاختبار على نسخة تجريبية فقط.',
  );
  process.exit(1);
}

const BASE_URL = (process.env.TEST_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
let parsedBase;
try {
  parsedBase = new URL(BASE_URL);
} catch {
  console.error('TEST_BASE_URL غير صالح:', BASE_URL);
  process.exit(1);
}

const isLocalHost = parsedBase.hostname === 'localhost' || parsedBase.hostname === '127.0.0.1';
if (!isLocalHost && process.env.SECURITY_TEST_ALLOW_REMOTE !== 'yes') {
  console.error(
    'رفض التشغيل: الرابط ليس محلياً. لتأكيد أنه خادم تجريبي خارجي مرّر SECURITY_TEST_ALLOW_REMOTE=yes.',
  );
  process.exit(1);
}

const TOKEN_OWNER_A = (process.env.TEST_TOKEN_OWNER_A || '').trim();
const TOKEN_OWNER_B = (process.env.TEST_TOKEN_OWNER_B || '').trim();
const TOKEN_TECH = (process.env.TEST_TOKEN_TECH || '').trim();
const RUN_LOCKOUT = process.env.SECURITY_TEST_RUN_LOCKOUT !== 'no';
const TEST_TAG = `sec-test-${crypto.randomUUID().slice(0, 8)}`;

/** @type {Array<{ id: string; group: string; status: 'PASS' | 'FAIL' | 'SKIP'; detail: string }>} */
const results = [];
const cleanup = {
  invoices: [],
  workOrders: [],
  vehicles: [],
  customers: [],
  parts: [],
  suppliers: [],
  expenses: [],
};

function record(group, id, status, detail) {
  results.push({ id, group, status, detail });
}

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined && !finalHeaders['Content-Type']) {
    finalHeaders['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: finalHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  const text = await res.text();
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

async function runCleanup() {
  if (!TOKEN_OWNER_A) return;
  const deletions = [
    ...cleanup.invoices.map((id) => `/api/invoices/${id}`),
    ...cleanup.workOrders.map((id) => `/api/work-orders/${id}`),
    ...cleanup.vehicles.map((id) => `/api/vehicles/${id}`),
    ...cleanup.customers.map((id) => `/api/customers/${id}`),
    ...cleanup.parts.map((id) => `/api/parts/${id}`),
    ...cleanup.suppliers.map((id) => `/api/suppliers/${id}`),
    ...cleanup.expenses.map((id) => `/api/expenses/${id}`),
  ];
  for (const path of deletions) {
    try {
      await api(path, { method: 'DELETE', token: TOKEN_OWNER_A });
    } catch {
      // Best-effort cleanup only
    }
  }
}

async function testAuthBasics() {
  const g = '1) التحقق من الدخول';
  const noTok = await api('/api/bootstrap');
  record(g, 'بدون توكن -> 401', noTok.status === 401 ? 'PASS' : 'FAIL', `HTTP ${noTok.status}`);

  const badTok = await api('/api/bootstrap', { token: 'invalid.jwt.token' });
  record(g, 'توكن غير صالح -> 401', badTok.status === 401 ? 'PASS' : 'FAIL', `HTTP ${badTok.status}`);
}

async function testCrossWorkspaceIsolation() {
  const g = '2) عزل المساحات (Workspaces)';
  if (!TOKEN_OWNER_A || !TOKEN_OWNER_B) {
    record(g, 'عزل القراءة/التعديل/الحذف', 'SKIP', 'أضف TEST_TOKEN_OWNER_A و TEST_TOKEN_OWNER_B');
    return;
  }

  const cRes = await api('/api/customers', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: { name: `${TEST_TAG}-cust`, phone: '01000000001' },
  });
  const custId = cRes.json?.customer?.id;
  if (custId) cleanup.customers.push(custId);

  const pRes = await api('/api/parts', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: {
      sku: `${TEST_TAG}-sku`,
      name: `${TEST_TAG}-part`,
      category: 'فلاتر',
      quantityInStock: 5,
      reorderLevel: 1,
      purchasePrice: 100,
      salePrice: 200,
    },
  });
  const partId = pRes.json?.part?.id;
  if (partId) cleanup.parts.push(partId);

  if (!custId || !partId) {
    record(g, 'تجهيز بيانات Workspace A', 'FAIL', `cust=${cRes.status}, part=${pRes.status}`);
    return;
  }

  const bBoot = await api('/api/bootstrap', { token: TOKEN_OWNER_B });
  const leakedCust = (bBoot.json?.data?.customers || []).some((c) => c.id === custId);
  const leakedPart = (bBoot.json?.data?.parts || []).some((p) => p.id === partId);
  record(
    g,
    'منع قراءة بيانات Workspace A من B',
    bBoot.status === 200 && !leakedCust && !leakedPart ? 'PASS' : 'FAIL',
    `HTTP ${bBoot.status}, leaked=${leakedCust || leakedPart}`,
  );

  const bEdit = await api(`/api/customers/${custId}`, {
    method: 'PUT',
    token: TOKEN_OWNER_B,
    body: { name: 'HACKED' },
  });
  record(
    g,
    'منع تعديل عميل Workspace A من B',
    bEdit.status === 404 || bEdit.status === 403 ? 'PASS' : 'FAIL',
    `HTTP ${bEdit.status}`,
  );

  const bDelCust = await api(`/api/customers/${custId}`, { method: 'DELETE', token: TOKEN_OWNER_B });
  const bDelPart = await api(`/api/parts/${partId}`, { method: 'DELETE', token: TOKEN_OWNER_B });
  record(
    g,
    'منع حذف عميل/قطعة Workspace A من B',
    [403, 404].includes(bDelCust.status) && [403, 404].includes(bDelPart.status) ? 'PASS' : 'FAIL',
    `cust=${bDelCust.status}, part=${bDelPart.status}`,
  );

  const aCheck = await api('/api/bootstrap', { token: TOKEN_OWNER_A });
  const stillIntact = (aCheck.json?.data?.customers || []).some(
    (c) => c.id === custId && c.name === `${TEST_TAG}-cust`,
  );
  record(g, 'سلامة بيانات Workspace A بعد المحاولة', stillIntact ? 'PASS' : 'FAIL', `intact=${stillIntact}`);
}

async function testInjectionPayloads() {
  const g = '3) حقن XSS / SQLi';
  const rootRes = await fetch(`${BASE_URL}/`);
  const csp = rootRes.headers.get('content-security-policy') || '';
  const hasStrictCsp = csp.includes("default-src 'self'") && csp.includes("object-src 'none'");
  record(g, 'وجود ترويسة CSP صارمة', hasStrictCsp ? 'PASS' : 'FAIL', hasStrictCsp ? 'OK' : `CSP=${csp}`);

  if (!TOKEN_OWNER_A) {
    record(g, 'حقن النماذج (معتمد على توكن)', 'SKIP', 'أضف TEST_TOKEN_OWNER_A');
    return;
  }

  const badIdRes = await api(`/api/customers/${encodeURIComponent("' OR 1=1 --")}`, {
    method: 'PUT',
    token: TOKEN_OWNER_A,
    body: { name: 'test' },
  });
  record(
    g,
    'رفض SQLi في معرّف المسار (:id)',
    badIdRes.status === 400 ? 'PASS' : 'FAIL',
    `HTTP ${badIdRes.status}`,
  );

  const payloads = [
    { label: 'XSS script tag', text: `<script>alert(1)</script> ${TEST_TAG}` },
    { label: 'SQLi quote payload', text: `' OR 1=1 -- ${TEST_TAG}` },
  ];

  for (const p of payloads) {
    const cust = await api('/api/customers', {
      method: 'POST',
      token: TOKEN_OWNER_A,
      body: { name: p.text, phone: '01000000002', address: p.text, notes: p.text },
    });
    if (cust.json?.customer?.id) cleanup.customers.push(cust.json.customer.id);

    const sup = await api('/api/suppliers', {
      method: 'POST',
      token: TOKEN_OWNER_A,
      body: { name: p.text, phone: '01000000003', address: p.text },
    });
    if (sup.json?.supplier?.id) cleanup.suppliers.push(sup.json.supplier.id);

    const part = await api('/api/parts', {
      method: 'POST',
      token: TOKEN_OWNER_A,
      body: {
        sku: `${TEST_TAG}-${Math.random().toString(36).slice(2, 6)}`,
        name: p.text,
        category: p.text.slice(0, 40),
        quantityInStock: 1,
        reorderLevel: 0,
        purchasePrice: 10,
        salePrice: 20,
      },
    });
    if (part.json?.part?.id) cleanup.parts.push(part.json.part.id);

    const exp = await api('/api/expenses', {
      method: 'POST',
      token: TOKEN_OWNER_A,
      body: {
        category: 'نثريات',
        amount: 1,
        description: p.text,
        cashBox: 'الخزينة الرئيسية',
      },
    });
    if (exp.json?.expense?.id) cleanup.expenses.push(exp.json.expense.id);

    const noServerCrash = [cust, sup, part, exp].every((r) => r.status >= 200 && r.status < 500);
    record(
      g,
      `معالجة آمنة لـ ${p.label}`,
      noServerCrash ? 'PASS' : 'FAIL',
      `cust=${cust.status}, sup=${sup.status}, part=${part.status}, exp=${exp.status}`,
    );
  }
}

async function testMaliciousUploads() {
  const g = '4) رفع ملفات خبيثة';
  if (!TOKEN_OWNER_A) {
    record(g, 'رفض SVG و PNG مزيف (HTML)', 'SKIP', 'أضف TEST_TOKEN_OWNER_A');
    return;
  }

  const svgDataUrl =
    'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
  const svgRes = await api('/api/upload/logo', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: { dataUrl: svgDataUrl },
  });
  record(g, 'رفض رفع SVG', svgRes.status === 400 ? 'PASS' : 'FAIL', `HTTP ${svgRes.status}`);

  const htmlAsPngDataUrl =
    'data:image/png;base64,' + Buffer.from('<!doctype html><html><script>alert(1)</script></html>').toString('base64');
  const htmlRes = await api('/api/upload/logo', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: { dataUrl: htmlAsPngDataUrl },
  });
  record(
    g,
    'رفض ملف معلن PNG ومحتواه HTML',
    htmlRes.status === 400 ? 'PASS' : 'FAIL',
    `HTTP ${htmlRes.status}`,
  );
}

async function testPriceTampering() {
  const g = '5) التلاعب بالأسعار والإجماليات';
  if (!TOKEN_OWNER_A) {
    record(g, 'رفض أسعار العميل وإلزام حساب السيرفر', 'SKIP', 'أضف TEST_TOKEN_OWNER_A');
    return;
  }

  const custRes = await api('/api/customers', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: { name: `${TEST_TAG}-price-cust`, phone: '01000000010' },
  });
  const custId = custRes.json?.customer?.id;
  if (custId) cleanup.customers.push(custId);

  const vehRes = await api('/api/vehicles', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: { customerId: custId, plateNumber: TEST_TAG, make: 'Toyota', model: 'Corolla', year: 2024 },
  });
  const vehId = vehRes.json?.vehicle?.id;
  if (vehId) cleanup.vehicles.push(vehId);

  const supRes = await api('/api/suppliers', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: { name: `${TEST_TAG}-sup`, phone: '01000000011' },
  });
  const supId = supRes.json?.supplier?.id;
  if (supId) cleanup.suppliers.push(supId);

  const partRes = await api('/api/parts', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: {
      sku: `${TEST_TAG}-price`,
      name: `${TEST_TAG}-price-part`,
      category: 'فرامل',
      quantityInStock: 10,
      reorderLevel: 1,
      purchasePrice: 300,
      salePrice: 500,
    },
  });
  const partId = partRes.json?.part?.id;
  if (partId) cleanup.parts.push(partId);

  if (!custId || !vehId || !supId || !partId) {
    record(g, 'تجهيز بيانات اختبار الأسعار', 'FAIL', 'تعذر إنشاء سجلات الاختبار');
    return;
  }

  const tamperedPo = await api('/api/purchase-orders', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: { supplierId: supId, items: [{ partId, quantity: 2, unitCost: 1 }], totalAmount: 1 },
  });
  record(
    g,
    'رفض unitCost/totalAmount في أمر الشراء',
    tamperedPo.status === 400 ? 'PASS' : 'FAIL',
    `HTTP ${tamperedPo.status}`,
  );

  const tamperedWo = await api('/api/work-orders', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: {
      customerId: custId,
      vehicleId: vehId,
      parts: [{ partId, quantity: 1, unitPrice: 1, totalPrice: 1 }],
      finalCost: 1,
    },
  });
  if (tamperedWo.json?.workOrder?.id) cleanup.workOrders.push(tamperedWo.json.workOrder.id);
  record(
    g,
    'رفض unitPrice/finalCost في كارت الصيانة',
    tamperedWo.status === 400 ? 'PASS' : 'FAIL',
    `HTTP ${tamperedWo.status}`,
  );

  const woRes = await api('/api/work-orders', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: {
      customerId: custId,
      vehicleId: vehId,
      parts: [{ partId, quantity: 2 }],
      services: [{ serviceName: `${TEST_TAG}-srv`, cost: 200 }],
    },
  });
  const wo = woRes.json?.workOrder;
  if (wo?.id) cleanup.workOrders.push(wo.id);
  const serverPricedPart = wo?.parts?.[0]?.unitPrice === 500 && wo?.partsTotal === 1000 && wo?.finalCost === 1200;
  record(
    g,
    'حساب سعر القطعة والإجمالي من قاعدة البيانات',
    serverPricedPart ? 'PASS' : 'FAIL',
    `partsTotal=${wo?.partsTotal}, finalCost=${wo?.finalCost}`,
  );

  if (wo?.id) {
    const tamperedInv = await api(`/api/work-orders/${wo.id}/convert-to-invoice`, {
      method: 'POST',
      token: TOKEN_OWNER_A,
      body: { discount: 0, totalAmount: 1, subtotal: 1, taxAmount: 0 },
    });
    if (tamperedInv.json?.invoice?.id) cleanup.invoices.push(tamperedInv.json.invoice.id);
    record(
      g,
      'رفض totalAmount/subtotal مزيف في الفاتورة',
      tamperedInv.status === 400 ? 'PASS' : 'FAIL',
      `HTTP ${tamperedInv.status}`,
    );
  }
}

async function testTechnicianRbac() {
  const g = '6) صلاحيات technician';
  if (!TOKEN_TECH) {
    record(g, 'حظر مسارات owner عن technician', 'SKIP', 'أضف TEST_TOKEN_TECH');
    return;
  }

  const checks = [
    ['GET', '/api/admin/users'],
    ['PATCH', '/api/admin/users/1/role', { role: 'owner' }],
    ['GET', '/api/admin/security-logs'],
    ['GET', '/api/backup/export'],
    ['POST', '/api/backup/import', {}],
    ['POST', '/api/admin/clear-all-data'],
    ['PUT', '/api/settings', { name: 'HACKED' }],
    ['POST', '/api/upload/logo', { dataUrl: 'data:image/png;base64,AAAA' }],
  ];

  for (const [method, path, body] of checks) {
    const res = await api(path, { method, token: TOKEN_TECH, body });
    record(g, `${method} ${path} -> 403`, res.status === 403 ? 'PASS' : 'FAIL', `HTTP ${res.status}`);
  }

  const boot = await api('/api/bootstrap', { token: TOKEN_TECH });
  const d = boot.json?.data || {};
  const scopedOk =
    boot.status === 200 &&
    (d.activityLogs || []).length === 0 &&
    (d.expenses || []).length === 0 &&
    (d.cashBoxes || []).length === 0 &&
    (d.invoices || []).length === 0;
  record(
    g,
    'تصفية بيانات /api/bootstrap للفني',
    scopedOk ? 'PASS' : 'FAIL',
    `logs=${d.activityLogs?.length}, exp=${d.expenses?.length}, cb=${d.cashBoxes?.length}, inv=${d.invoices?.length}`,
  );
}

async function testConcurrentPayments() {
  const g = '7) دفع متزامن على نفس الفاتورة';
  if (!TOKEN_OWNER_A) {
    record(g, 'منع الدفع المزدوج المتزامن', 'SKIP', 'أضف TEST_TOKEN_OWNER_A');
    return;
  }

  const custRes = await api('/api/customers', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: { name: `${TEST_TAG}-pay-cust`, phone: '01000000020' },
  });
  const custId = custRes.json?.customer?.id;
  if (custId) cleanup.customers.push(custId);

  const vehRes = await api('/api/vehicles', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: { customerId: custId, plateNumber: `${TEST_TAG}-P`, make: 'Hyundai', model: 'Elantra', year: 2025 },
  });
  const vehId = vehRes.json?.vehicle?.id;
  if (vehId) cleanup.vehicles.push(vehId);

  const woRes = await api('/api/work-orders', {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: {
      customerId: custId,
      vehicleId: vehId,
      services: [{ serviceName: `${TEST_TAG}-pay-srv`, cost: 1000 }],
    },
  });
  const woId = woRes.json?.workOrder?.id;
  if (woId) cleanup.workOrders.push(woId);

  const invRes = await api(`/api/work-orders/${woId}/convert-to-invoice`, {
    method: 'POST',
    token: TOKEN_OWNER_A,
    body: { discount: 0 },
  });
  const inv = invRes.json?.invoice;
  if (!inv?.id) {
    record(g, 'إنشاء فاتورة اختبار الدفع', 'FAIL', `HTTP ${invRes.status}`);
    return;
  }
  cleanup.invoices.push(inv.id);

  const payBody = { amount: inv.totalAmount, paymentMethod: 'cash', cashBoxName: 'الخزينة الرئيسية' };
  const [p1, p2] = await Promise.all([
    api(`/api/invoices/${inv.id}/payments`, { method: 'POST', token: TOKEN_OWNER_A, body: payBody }),
    api(`/api/invoices/${inv.id}/payments`, { method: 'POST', token: TOKEN_OWNER_A, body: payBody }),
  ]);

  const statuses = [p1.status, p2.status].sort((a, b) => a - b);
  const exactOneSucceeded = statuses[0] === 200 && statuses[1] === 400;

  const check = await api('/api/bootstrap', { token: TOKEN_OWNER_A });
  const freshInv = (check.json?.data?.invoices || []).find((i) => i.id === inv.id);
  const noOverpayment = freshInv && freshInv.paidAmount <= inv.totalAmount + 0.01 && freshInv.remainingAmount === 0;

  record(
    g,
    'طلبان متزامنان: واحد فقط ينجح بدون دفع زائد',
    exactOneSucceeded && noOverpayment ? 'PASS' : 'FAIL',
    `statuses=${statuses.join(',')}, paid=${freshInv?.paidAmount}/${inv.totalAmount}`,
  );
}

async function testAuthLockoutBurst() {
  const g = '1) التحقق من الدخول';
  if (!RUN_LOCKOUT) {
    record(g, 'قفل مؤقت بعد >20 محاولة -> 429', 'SKIP', 'SECURITY_TEST_RUN_LOCKOUT=no');
    return;
  }

  const statuses = [];
  for (let i = 1; i <= 22; i += 1) {
    const res = await api('/api/bootstrap', { token: `invalid-burst-token-${i}` });
    statuses.push(res.status);
  }
  const got429 = statuses.slice(20).every((s) => s === 429);
  record(
    g,
    'قفل مؤقت بعد >20 محاولة فاشلة -> 429',
    got429 ? 'PASS' : 'FAIL',
    `last3=${statuses.slice(-3).join(',')}`,
  );
}

function printSummaryTable() {
  const label = { PASS: 'نجح', FAIL: 'فشل', SKIP: 'تخطّي' };
  const rows = results.map((r) => ({
    المجموعة: r.group,
    الاختبار: r.id,
    الحالة: label[r.status],
    التفاصيل: r.detail,
  }));
  console.log('\n=== تقرير اختبارات الأمان (النسخة التجريبية) ===');
  console.table(rows);

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  const skipped = results.filter((r) => r.status === 'SKIP').length;
  console.log(`الملخص: نجح ${passed} | فشل ${failed} | تخطّي ${skipped}\n`);

  if (failed > 0) process.exitCode = 1;
}

async function main() {
  console.log(`تشغيل اختبارات الأمان على: ${BASE_URL} (الوسم: ${TEST_TAG})`);
  try {
    await testAuthBasics();
    await testCrossWorkspaceIsolation();
    await testInjectionPayloads();
    await testMaliciousUploads();
    await testPriceTampering();
    await testTechnicianRbac();
    await testConcurrentPayments();
  } finally {
    await runCleanup();
  }
  // Run lockout burst LAST so our test IP isn't locked before authenticated tests finish
  await testAuthLockoutBurst();
  printSummaryTable();
}

main().catch((err) => {
  console.error('فشل غير متوقع في سكريبت الاختبار:', err instanceof Error ? err.message : err);
  process.exit(1);
});
