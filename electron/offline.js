(function () {
  var btn = document.getElementById('retryBtn');
  if (!btn) return;

  btn.addEventListener('click', function () {
    btn.disabled = true;
    btn.textContent = 'جارٍ الاتصال...';
    if (window.electronAPI && typeof window.electronAPI.retryConnect === 'function') {
      window.electronAPI.retryConnect().finally(function () {
        setTimeout(function () {
          btn.disabled = false;
          btn.textContent = 'إعادة المحاولة';
        }, 1200);
      });
    } else {
      window.location.reload();
    }
  });
})();
