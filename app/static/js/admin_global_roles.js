(function () {
  var products = [];
  var editingId = null;

  function csrfToken() {
    var meta = document.querySelector('meta[name="csrf_token"]');
    if (meta && meta.content) return meta.content;
    var match = document.cookie.match(/(?:^|;\s*)_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  function money(value) {
    var n = Number(value);
    if (!isFinite(n)) n = 0;
    if (Math.abs(n - Math.round(n)) < 0.001) return String(Math.round(n));
    return n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  function setStatus(id, text, kind) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = text || '';
    el.className = 'text-center mb-0' + (kind === 'bad' ? ' text-danger' : kind === 'ok' ? ' text-success' : '');
  }

  function show(id, on) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('d-none', !on);
  }

  function loadRoles() {
    return fetch('/admin/api/global-roles', {
      headers: { 'X-CSRFToken': csrfToken() }
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.status !== 'ok') throw new Error((data && data.message) || 'No se pudieron cargar los roles');
        renderRoles(data.roles || []);
      });
  }

  function renderRoles(roles) {
    var list = document.getElementById('globalRolesList');
    if (!list) return;
    list.replaceChildren();
    roles.forEach(function (role) {
      var row = document.createElement('div');
      row.className = 'global-roles-item';
      var name = document.createElement('strong');
      name.textContent = role.name;
      var productsBtn = document.createElement('button');
      productsBtn.type = 'button';
      productsBtn.className = 'btn-panel btn-blue';
      productsBtn.textContent = 'Productos globales';
      productsBtn.addEventListener('click', openProducts);
      var manageBtn = document.createElement('button');
      manageBtn.type = 'button';
      manageBtn.className = 'btn-panel btn-blue';
      manageBtn.textContent = 'Gestion globales';
      row.appendChild(name);
      row.appendChild(productsBtn);
      row.appendChild(manageBtn);
      list.appendChild(row);
    });
  }

  function openRoles() {
    setStatus('globalRolesStatus', '', '');
    show('globalRolesModal', true);
    loadRoles().catch(function (err) {
      setStatus('globalRolesStatus', err.message || 'No se pudieron cargar los roles', 'bad');
    });
  }

  function createRole(event) {
    event.preventDefault();
    var input = document.getElementById('globalRoleName');
    var name = input ? input.value.trim() : '';
    setStatus('globalRolesStatus', '', '');
    fetch('/admin/api/global-roles', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': csrfToken()
      },
      body: JSON.stringify({ name: name })
    })
      .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok || !result.data || result.data.status !== 'ok') {
          throw new Error((result.data && result.data.message) || 'No se pudo crear el rol');
        }
        if (input) input.value = '';
        setStatus('globalRolesStatus', 'Rol creado', 'ok');
        return loadRoles();
      })
      .catch(function (err) {
        setStatus('globalRolesStatus', err.message || 'No se pudo crear el rol', 'bad');
      });
  }

  function openProducts() {
    setStatus('globalProductsStatus', 'Cargando...', '');
    show('globalProductsModal', true);
    var search = document.getElementById('globalProductsSearch');
    if (search) search.value = '';
    fetch('/admin/api/global-role-products', {
      headers: { 'X-CSRFToken': csrfToken() }
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.status !== 'ok') throw new Error((data && data.message) || 'No se pudieron cargar los productos');
        products = data.products || [];
        setStatus('globalProductsStatus', '', '');
        renderProducts();
      })
      .catch(function (err) {
        setStatus('globalProductsStatus', err.message || 'No se pudieron cargar los productos', 'bad');
      });
  }

  function renderProducts() {
    var body = document.getElementById('globalProductsBody');
    var search = document.getElementById('globalProductsSearch');
    if (!body) return;
    var query = search ? search.value.trim().toLowerCase() : '';
    body.replaceChildren();
    products.forEach(function (product) {
      if (query && String(product.name || '').toLowerCase().indexOf(query) === -1) return;
      var row = document.createElement('tr');
      var nameCell = document.createElement('td');
      nameCell.className = 'edit-role-product-cell';
      nameCell.textContent = product.name;
      var seeCell = document.createElement('td');
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = product.visible !== false;
      box.addEventListener('change', function () {
        var want = this.checked;
        saveProduct(product.id, { visible: want }).then(function (ok) {
          if (!ok) box.checked = !want;
          else product.visible = want;
        });
      });
      seeCell.appendChild(box);
      var priceCell = document.createElement('td');
      priceCell.className = 'td-final-price global-product-price';
      var priceText = document.createElement('span');
      priceText.textContent = money(product.price_cop) + ' / ' + money(product.price_usd) + ' USD';
      var pencil = document.createElement('button');
      pencil.type = 'button';
      pencil.className = 'user-proveedor-edit-btn';
      pencil.setAttribute('aria-label', 'Editar precio de ' + product.name);
      pencil.innerHTML = '<i class="fas fa-edit" aria-hidden="true"></i>';
      pencil.addEventListener('click', function () { openPrice(product); });
      priceCell.appendChild(priceText);
      priceCell.appendChild(pencil);
      row.appendChild(nameCell);
      row.appendChild(seeCell);
      row.appendChild(priceCell);
      body.appendChild(row);
    });
  }

  function saveProduct(productId, payload) {
    return fetch('/admin/api/global-role-products/' + productId, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': csrfToken()
      },
      body: JSON.stringify(payload)
    })
      .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok || !result.data || result.data.status !== 'ok') {
          throw new Error((result.data && result.data.message) || 'No se pudo guardar');
        }
        return true;
      })
      .catch(function (err) {
        setStatus('globalProductsStatus', err.message || 'No se pudo guardar', 'bad');
        return false;
      });
  }

  function openPrice(product) {
    editingId = product.id;
    var title = document.getElementById('globalPriceProduct');
    if (title) title.textContent = product.name;
    var cop = document.getElementById('globalPriceCop');
    var usd = document.getElementById('globalPriceUsd');
    if (cop) cop.value = money(product.price_cop);
    if (usd) usd.value = money(product.price_usd);
    setStatus('globalPriceStatus', '', '');
    show('globalPriceModal', true);
  }

  function savePrice(event) {
    event.preventDefault();
    if (editingId == null) return;
    var cop = document.getElementById('globalPriceCop');
    var usd = document.getElementById('globalPriceUsd');
    saveProduct(editingId, {
      price_cop: cop ? cop.value : '',
      price_usd: usd ? usd.value : ''
    }).then(function (ok) {
      if (!ok) return;
      products.forEach(function (product) {
        if (product.id !== editingId) return;
        product.price_cop = Number(cop.value);
        product.price_usd = Number(usd.value);
      });
      renderProducts();
      show('globalPriceModal', false);
      editingId = null;
    });
  }

  function bind() {
    var openBtn = document.getElementById('openGlobalRolesBtn');
    var createForm = document.getElementById('globalRoleCreateForm');
    var rolesClose = document.getElementById('globalRolesClose');
    var rolesModal = document.getElementById('globalRolesModal');
    var productsClose = document.getElementById('globalProductsClose');
    var productsModal = document.getElementById('globalProductsModal');
    var search = document.getElementById('globalProductsSearch');
    var priceForm = document.getElementById('globalPriceForm');
    var priceCancel = document.getElementById('globalPriceCancel');
    var priceModal = document.getElementById('globalPriceModal');
    if (openBtn) openBtn.addEventListener('click', openRoles);
    if (createForm) createForm.addEventListener('submit', createRole);
    if (rolesClose) rolesClose.addEventListener('click', function () { show('globalRolesModal', false); });
    if (rolesModal) {
      rolesModal.addEventListener('click', function (event) {
        if (event.target === rolesModal) show('globalRolesModal', false);
      });
    }
    if (productsClose) productsClose.addEventListener('click', function () { show('globalProductsModal', false); });
    if (productsModal) {
      productsModal.addEventListener('click', function (event) {
        if (event.target === productsModal) show('globalProductsModal', false);
      });
    }
    if (search) search.addEventListener('input', renderProducts);
    if (priceForm) priceForm.addEventListener('submit', savePrice);
    if (priceCancel) priceCancel.addEventListener('click', function () { show('globalPriceModal', false); });
    if (priceModal) {
      priceModal.addEventListener('click', function (event) {
        if (event.target === priceModal) show('globalPriceModal', false);
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
