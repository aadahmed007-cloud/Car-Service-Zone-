(function () {
  var RELOAD_COOLDOWN_MS = 15000;
  var RELOAD_KEY = 'csz_boot_reload_at';
  var renderedFallback = false;

  function getRoot() {
    return document.getElementById('root');
  }

  function isMounted() {
    var root = getRoot();
    return Boolean(root && root.dataset && root.dataset.cszMounted === '1');
  }

  function tryAutoReload() {
    try {
      var now = Date.now();
      var last = Number(window.sessionStorage.getItem(RELOAD_KEY) || '0');
      if (!last || now - last > RELOAD_COOLDOWN_MS) {
        window.sessionStorage.setItem(RELOAD_KEY, String(now));
        window.location.reload();
        return true;
      }
    } catch (_) {
      // Ignore restricted sessionStorage errors
    }
    return false;
  }

  function showRecoveryScreen(reason) {
    if (isMounted() || renderedFallback) return;
    var root = getRoot();
    if (!root) return;
    renderedFallback = true;

    var wrap = document.createElement('div');
    wrap.dir = 'rtl';
    wrap.style.cssText =
      'min-height:100vh;display:flex;align-items:center;justify-content:center;background:#020617;color:#f8fafc;padding:24px;font-family:Cairo,system-ui,sans-serif;';

    var card = document.createElement('div');
    card.style.cssText =
      'max-width:440px;width:100%;background:#0f172a;border:1px solid rgba(249,115,22,0.35);border-radius:24px;padding:28px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,0.45);';

    var title = document.createElement('h1');
    title.textContent = 'حدث انقطاع مؤقت أثناء تحميل النظام';
    title.style.cssText = 'font-size:18px;font-weight:800;margin:0 0 10px 0;color:#ffffff;';

    var desc = document.createElement('p');
    desc.textContent =
      reason ||
      'تعذّر استكمال تشغيل الواجهة بالكامل (غالباً بعد تحديث الخادم أو انقطاع الشبكة). اضغط على إعادة التحميل للمتابعة.';
    desc.style.cssText = 'font-size:13px;color:#cbd5e1;margin:0 0 20px 0;line-height:1.7;';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'إعادة تحميل الصفحة';
    btn.style.cssText =
      'padding:11px 22px;border-radius:12px;border:none;background:#f97316;color:#ffffff;font-weight:800;font-size:13px;cursor:pointer;';
    btn.addEventListener('click', function () {
      try {
        window.sessionStorage.removeItem(RELOAD_KEY);
        window.sessionStorage.removeItem('csz_preload_reloaded_at');
      } catch (_) {}
      window.location.reload();
    });

    card.appendChild(title);
    card.appendChild(desc);
    card.appendChild(btn);
    wrap.appendChild(card);
    root.replaceChildren(wrap);
  }

  window.addEventListener(
    'error',
    function (event) {
      if (isMounted()) return;
      var target = event && event.target;
      var isScriptOrLink =
        target &&
        (target.tagName === 'SCRIPT' || target.tagName === 'LINK') &&
        typeof (target.src || target.href) === 'string';

      if (isScriptOrLink || (event && event.message && /Failed to fetch|dynamically imported|Loading chunk/i.test(event.message))) {
        if (tryAutoReload()) return;
        showRecoveryScreen('تعذّر تحميل ملفات التشغيل بعد التحديث. يرجى إعادة تحميل الصفحة.');
        return;
      }

      if (event && event.message) {
        showRecoveryScreen('حدث خطأ أثناء بدء تشغيل الواجهة: ' + String(event.message).slice(0, 140));
      }
    },
    true,
  );

  window.addEventListener('unhandledrejection', function (event) {
    if (isMounted()) return;
    var reason = event && event.reason;
    var msg = reason && reason.message ? String(reason.message) : String(reason || '');
    if (/Failed to fetch|dynamically imported|Loading chunk|MIME type/i.test(msg)) {
      if (tryAutoReload()) return;
    }
    showRecoveryScreen('تعذّر إكمال تحميل الواجهة. يرجى إعادة تحميل الصفحة.');
  });

  window.setTimeout(function () {
    if (!isMounted()) {
      showRecoveryScreen('استغرق تحميل التطبيق وقتاً أطول من المعتاد. اضغط لإعادة المحاولة.');
    }
  }, 14000);
})();
