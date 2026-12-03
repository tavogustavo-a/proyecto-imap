(function () {
  var root = document.getElementById('bemovilServicios');
  if (!root) return;

  var statusEl = document.getElementById('bemovilStatus');
  var productEl = document.getElementById('bemovilProduct');
  var fieldsEl = document.getElementById('bemovilFields');
  var resultEl = document.getElementById('bemovilResult');
  var searchEl = document.getElementById('bemovilSearch');
  var loaded = false;

  function csrf() {
    var meta = document.querySelector('meta[name="csrf_token"]');
    return meta ? meta.getAttribute('content') || '' : '';
  }

  function post(url, body) {
    var headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
    var token = csrf();
    if (token && token !== 'None') headers['X-CSRFToken'] = token;
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: headers,
      body: JSON.stringify(body || {}),
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (payload) {
        payload._status = response.status;
        return payload;
      });
    });
  }

  function setResult(text) {
    if (resultEl) resultEl.textContent = text || '';
  }

  function formData() {
    var data = { productId: Number(productEl.value || 0) };
    fieldsEl.querySelectorAll('[data-bemovil-field]').forEach(function (input) {
      data[input.getAttribute('data-bemovil-field')] = input.value;
    });
    return data;
  }

  function renderFields(product) {
    fieldsEl.innerHTML = '';
    var inputs = [];
    var source = product && (product.Product || product.product || product);
    var form = source && (source.form || source.Form);
    if (form && Array.isArray(form.inputs)) inputs = form.inputs;
    if (!inputs.length) {
      inputs = [
        { name: 'customerCellphone', label: 'Celular' },
        { name: 'amount', label: 'Valor' },
      ];
    }
    inputs.forEach(function (field) {
      if (!field || field.disabled) return;
      var name = field.name || field.key;
      if (!name || name === 'productId') return;
      var label = document.createElement('label');
      label.className = 'bemovil-label';
      label.textContent = field.label || field.placeholder || name;
      var input = document.createElement('input');
      input.className = 'search-input';
      input.setAttribute('data-bemovil-field', name);
      input.autocomplete = 'off';
      if (field.type === 'number' || name === 'amount') input.inputMode = 'decimal';
      if (field.required) input.required = true;
      label.appendChild(input);
      fieldsEl.appendChild(label);
    });
  }

  function loadProduct() {
    var productId = Number(productEl.value || 0);
    if (!productId) return;
    post(root.getAttribute('data-product-url'), { productId: productId }).then(function (payload) {
      if (!payload.ok) {
        setResult(payload.message || payload.error || 'No se pudo abrir el producto.');
        return;
      }
      renderFields(payload.product || {});
      setResult('');
    });
  }

  function fillProducts(rows) {
    var current = productEl.value;
    productEl.innerHTML = '';
    (rows || []).forEach(function (row) {
      var option = document.createElement('option');
      option.value = String(row.id);
      option.textContent = (row.category ? row.category + ' · ' : '') + row.name;
      productEl.appendChild(option);
    });
    if (current) productEl.value = current;
    if (productEl.options.length) loadProduct();
    else setResult('Bemovil no devolvió productos.');
  }

  function loadProducts() {
    setResult('Cargando productos…');
    post(root.getAttribute('data-products-url'), {
      data: { search: searchEl.value || '' },
    }).then(function (payload) {
      if (!payload.ok) {
        setResult(payload.message || payload.error || 'No se pudo consultar el catálogo.');
        return;
      }
      fillProducts(payload.products || []);
    }).catch(function () {
      setResult('No se pudo consultar el catálogo.');
    });
  }

  function loadStatus() {
    post(root.getAttribute('data-status-url'), {}).then(function (payload) {
      if (!payload.ok) {
        statusEl.textContent = payload.configured === false ? '' : (payload.message || payload.error || '');
        return;
      }
      var business = payload.business || {};
      var balance = business.balance == null ? '—' : business.balance;
      statusEl.textContent = (business.name ? business.name + ' · ' : '') + 'Saldo ' + balance;
      if (!loaded) {
        loaded = true;
        loadProducts();
      }
    }).catch(function () {
      statusEl.textContent = 'No se pudo consultar Bemovil.';
    });
  }

  function send(url, confirmSale) {
    var data = formData();
    if (!data.productId) {
      setResult('Elige un producto.');
      return;
    }
    if (confirmSale && !window.confirm('¿Vender esta recarga o servicio con el saldo de Bemovil?')) return;
    setResult(confirmSale ? 'Vendiendo…' : 'Consultando…');
    post(url, { data: data }).then(function (payload) {
      if (!payload.ok) {
        setResult(payload.message || payload.error || 'Bemovil rechazó la operación.');
        return;
      }
      if (confirmSale) {
        setResult((payload.message || 'Exitoso') + (payload.transactionId ? ' · ' + payload.transactionId : ''));
        loadStatus();
        return;
      }
      var result = payload.result || {};
      var info = result.data || result;
      var amount = info.amount || info.Amount || '';
      setResult(result.message || (amount ? 'Valor a cobrar: ' + amount : 'Consulta lista.'));
      if (amount) {
        var amountInput = fieldsEl.querySelector('[data-bemovil-field="amount"]');
        if (amountInput && !amountInput.value) amountInput.value = String(amount);
      }
    }).catch(function () {
      setResult('No hubo respuesta de Bemovil.');
    });
  }

  productEl.addEventListener('change', loadProduct);
  document.getElementById('bemovilReload').addEventListener('click', function () {
    loaded = false;
    loadStatus();
  });
  document.getElementById('bemovilQuery').addEventListener('click', function () {
    send(root.getAttribute('data-query-url'), false);
  });
  document.getElementById('bemovilSell').addEventListener('click', function () {
    send(root.getAttribute('data-sell-url'), true);
  });
  searchEl.addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      loaded = true;
      loadProducts();
    }
  });

  function visible() {
    return document.body.getAttribute('data-store-section') === 'servicios';
  }

  document.querySelectorAll('.store-section-tab[data-store-section="servicios"]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      window.setTimeout(loadStatus, 0);
    });
  });

  if (visible()) loadStatus();
})();
