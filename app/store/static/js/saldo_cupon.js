(function () {
  var copyBtn = document.getElementById('notasProjectCopy');
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var text = copyBtn.getAttribute('data-copy') || 'https://notas.tupremiumm.com/';
      var done = function () {
        var icon = copyBtn.querySelector('i');
        copyBtn.classList.add('is-copied');
        copyBtn.title = 'Copiado';
        copyBtn.setAttribute('aria-label', 'Copiado');
        if (icon) icon.className = 'fas fa-check';
        window.setTimeout(function () {
          copyBtn.classList.remove('is-copied');
          copyBtn.title = 'Copiar';
          copyBtn.setAttribute('aria-label', 'Copiar notas.tupremiumm.com');
          if (icon) icon.className = 'fas fa-copy';
        }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () {});
        return;
      }
      var area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); done(); } catch (err) {}
      area.remove();
    });
  }

  var root = document.getElementById('saldoCuponProductos');
  var openBtn = document.getElementById('saldoCuponOpen');
  var modal = document.getElementById('saldoCuponModal');
  if (!root || !openBtn || !modal || root.getAttribute('data-ready') !== '1') return;

  var amountEl = document.getElementById('saldoCuponAmount');
  var codeEl = document.getElementById('saldoCuponCode');
  var genBtn = document.getElementById('saldoCuponGen');
  var usesEl = document.getElementById('saldoCuponUses');
  var daysEl = document.getElementById('saldoCuponDays');
  var saveBtn = document.getElementById('saldoCuponSave');
  var msgEl = document.getElementById('saldoCuponMsg');

  function csrf() {
    var meta = document.querySelector('meta[name="csrf_token"]');
    return meta ? meta.getAttribute('content') || '' : '';
  }

  function setMsg(text) {
    if (msgEl) msgEl.textContent = text || '';
  }

  function randomCode() {
    var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var bytes = new Uint8Array(8);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }

  function fillCode() {
    if (codeEl) codeEl.value = randomCode();
  }

  function closeModal() {
    modal.hidden = true;
  }

  openBtn.addEventListener('click', function (event) {
    event.preventDefault();
    event.stopPropagation();
    setMsg('');
    fillCode();
    modal.hidden = false;
    if (amountEl) amountEl.focus();
  });
  document.getElementById('saldoCuponClose').addEventListener('click', closeModal);
  var infoBtn = document.getElementById('saldoCuponInfo');
  var infoModal = document.getElementById('saldoCuponInfoModal');
  var infoClose = document.getElementById('saldoCuponInfoClose');
  function closeInfo() {
    if (infoModal) infoModal.hidden = true;
  }
  if (infoBtn && infoModal) {
    infoBtn.addEventListener('click', function () {
      infoModal.hidden = false;
    });
    infoModal.addEventListener('click', function (event) {
      if (event.target === infoModal) closeInfo();
    });
  }
  if (infoClose) infoClose.addEventListener('click', closeInfo);
  if (genBtn) genBtn.addEventListener('click', function () {
    fillCode();
    setMsg('');
  });
  if (codeEl) {
    codeEl.addEventListener('input', function () {
      var clean = codeEl.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 16);
      if (clean !== codeEl.value) codeEl.value = clean;
    });
  }
  modal.addEventListener('click', function (event) {
    if (event.target === modal) closeModal();
  });
  saveBtn.addEventListener('click', function () {
    var amount = Number(amountEl.value);
    var uses = usesEl ? Number(usesEl.value || 1) : 1;
    if (!amount || amount <= 0) {
      setMsg('Escribe el saldo.');
      return;
    }
    var code = (codeEl.value || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    codeEl.value = code;
    if (code.length < 7 || code.length > 16) {
      setMsg('El código debe tener entre 7 y 16 letras o números.');
      return;
    }
    saveBtn.disabled = true;
    setMsg('Creando…');
    var headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
    var token = csrf();
    if (token && token !== 'None') headers['X-CSRFToken'] = token;
    fetch(root.getAttribute('data-create-url'), {
      method: 'POST',
      credentials: 'same-origin',
      headers: headers,
      body: JSON.stringify({
        amount: amount,
        code: code,
        uses: uses,
        days: Number(daysEl.value || 0),
      }),
    })
      .then(function (response) { return response.json(); })
      .then(function (data) {
        if (!data.ok) {
          setMsg(data.message || 'No se pudo crear el cupón.');
          return;
        }
        amountEl.value = '';
        fillCode();
        if (usesEl) usesEl.value = '1';
        daysEl.value = '';
        setMsg(data.message || 'Cupón pendiente.');
      })
      .catch(function () { setMsg('Error de red.'); })
      .finally(function () { saveBtn.disabled = false; });
  });
})();
