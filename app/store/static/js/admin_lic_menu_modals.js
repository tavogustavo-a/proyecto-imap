(function () {
  if (window.__adminLicMenuModalsBoot) return;
  window.__adminLicMenuModalsBoot = true;
  var self = document.currentScript;
  var sharedJs = self ? self.getAttribute('data-shared-js') : '';
  var licJs = self ? self.getAttribute('data-lic-js') : '';
  var storeCss = self ? self.getAttribute('data-store-css') : '';

  function ensureCss() {
    if (!storeCss) return;
    var wanted = storeCss.split('?')[0];
    var already = false;
    document.querySelectorAll('link[rel="stylesheet"]').forEach(function (link) {
      var href = link.getAttribute('href') || '';
      if (href.split('?')[0] === wanted) already = true;
    });
    if (already) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = storeCss;
    link.setAttribute('data-admin-lic-modals-css', '1');
    document.head.appendChild(link);
  }

  if (typeof window.getCSRFToken !== 'function') {
    window.getCSRFToken = function () {
      var meta = document.querySelector('meta[name="csrf_token"]');
      return meta ? (meta.getAttribute('content') || '') : '';
    };
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = src;
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('script')); };
      document.body.appendChild(script);
    });
  }

  function ensureJs() {
    if (typeof window.showSaldoClientesModal === 'function' && typeof window.showGestionarProductosModal === 'function') {
      return Promise.resolve();
    }
    if (window.__adminLicJsPromise) return window.__adminLicJsPromise;
    window.__adminLicJsPromise = loadScript(sharedJs).then(function () {
      return loadScript(licJs);
    });
    return window.__adminLicJsPromise;
  }

  function closeOpenMenu(fromEl) {
    var menu = fromEl && fromEl.closest
      ? fromEl.closest('.mobile-menu, .mobile-menu-store, #mobileMenu, #mobileMenu2')
      : null;
    if (menu) menu.classList.add('hidden');
    var overlay = document.getElementById('menuOverlay');
    if (overlay) overlay.classList.remove('active');
  }

  document.addEventListener('click', function (event) {
    var saldoBtn = event.target.closest ? event.target.closest('#btnSaldoClientes') : null;
    var prodBtn = event.target.closest ? event.target.closest('#btnGestionarProductos') : null;
    var btn = saldoBtn || prodBtn;
    if (!btn) return;
    event.preventDefault();
    event.stopPropagation();
    if (window.__adminLicModalOpening) return;
    window.__adminLicModalOpening = true;
    closeOpenMenu(btn);
    ensureCss();
    ensureJs().then(function () {
      if (saldoBtn) {
        return window.showSaldoClientesModal();
      }
      return window.loadLicenses({ skipGridRender: true, skipDaysRefresh: true }).then(function () {
        window.showGestionarProductosModal();
      });
    }).catch(function () {
      window.alert('No se pudo abrir el modal.');
    }).finally(function () {
      window.__adminLicModalOpening = false;
    });
  }, true);
})();
