# اختبارات الأمان (على نسخة تجريبية فقط)

سكريبت `run-security-tests.mjs` يعمل بـ Node 20+ و`fetch` المدمجة دون أي مكتبات إضافية، ويرفض التشغيل في الإنتاج أو بدون تأكيد صريح.

## التشغيل

```bash
SECURITY_TEST_CONFIRM=yes \
TEST_BASE_URL=http://127.0.0.1:3000 \
TEST_TOKEN_OWNER_A="<Firebase ID token for owner A>" \
TEST_TOKEN_OWNER_B="<Firebase ID token for owner B (different workspace)>" \
TEST_TOKEN_TECH="<Firebase ID token for role=technician>" \
node tests/security/run-security-tests.mjs
```

## ملاحظات مهمة
- إذا لم تمرر أحد التوكنات، تُعرض اختباراته بحالة **تخطّي** بدلًا من الفشل، بينما تعمل اختبارات الدخول الأساسي وCSP والقفل المؤقت تلقائيًا.
- اختبار القفل المؤقت (>20 محاولة فاشلة) يعمل **في النهاية** لتجنّب حظر عنوان الـ IP قبل بقية الاختبارات؛ ويمكن تعطيله مؤقتًا بـ `SECURITY_TEST_RUN_LOCKOUT=no`.
- بعد تشغيل اختبار القفل المؤقت على قاعدة التجارب، امسح سجل الاختبار من `auth_lockouts` قبل إعادة المحاولة:
  `DELETE FROM auth_lockouts WHERE ip = '127.0.0.1';`
- يرفض السكريبت الروابط غير المحلية إلا عند تمرير `SECURITY_TEST_ALLOW_REMOTE=yes`.
- تُنظَّف جميع سجلات الاختبار (الموسومة بـ `sec-test-*`) تلقائيًا بعد انتهاء التشغيل.
