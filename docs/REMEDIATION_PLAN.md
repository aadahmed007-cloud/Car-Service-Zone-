# خطة الإصلاح والتحسين — Car Service Zone

توثّق هذه الخطة ما أُنجز فعليًا خلال دفعات الإصلاح والتحسين السابقة، والأعمال المؤجّلة أو قرارات المالك المطلوبة قبل الإطلاق النهائي للإنتاج.

---

## أولاً: البنود المُنجزة

- **الأنواع وStrict TypeScript**:
  - إضافة `@types/react` و`@types/react-dom` إلى `devDependencies`.
  - تفعيل `"strict": true` في `tsconfig.json` ومعالجة أخطاء الأنواع بدون استخدام `any` أو `ts-ignore` (تنظيف `ErrorBoundary.tsx` وتصحيح `workOrder.parts` في `DashboardView.tsx`).
- **اختبارات CI وأوامر Bun**:
  - إضافة خطوات تشغيل `bun run test:finance` و`bun run test:backup:unit` قبل البناء في `.github/workflows/security-checks.yml`.
  - توحيد أوامر `README.md` وسكربت `dist:win` على Bun.
- **اعتماديات الإنتاج**:
  - فحص وتحديث الاعتماديات الإنتاجية؛ نتيجة `bun audit --prod` الحالية: **0 ثغرات** (371 حزمة مفحوصة).
- **الأصول والوصول وتنظيف الأنواع**:
  - حذف النسخة المكررة من الشعار في `src/assets/images/` مع الإبقاء على النسخة المستخدمة في `public/assets/images/`.
  - إضافة تسميات وصول عربية (`aria-label`) للأزرار الأيقونية في شريط التنقل والنوافذ والشاشات.
  - إزالة جميع استخدامات `any` الصريحة في الواجهة (`WorkshopContext.tsx` و`DashboardView.tsx`).
- **التحقق من المدخلات وحماية الحذف**:
  - السماح بغياب البريد الإلكتروني اختياريًا للعملاء والموردين، ومنع حذف أي عميل أو مركبة مرتبطين بكروت صيانة أو فواتير (409) مع اختبارات مغطّية.
- **تقسيم `src/server/apiRouter.ts` حسب المجال الوظيفي (اكتمل — 62 مسارًا ثابتًا)**:
  - انخفض `src/server/apiRouter.ts` من **3,423** إلى **182** سطرًا (5 مسارات قراءة أساسية + مسار شعار عام واحد).
  - الراوترات المستخرجة تحت `src/server/routes/`:
    - `customersVehiclesRouter.ts` (284 سطرًا — 6 مسارات)
    - `partsRouter.ts` (159 سطرًا — 4 مسارات)
    - `suppliersPurchasingRouter.ts` (343 سطرًا — 6 مسارات)
    - `workOrdersRouter.ts` (665 سطرًا — 8 مسارات)
    - `invoicesPaymentsRouter.ts` (654 سطرًا — 6 مسارات)
    - `expensesCashBoxRouter.ts` (255 سطرًا — 4 مسارات)
    - `bookingsRouter.ts` (285 سطرًا — 4 مسارات)
    - `staffAdminRouter.ts` (443 سطرًا — 9 مسارات)
    - `settingsRouter.ts` (141 سطرًا — 3 مسارات)
    - `backupRouter.ts` (180 سطرًا — 6 مسارات)
    - `routeHelpers.ts` (53 سطرًا — دوال مشتركة، `UPLOAD_ROOT`، و`sensitiveMutationLimiter` مشترك بدون تكرار أو استيراد دائري)
- **تقسيم `src/utils/printDocument.ts` حسب نوع المستند (اكتمل)**:
  - أصبح `src/utils/printDocument.ts` ملف إعادة تصدير (`barrel` — **19** سطرًا بدلًا من **2,351**) بنفس الأسماء والأنواع.
  - الوحدات تحت `src/utils/print/`: `shared.ts` (498)، `invoiceDocument.ts` (1,025)، `workOrderDocument.ts` (183)، `shiftClosureDocument.ts` (134)، `financialReportDocument.ts` (191)، `exportPdf.ts` (344 مع إبقاء الاستيراد الديناميكي لـ `html2canvas` و`jspdf`).
- **تقسيم المرحلة الأولى من `src/context/WorkshopContext.tsx` (اكتمل)**:
  - انخفض `src/context/WorkshopContext.tsx` من **2,096** إلى **1,782** سطرًا مع الإبقاء على واجهة `useWorkshop` وإعادة تصدير الأنواع.
  - الوحدات الصرفة تحت `src/context/workshop/`: `types.ts` (317)، `defaults.ts` (23)، `apiHelpers.ts` (29).
