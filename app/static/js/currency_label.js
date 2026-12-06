(function () {
  function readLabel() {
    var el = document.body || document.documentElement;
    var raw = (el && el.getAttribute('data-cop-label')) || 'COP';
    raw = String(raw).trim().toUpperCase();
    return /^[A-Z]{2,8}$/.test(raw) && raw !== 'USD' && raw !== 'USDT' ? raw : 'COP';
  }

  window.copCurrencyLabel = function () {
    return readLabel();
  };

  window.setCopCurrencyLabel = function (label) {
    var next = String(label || '').trim().toUpperCase();
    if (!/^[A-Z]{2,8}$/.test(next) || next === 'USD' || next === 'USDT') return;
    if (document.body) document.body.setAttribute('data-cop-label', next);
    document.querySelectorAll('.js-cop-label').forEach(function (node) {
      node.textContent = next;
    });
  };
})();
