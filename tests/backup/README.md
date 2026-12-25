# دليل اختبارات النسخ الاحتياطي والاستعادة الكامل (Car Service Zone)

يوضح هذا الدليل كيفية التحقق الآلي من منظومة النسخ الاحتياطي والاستعادة (`الإصدار 2.0`) على قاعدة بيانات **PostgreSQL معزولة ومؤقتة بالكامل** عبر **GitHub Actions** أو محلياً دون أي مساس ببيانات الورشة الفعلية أو قواعد التطوير/المعاينة/الإنتاج.

---

## 1. كيف تعمل قاعدة البيانات الاختبارية المؤقتة (Disposable Test Database)؟
- عند تشغيل سير العمل على GitHub Actions، يقوم المشغّل (`ubuntu-latest`) بتشغيل حاوية **PostgreSQL 16 مؤقتة** داخل بيئة الاختبار فقط (`csz_backup_ci_ephemeral`) مع مستخدم اختباري مؤقت (`csz_ci_test_user`).
- لا يتصل الاختبار بأي قاعدة بيانات سحابية أو قاعدة عملاء حقيقية ولا يستخدم أي مفاتيح أو أسرار إنتاجية (`Secrets`).
- جميع البيانات داخل الاختبار هي **بيانات اصطناعية تجريبية بالكامل**، وتُحذف الحاوية وجميع سجلاتها تلقائياً فور انتهاء التشغيل.

## 2. كيف يتم تهيئة مخطط الجداول (Schema Initialization)؟
- قبل تشغيل اختبارات التكامل، ينفّذ سير العمل الأمر:
  `bunx drizzle-kit push --config=src/db/drizzle.config.ts --force`
  موجّهاً حصرياً إلى حاوية PostgreSQL المؤقتة (`127.0.0.1:5432`) لإنشاء الجداول الـ 23 من `src/db/schema.ts` مطابقةً لبنية التطبيق الفعلية.
- يتحقق سكريبت `tests/backup/run-backup-tests.ts` (عند تفعيل `BACKUP_TEST_REQUIRE_PREINITIALIZED_SCHEMA=yes`) من وجود كافة الجداول الـ 23 قبل البدء؛ وإذا فُقد أي جدول يتوقف الاختبار فوراً.

## 3. كيف تشغّل الاختبارات يدوياً من GitHub؟
1. افتح مستودع المشروع على موقع **GitHub**.
2. من الشريط العلوي، اضغط على تبويب **Actions**.
3. من القائمة الجانبية اليسرى، اختر سير العمل المسمى:
   **`Car Service Zone - Backup Integration Tests`**
4. اضغط على زر **Run workflow** في أعلى اليمين، ثم اختر الفرع المطلوب (مثل `main`) واضغط **Run workflow** لتأكيد التشغيل.
5. *(تلقائياً)*: يعمل هذا السير أيضاً عند فتح أي **Pull Request** يمس ملفات النسخ الاحتياطي أو قاعدة البيانات.

## 4. أين تجد نتائج الاختبارات؟
1. من تبويب **Actions**، اضغط على أحدث تشغيل في قائمة **Car Service Zone - Backup Integration Tests**.
2. اضغط على اسم المهمة: **`Backup & Restore Verification (PostgreSQL)`**.
3. ستظهر جميع الخطوات بالترتيب:
   - `TypeScript typecheck` (`bun run lint`)
   - `Production web build` (`bun run build`)
   - `Run backup validation & limit unit tests` (`bun run test:backup:unit`)
   - `Run full PostgreSQL backup & restore integration tests` (`bun run test:backup`)
4. علامة الصح الخضراء (✓) تعني نجاح الخطوة، وإشارة الخطأ الحمراء (✕) تعني فشلها.

## 5. كيف تعرف أي اختبار فشل؟
- اضغط على الخطوة التي ظهرت بجانبها علامة (✕) الحمراء لعرض السجل (Logs).
- في خطوة اختبارات التحقق (`test:backup:unit`) يظهر كل سطر بصيغة `PASS: ...` أو `FAIL: ...` مع سبب الفشل الدقيق.
- في خطوة اختبارات قاعدة البيانات (`test:backup`) تُطبع حالة كل مجموعة سيناريوهات بوضوح مثل:
  - `SCENARIO 01 PASS` / `SCENARIO 20 PASS`
  - `SCENARIOS A, C, G & 01-13, 18 PASS`
  - `SCENARIO B (17) PASS` (اختبار التراجع عن المعاملة عند الخطأ)
  - `SCENARIO D & 22 PASS` (تكرار الاستعادة والاستبدال الآمن)
  - `SCENARIO E (All 12 Mandatory Cases + 2-Connection PostgreSQL Concurrency) PASS` (رفض الاستعادة برمز `409` وحفظ أي تغييرات لاحقة لنسخة الأمان أو متزامنة)
  - `SCENARIO F (PostgreSQL) PASS` (اختبار الحجم وتوافق حدود الـ `10 MiB` بين التصدير والمعاينة والاستبدال)
  - في حال حدوث خطأ برمجي أو عدم تطابق، يتوقف السكريبت ويطبع رسالة `AssertionError` توضّح القيمة المتوقعة مقابل القيمة الفعلية.

## 6. كيف تعيد تشغيل الاختبارات محلياً على بيئة معزولة؟
### أ) اختبارات التحقق والحدود السريعة (لا تحتاج قاعدة بيانات):
```bash
bun run test:backup:unit
# أو
npm run test:backup:unit
```

### ب) اختبارات التكامل الكاملة مع PostgreSQL معزولة ومؤقتة:
> **تحذير مهم:** يرفض السكريبت التشغيل تلقائياً إذا لم تضبط متغير التأكيد `BACKUP_TEST_ISOLATED_DB_CONFIRM=yes` أو إذا طابق رابط الاختبار قاعدة البيانات المهيأة في `DATABASE_URL` / `SQL_DB_NAME`.

1. أنشئ قاعدة بيانات محلية فارغة مخصصة للاختبار فقط (مثلاً باستخدام Docker):
```bash
docker run --name csz-backup-test-pg -e POSTGRES_DB=csz_backup_test_isolated -e POSTGRES_USER=csz_test -e POSTGRES_PASSWORD=csz_test_pw -p 5432:5432 -d postgres:16
```
2. هيّئ الجداول عليها عبر Drizzle:
```bash
SQL_HOST=127.0.0.1 SQL_DB_NAME=csz_backup_test_isolated SQL_ADMIN_USER=csz_test SQL_ADMIN_PASSWORD=csz_test_pw SQL_SSL=false \
bunx drizzle-kit push --config=src/db/drizzle.config.ts --force
```
*(ملاحظة: تأكد من تشغيل `drizzle-kit push` على المنفذ 5432 أو استخدام السكريبت مباشرة بدون `BACKUP_TEST_REQUIRE_PREINITIALIZED_SCHEMA` ليقوم بإنشاء الجداول في القاعدة المعزولة تلقائياً).*
3. شغّل اختبارات التكامل:
```bash
BACKUP_TEST_ISOLATED_DB_CONFIRM=yes \
TEST_DATABASE_URL="postgres://csz_test:csz_test_pw@127.0.0.1:5432/csz_backup_test_isolated" \
bun run test:backup
```
4. احذف حاوية الاختبار بعد الانتهاء:
```bash
docker rm -f csz-backup-test-pg
```