- **أساس حسابات الأموال بالقروش الصحيحة واختباراتها**:
  - إنشاء `src/utils/money.ts` (77 سطرًا) بدوال نقية تعمل على أعداد صحيحة بالقروش (`toPiasters`، `fromPiasters`، `addMoney`، `subtractMoney`، `sumMoney`، `percentOfMoney`، `roundMoney`) مع معالجة صريحة للقيم غير المنتهية والسالبة.
  - إعادة تصدير `roundMoney` من `src/utils/money.ts` في `src/db/queries.ts` بنفس التوقيع.
  - ترحيل `computeInvoiceValuesWithExecutor` في `src/server/workshopFinance.ts` للعمل بالقروش الصحيحة مع إبقاء نفس قواعد التقريب والحدود.
  - إضافة `tests/finance/run-money-unit-tests.ts` (175 سطرًا — **8** مجموعات اختبارات وحدة) وربطها بسكربت `test:finance` بجانب اختبارات السلامة السبعة.

---

## ثانيًا: البنود المتبقية (قرارات مالك / عمل مستقبلي)

### (أ) نسخة سطح المكتب Electron للإنتاج والتوزيع الآمن *(قرار مالك)*
- **الوضع الحالي**: يعتمد ملف `electron/server-config.json` على رابط المعاينة الحالي، وتُبنى الحزمة عبر `bun run dist:win` بدون توقيع رقمي لنظام Windows أو آلية تحديث تلقائي.
- **الخطوات المقترحة**:
  1. تخصيص رابط إنتاج ثابت (HTTPS) وتحديث `electron/server-config.json` عند اعتماد الإطلاق.
  2. إعداد شهادة توقيع كود Windows (EV أو OV) ضمن متغيرات بيئة البناء لتجنّب تحذيرات SmartScreen.
  3. إضافة `electron-updater` وقناة تحديث تلقائي موقّعة ومختبرة.
  4. التحقق من عزل الجلسات والكوكيز وقائمة `authHosts` على نطاق الإنتاج النهائي.

### (ب) ترحيل باقي حسابات الأموال للقروش الصحيحة *(عمل مستقبلي)*
- **الوضع الحالي**: تم ترحيل `roundMoney` و`computeInvoiceValuesWithExecutor` إلى `src/utils/money.ts`، بينما ما زالت باقي الحسابات الوسيطة في الخادم والواجهة وتقارير الربحية تعتمد على تعبيرات `number` مع استدعاءات `roundMoney`.
- **الخطوات المقترحة**:
  1. ترحيل حسابات الدفعات والمرتجعات والإلغاءات والقيود العكسية والمصروفات والتحويلات ومدفوعات الموردين وأوامر الشراء وتقارير الربحية تدريجيًا إلى دوال `src/utils/money.ts`.
  2. دراسة استخدام أعمدة قروش صحيحة أو إبقاء `numeric(12,2)` في قاعدة البيانات حسب متطلبات التقارير.

### (ج) ترقية أدوات البناء والتطوير وتجاوزات `overrides` محددة النطاق *(قيد المتابعة حتى تحديث upstream)*
- **الوضع الحالي**: اعتماديات الإنتاج خالية من الثغرات (`bun audit --prod` = **0**). تم تحديث `electron-builder` داخل الإصدار الرئيسي 26 من `26.18.0` إلى `26.18.1` مع إبقاء `drizzle-kit` على `0.31.11`، وإضافة تجاوزات (`overrides`) محددة النطاق في `package.json` لحل ثغرات أدوات التطوير (مع الإبقاء على تجاوز الإنتاج القائم `qs: ^6.17.2`):
  - **`app-builder-lib > tar: ^8.2.1`** (المحسوم: `tar@8.2.5` مرفوع إلى الجذر بدل `tar@7.5.24`): سد ثغرات `tar@7` في سلسلة `electron-builder`. **شرط الإزالة**: عند ترقية `app-builder-lib` في `upstream` للاعتماد على `tar >= 8.2.1` (أو إصدار مصلح رسميًا).
  - **`app-builder-lib > minimatch: ^11.0.8`** (المحسوم: `minimatch@11.0.33` بدل `minimatch@10.2.6`): سد ثغرات `minimatch@10` في سلسلة `electron-builder`. **شرط الإزالة**: عند تحديث `app-builder-lib` للاعتماد على `minimatch >= 11.0.8`.
  - **`app-builder-lib > semver: ^7.8.6`** (المحسوم: `semver@7.8.6` بدل `semver@7.7.4`): سد ثغرة `semver@7.7.4` داخل `app-builder-lib`. **شرط الإزالة**: عند تحديث `app-builder-lib` للاعتماد على `semver >= 7.8.6`.
  - **`@electron/universal > minimatch: ^11.0.8`** (المحسوم: `minimatch@11.0.33` مرفوع إلى الجذر بدل `minimatch@9.0.9`): سد ثغرات `minimatch@9` في `@electron/universal`. **شرط الإزالة**: عند تحديث `@electron/universal` في `upstream` للاعتماد على `minimatch >= 11.0.8`.
  - **`node-gyp > tar: ^8.2.1`** (المحسوم: `tar@8.2.5` مرفوع إلى الجذر بدل `tar@7.5.24`): سد ثغرات `tar@7` داخل `node-gyp`. **شرط الإزالة**: عند تحديث `node-gyp` في `upstream` للاعتماد على `tar >= 8.2.1`.
  - **`@esbuild-kit/core-utils > esbuild: ^0.25.12`** (المحسوم: `esbuild@0.25.12` مرفوع إلى الجذر بدل `esbuild@0.18.20`): سد ثغرات `esbuild@0.18.20` ضمن سلسلة `drizzle-kit@0.31.11` مع إبقاء `drizzle-kit` على إصداره المستقر دون 1.0 RC ودون تخفيض. **شرط الإزالة**: عند ترقية `drizzle-kit` أو `@esbuild-kit/core-utils` في `upstream` للتخلي عن `esbuild@0.18.x` واعتماد `esbuild >= 0.25.12`.
  - **`qs: ^6.17.2`** *(تجاوز إنتاجي قائم مسبقًا)*: أُبقي كما هو دون تعديل. **شرط الإزالة**: عند اعتماد جميع الحزم المستهلكة لـ `qs >= 6.17.2` مباشرةً.
