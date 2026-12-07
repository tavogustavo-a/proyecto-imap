/**
 * Recuerda en el servidor la opción Mostrar de cada lista.
 * Vale para los select de cantidad (Todos, 5, 10, …).
 */
(function () {
  'use strict';

  var SIZES = {};
  var applying = false;

  function csrfToken() {
    var meta = document.querySelector('meta[name="csrf_token"]');
    if (meta && meta.getAttribute('content')) return meta.getAttribute('content');
    var match = document.cookie.match(/(?:^|;\s*)_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  function isPageSizeSelect(el) {
    if (!el || el.tagName !== 'SELECT') return false;
    if (el.getAttribute('data-page-size') === 'off') return false;
    if (el.classList.contains('usuarios-per-page-select') || el.classList.contains('subusers-per-page-select')) return true;
    if (el.hasAttribute('data-page-size-key')) return true;
    var id = el.id || '';
    return /perpage|per-page|showcount|showuser|showlog|showtwofa|showperm/i.test(id);
  }

  function keyFor(el) {
    return el.getAttribute('data-page-size-key') || el.id || el.name || '';
  }

  function selects() {
    return Array.prototype.filter.call(document.querySelectorAll('select'), isPageSizeSelect);
  }

  function applyOne(el) {
    var key = keyFor(el);
    if (!key || !Object.prototype.hasOwnProperty.call(SIZES, key)) return;
    var value = String(SIZES[key]);
    if (el.id === 'showPermPricesCount' && value !== '5' && value !== '10' && value !== '20') value = '20';
    var has = Array.prototype.some.call(el.options, function (opt) { return opt.value === value; });
    if (!has || el.value === value) return;
    applying = true;
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    applying = false;
  }

  function applyAll() {
    selects().forEach(applyOne);
  }

  function save(key, value) {
    SIZES[key] = value;
    fetch('/api/list-page-sizes', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': csrfToken()
      },
      body: JSON.stringify({ key: key, value: value })
    }).catch(function () {});
  }

  function boot() {
    document.addEventListener('change', function (e) {
      if (applying) return;
      var el = e.target;
      if (!isPageSizeSelect(el)) return;
      var key = keyFor(el);
      if (!key) return;
      var stored = el.value;
      if (el.id === 'showPermPricesCount' && (stored === '50' || stored === 'all')) stored = '20';
      save(key, stored);
    });
    fetch('/api/list-page-sizes', { credentials: 'same-origin', headers: { 'X-CSRFToken': csrfToken() } })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || data.status !== 'ok' || !data.sizes) return;
        SIZES = data.sizes;
        applyAll();
      })
      .catch(function () {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