- **تنبيه تحقق Electron**: نجاح بناء الواجهة (`bun run build` عبر Vite) لا يثبت سلامة تغليف تطبيق Electron على نظام Windows؛ يجب اختبار `bun run dist:win` فعليًا على جهاز Windows (مع التحقق من أن تغيير الإصدارات الرئيسية لـ `tar@8` و`minimatch@11` لا يكسر خطوات التغليف) قبل اعتماد الإصدار النهائي.
- **الخطوات المتبقية**: مراقبة إصدارات `upstream` لإزالة كل override فور تحقق شرط إزالتها، ومراجعة أي ثغرات متبقية في اعتماديات التطوير الأخرى مثل `minimatch@3/5` أو `semver@5/6` عند ترقية حزمها الأب (`@electron/asar`, `dir-compare`, `filelist`, `glob`, `tiny-async-pool`, `@electron/get`).

### (د) استكمال تقسيم `WorkshopContext.tsx` وتحميل الحزم الكسول *(عمل مستقبلي)*
- **الوضع الحالي**: تم فصل الأنواع والثوابت ودوال المساعدة من `WorkshopContext.tsx`، كما تم الحفاظ على الاستيراد الديناميكي لـ `jspdf` و`html2canvas` وفصل `exportPdf.ts`، لكن ما زال `WorkshopProvider` ملفًا واحدًا (1,782 سطرًا) وحزمة `vendor-recharts` كبيرة نسبيًا.
- **الخطوات المقترحة**:
  1. فصل أفعال `WorkshopProvider` تدريجيًا إلى خطافات/سياقات أصغر لتقليل إعادة التصيير وتسهيل الصيانة.
  2. تطبيق تحميل كسول إضافي للرسوم البيانية غير المستخدمة في الفتح الأولي ومراقبة أحجام الحزم بعد `bun run build`.

### (هـ) اختبارات واجهة للمسارات الحرجة (E2E) *(عمل مستقبلي)*
- **الوضع الحالي**: تتوفر اختبارات وحدة الأموال (`tests/finance/run-money-unit-tests.ts`)، واختبارات السلامة المالية (`tests/finance/run-integrity-tests.ts`)، واختبارات وحدة النسخ الاحتياطي (`tests/backup/run-validation-unit-tests.ts`)، لكن لا توجد اختبارات واجهة آلية بالمتصفح.
- **الخطوات المقترحة**: إضافة Playwright لتغطية المسارات الحرجة (تسجيل الدخول، إنشاء عميل/مركبة بدون إيميل، فتح كارت صيانة، إصدار فاتورة وتحصيل دفعة، إلغاء فاتورة بقيد عكسي، رفض مصروف متجاوز للرصيد) ضد قاعدة بيانات اختبار معزولة.

### (و) ترخيص المستودع (`LICENSE`) *(قرار مالك)*
- **الوضع الحالي**: لا يوجد ملف `LICENSE` في جذر المستودع.
- **الخطوات المقترحة**: تحديد نموذج الترخيص المطلوب (ملكية خاصة `Proprietary` أو ترخيص مفتوح المصدر محدد) وإضافة ملف `LICENSE` وحقل `license` المناسب في `package.json`.
