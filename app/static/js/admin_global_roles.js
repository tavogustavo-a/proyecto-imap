(function () {
  var products = [];
  var editingId = null;
  var userProducts = [];
  var userProductsId = null;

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
    roles.forEach(function (role, index) {
      var row = document.createElement('div');
      row.className = 'global-roles-item' + (index % 2 === 1 ? ' global-roles-item--alt' : '');
      var name = document.createElement('strong');
      name.textContent = role.name;
      var productsBtn = document.createElement('button');
      productsBtn.type = 'button';
      productsBtn.className = 'btn-panel btn-blue global-role-mini-btn';
      productsBtn.title = 'Productos globales';
      productsBtn.setAttribute('aria-label', 'Productos globales');
      productsBtn.innerHTML = 'Productos <i class="fas fa-globe" aria-hidden="true"></i>';
      productsBtn.addEventListener('click', openProducts);
      var manageBtn = document.createElement('button');
      manageBtn.type = 'button';
      manageBtn.className = 'btn-panel btn-blue global-role-mini-btn';
      manageBtn.title = 'Gestion globales';
      manageBtn.setAttribute('aria-label', 'Gestion globales');
      manageBtn.innerHTML = 'Gestion <i class="fas fa-globe" aria-hidden="true"></i>';
      manageBtn.addEventListener('click', function () { openManage(role); });
      var usersBtn = document.createElement('button');
      usersBtn.type = 'button';
      usersBtn.className = 'btn-panel btn-blue global-role-mini-btn global-role-users-btn';
      usersBtn.title = 'Usuarios del rol';
      usersBtn.setAttribute('aria-label', 'Usuarios del rol ' + role.name);
      usersBtn.innerHTML = '<i class="fas fa-users" aria-hidden="true"></i>';
      usersBtn.addEventListener('click', function () { openRoleUsers(role); });
      row.appendChild(name);
      row.appendChild(productsBtn);
      row.appendChild(manageBtn);
      row.appendChild(usersBtn);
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

  function renderUserProducts() {
    var body = document.getElementById('userProductsBody');
    var search = document.getElementById('userProductsSearch');
    if (!body) return;
    var query = search ? search.value.trim().toLowerCase() : '';
    body.replaceChildren();
    userProducts.forEach(function (product) {
      if (query && String(product.name || '').toLowerCase().indexOf(query) === -1) return;
      var row = document.createElement('tr');
      var nameCell = document.createElement('td');
      nameCell.className = 'edit-role-product-cell';
      nameCell.textContent = product.name;
      var seeCell = document.createElement('td');
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.id = 'user-product-visible-' + product.id;
      box.name = 'user_product_visible_' + product.id;
      box.checked = product.visible !== false;
      box.addEventListener('change', function () {
        var want = this.checked;
        product.visible = want;
        saveUserProducts().then(function (ok) {
          if (!ok) {
            product.visible = !want;
            box.checked = !want;
          }
        });
      });
      seeCell.appendChild(box);
      row.appendChild(nameCell);
      row.appendChild(seeCell);
      body.appendChild(row);
    });
  }

  function saveUserProducts() {
    if (!userProductsId) return Promise.resolve(false);
    var ids = userProducts.filter(function (p) { return p.visible !== false; }).map(function (p) { return p.id; });
    return fetch('/admin/users/' + userProductsId + '/associated_products_ajax', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': csrfToken()
      },
      body: JSON.stringify({ productos_permitidos: ids })
    })
      .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok || !result.data || result.data.status !== 'ok') {
          throw new Error((result.data && result.data.message) || 'No se pudo guardar');
        }
        setStatus('userProductsStatus', '', '');
        return true;
      })
      .catch(function (err) {
        setStatus('userProductsStatus', err.message || 'No se pudo guardar', 'bad');
        return false;
      });
  }

  function openUserProducts(userId, username) {
    userProductsId = userId;
    var title = document.getElementById('userProductsTitle');
    if (title) title.textContent = 'Productos asociados - ' + (username || '');
    var search = document.getElementById('userProductsSearch');
    if (search) search.value = '';
    setStatus('userProductsStatus', 'Cargando...', '');
    show('userProductsModal', true);
    fetch('/admin/users/' + userId + '/associated_products_ajax', {
      headers: { 'X-CSRFToken': csrfToken() }
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.status !== 'ok') throw new Error((data && data.message) || 'No se pudieron cargar los productos');
        userProducts = data.products || [];
        setStatus('userProductsStatus', '', '');
        renderUserProducts();
      })
      .catch(function (err) {
        setStatus('userProductsStatus', err.message || 'No se pudieron cargar los productos', 'bad');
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
      box.id = 'global-product-visible-' + product.id;
      box.name = 'global_product_visible_' + product.id;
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
      var priceLines = document.createElement('span');
      priceLines.className = 'global-product-price-lines';
      var copLine = document.createElement('span');
      copLine.textContent = money(product.price_cop) + ' COP';
      var usdLine = document.createElement('span');
      usdLine.textContent = money(product.price_usd) + ' USD';
      priceLines.appendChild(copLine);
      priceLines.appendChild(usdLine);
      var pencil = document.createElement('button');
      pencil.type = 'button';
      pencil.className = 'user-proveedor-edit-btn';
      pencil.setAttribute('aria-label', 'Editar precio de ' + product.name);
      pencil.innerHTML = '<i class="fas fa-edit" aria-hidden="true"></i>';
      pencil.addEventListener('click', function () { openPrice(product); });
      priceCell.appendChild(priceLines);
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
    var title = document.getElementById('globalPriceTitle');
    if (title) title.textContent = 'Editar ' + (product.name || '');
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

  var manageRoleId = null;
  var roleDraft = null;
  var pickMode = '';

  function roleJson(url, options) {
    options = options || {};
    options.headers = Object.assign({
      'X-CSRFToken': csrfToken(),
      'Content-Type': 'application/json'
    }, options.headers || {});
    return fetch(url, options).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok || !data || data.status !== 'ok') {
          throw new Error((data && data.message) || 'No se pudo guardar');
        }
        return data;
      });
    });
  }

  function blankDraft() {
    return {
      tipo_precio: null,
      soporte_licencias: false,
      recarga_automatica: false,
      proveedor: false,
      reserva_otro_dia: false,
      can_create_subusers: false,
      productos_permitidos: null,
      tools: null
    };
  }

  function readManageForm() {
    var draft = roleDraft || blankDraft();
    var usd = document.getElementById('roleCfgUsd');
    var cop = document.getElementById('roleCfgCop');
    draft.tipo_precio = usd && usd.checked ? 'USD' : (cop && cop.checked ? 'COP' : null);
    draft.soporte_licencias = !!document.getElementById('roleCfgSoporte').checked;
    draft.recarga_automatica = !!document.getElementById('roleCfgRecarga').checked;
    draft.proveedor = !!document.getElementById('roleCfgProveedor').checked;
    draft.reserva_otro_dia = !!document.getElementById('roleCfgReserva').checked;
    draft.can_create_subusers = !!document.getElementById('roleCfgSubusers').checked;
    roleDraft = draft;
    return draft;
  }

  function paintManage(settings) {
    roleDraft = settings || blankDraft();
    var usd = document.getElementById('roleCfgUsd');
    var cop = document.getElementById('roleCfgCop');
    if (usd) usd.checked = roleDraft.tipo_precio === 'USD';
    if (cop) cop.checked = roleDraft.tipo_precio === 'COP';
    document.getElementById('roleCfgSoporte').checked = !!roleDraft.soporte_licencias;
    document.getElementById('roleCfgRecarga').checked = !!roleDraft.recarga_automatica;
    document.getElementById('roleCfgProveedor').checked = !!roleDraft.proveedor;
    document.getElementById('roleCfgReserva').checked = !!roleDraft.reserva_otro_dia;
    document.getElementById('roleCfgSubusers').checked = !!roleDraft.can_create_subusers;
    var copLabel = document.querySelector('label[for="roleCfgCop"], #roleCfgCop');
    var copText = (window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP';
    var copBox = document.getElementById('roleCfgCop');
    if (copBox && copBox.parentElement) {
      copBox.parentElement.lastChild.textContent = ' ' + copText;
    }
  }

  function openManage(role) {
    manageRoleId = role.id;
    var title = document.getElementById('globalRoleManageTitle');
    if (title) title.textContent = 'Gestion ' + role.name;
    setStatus('globalRoleManageStatus', '', '');
    show('globalRoleManageModal', true);
    roleJson('/admin/api/global-roles/' + role.id + '/settings')
      .then(function (data) { paintManage(data.settings); })
      .catch(function (err) {
        paintManage(blankDraft());
        setStatus('globalRoleManageStatus', err.message || 'No se pudo cargar', 'bad');
      });
  }

  function saveManage() {
    if (!manageRoleId) return;
    var draft = readManageForm();
    var status = document.getElementById('globalRoleManageStatus');
    if (status) status.textContent = 'Guardando...';
    roleJson('/admin/api/global-roles/' + manageRoleId + '/settings', {
      method: 'POST',
      body: JSON.stringify(draft)
    }).then(function () {
      setStatus('globalRoleManageStatus', 'Guardado', 'ok');
      if (window.refreshPermUsers) window.refreshPermUsers();
      return loadRoles();
    }).catch(function (err) {
      setStatus('globalRoleManageStatus', err.message || 'No se pudo guardar', 'bad');
    });
  }

  function paintUserRows(users) {
    var body = document.getElementById('globalRoleUsersBody');
    if (!body) return;
    body.replaceChildren();
    users.forEach(function (user, index) {
      var row = document.createElement('tr');
      row.className = 'videos-prod-item' + (index % 2 === 1 ? ' videos-prod-item--alt' : '');
      var nameCell = document.createElement('td');
      nameCell.textContent = user.username;
      var checkCell = document.createElement('td');
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'role-member-check';
      box.value = String(user.id);
      box.checked = !!user.checked;
      checkCell.appendChild(box);
      row.appendChild(nameCell);
      row.appendChild(checkCell);
      body.appendChild(row);
    });
    if (!users.length) {
      var empty = document.createElement('tr');
      var cell = document.createElement('td');
      cell.colSpan = 2;
      cell.textContent = 'No hay usuarios.';
      empty.appendChild(cell);
      body.appendChild(empty);
    }
  }

  function openRoleUsers(role) {
    manageRoleId = role.id;
    var title = document.getElementById('globalRoleUsersTitle');
    if (title) title.textContent = 'Usuarios-' + role.name;
    setStatus('globalRoleUsersStatus', '', '');
    show('globalRoleUsersModal', true);
    roleJson('/admin/api/global-roles/' + role.id + '/members')
      .then(function (data) { paintUserRows(data.users || []); })
      .catch(function (err) {
        setStatus('globalRoleUsersStatus', err.message || 'No se pudieron cargar', 'bad');
      });
  }

  function saveRoleUsers() {
    if (!manageRoleId) return;
    var ids = [];
    document.querySelectorAll('#globalRoleUsersBody .role-member-check').forEach(function (box) {
      if (box.checked) ids.push(Number(box.value));
    });
    setStatus('globalRoleUsersStatus', 'Guardando...', '');
    roleJson('/admin/api/global-roles/' + manageRoleId + '/members', {
      method: 'POST',
      body: JSON.stringify({ user_ids: ids })
    }).then(function () {
      show('globalRoleUsersModal', false);
      if (window.refreshPermUsers) window.refreshPermUsers();
    }).catch(function (err) {
      setStatus('globalRoleUsersStatus', err.message || 'No se pudo guardar', 'bad');
    });
  }

  function paintPickRows(rows) {
    var body = document.getElementById('globalRolePickBody');
    if (!body) return;
    body.replaceChildren();
    rows.forEach(function (item) {
      if (item.section) {
        var head = document.createElement('tr');
        head.className = 'videos-prod-section';
        var headCell = document.createElement('td');
        headCell.colSpan = 2;
        headCell.textContent = item.section;
        head.appendChild(headCell);
        body.appendChild(head);
        return;
      }
      var row = document.createElement('tr');
      row.className = 'videos-prod-item' + (item.alt ? ' videos-prod-item--alt' : '');
      var nameCell = document.createElement('td');
      nameCell.textContent = item.name;
      var checkCell = document.createElement('td');
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'role-pick-check';
      box.dataset.id = String(item.id);
      if (item.type) box.dataset.type = item.type;
      box.checked = !!item.checked;
      checkCell.appendChild(box);
      row.appendChild(nameCell);
      row.appendChild(checkCell);
      body.appendChild(row);
    });
  }

  function openRoleProducts() {
    readManageForm();
    pickMode = 'products';
    var pickBox = document.querySelector('#globalRolePickModal .role-pick-modal');
    if (pickBox) pickBox.classList.add('is-products');
    var title = document.getElementById('globalRolePickTitle');
    if (title) title.textContent = 'Productos asociados';
    show('globalRolePickModal', true);
    fetch('/admin/api/global-role-products', { headers: { 'X-CSRFToken': csrfToken() } })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        var chosen = roleDraft.productos_permitidos;
        var rows = (data.products || []).map(function (product, index) {
          var on = chosen == null ? true : chosen.indexOf(product.id) !== -1;
          return { id: product.id, name: product.name, checked: on, alt: index % 2 === 1 };
        });
        paintPickRows(rows);
      });
  }

  function openRoleTools() {
    readManageForm();
    pickMode = 'tools';
    var pickBoxTools = document.querySelector('#globalRolePickModal .role-pick-modal');
    if (pickBoxTools) pickBoxTools.classList.remove('is-products');
    var title = document.getElementById('globalRolePickTitle');
    if (title) title.textContent = 'Herramientas admin';
    show('globalRolePickModal', true);
    fetch('/admin/get_tools_resources_ajax', { headers: { 'X-CSRFToken': csrfToken() } })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        var selected = {};
        (roleDraft.tools || []).forEach(function (item) {
          selected[item.type + ':' + item.id] = true;
        });
        var noneYet = roleDraft.tools == null;
        var groups = [
          { type: 'tool', title: 'Información añadida' },
          { type: 'html', title: 'HTML añadidos' },
          { type: 'youtube', title: 'Videos de Producción' }
        ];
        var rows = [];
        var stripe = 0;
        groups.forEach(function (group) {
          var items = (data.resources || []).filter(function (resource) { return resource.type === group.type; });
          if (!items.length) return;
          rows.push({ section: group.title });
          items.forEach(function (resource) {
            rows.push({
              id: resource.id,
              type: resource.type,
              name: resource.title,
              checked: noneYet ? false : !!selected[resource.type + ':' + resource.id],
              alt: stripe % 2 === 1
            });
            stripe += 1;
          });
        });
        paintPickRows(rows);
      });
  }

  function savePick() {
    readManageForm();
    if (pickMode === 'products') {
      var ids = [];
      document.querySelectorAll('#globalRolePickBody .role-pick-check').forEach(function (box) {
        if (box.checked) ids.push(Number(box.dataset.id));
      });
      roleDraft.productos_permitidos = ids;
    }
    if (pickMode === 'tools') {
      var tools = [];
      document.querySelectorAll('#globalRolePickBody .role-pick-check').forEach(function (box) {
        if (!box.checked) return;
        tools.push({ id: Number(box.dataset.id), type: box.dataset.type });
      });
      roleDraft.tools = tools;
    }
    show('globalRolePickModal', false);
  }

  function setRoleChecks(selector, checked) {
    document.querySelectorAll(selector).forEach(function (box) { box.checked = checked; });
  }

  function bind() {
    var createForm = document.getElementById('globalRoleCreateForm');
    var rolesClose = document.getElementById('globalRolesClose');
    var rolesModal = document.getElementById('globalRolesModal');
    var productsClose = document.getElementById('globalProductsClose');
    var productsModal = document.getElementById('globalProductsModal');
    var search = document.getElementById('globalProductsSearch');
    var userSearch = document.getElementById('userProductsSearch');
    var userClose = document.getElementById('userProductsClose');
    var userModal = document.getElementById('userProductsModal');
    var priceForm = document.getElementById('globalPriceForm');
    var priceCancel = document.getElementById('globalPriceCancel');
    var priceClose = document.getElementById('globalPriceClose');
    var priceModal = document.getElementById('globalPriceModal');
    document.addEventListener('click', function (event) {
      var hit = event.target && event.target.closest ? event.target.closest('.open-global-roles-btn') : null;
      if (hit) openRoles();
      var productsHit = event.target && event.target.closest ? event.target.closest('.open-user-products-btn') : null;
      if (productsHit && productsHit.getAttribute('aria-disabled') !== 'true') {
        openUserProducts(productsHit.getAttribute('data-user-id'), productsHit.getAttribute('data-username') || '');
      }
    });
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
    if (userSearch) userSearch.addEventListener('input', renderUserProducts);
    if (userClose) userClose.addEventListener('click', function () { show('userProductsModal', false); });
    if (userModal) {
      userModal.addEventListener('click', function (event) {
        if (event.target === userModal) show('userProductsModal', false);
      });
    }
    if (priceForm) priceForm.addEventListener('submit', savePrice);
    var manageClose = document.getElementById('globalRoleManageClose');
    var manageCancel = document.getElementById('globalRoleManageCancel');
    var manageSave = document.getElementById('globalRoleManageSave');
    var usersClose = document.getElementById('globalRoleUsersClose');
    var usersMark = document.getElementById('globalRoleUsersMarkAll');
    var usersUnmark = document.getElementById('globalRoleUsersUnmarkAll');
    var usersSave = document.getElementById('globalRoleUsersSave');
    var pickClose = document.getElementById('globalRolePickClose');
    var pickMark = document.getElementById('globalRolePickMarkAll');
    var pickUnmark = document.getElementById('globalRolePickUnmarkAll');
    var pickSave = document.getElementById('globalRolePickSave');
    var productsRoleBtn = document.getElementById('roleCfgProductsBtn');
    var toolsRoleBtn = document.getElementById('roleCfgToolsBtn');
    if (manageClose) manageClose.addEventListener('click', function () { show('globalRoleManageModal', false); });
    if (manageCancel) manageCancel.addEventListener('click', function () { show('globalRoleManageModal', false); });
    if (manageSave) manageSave.addEventListener('click', saveManage);
    if (usersClose) usersClose.addEventListener('click', function () { show('globalRoleUsersModal', false); });
    if (usersMark) usersMark.addEventListener('click', function () { setRoleChecks('.role-member-check', true); });
    if (usersUnmark) usersUnmark.addEventListener('click', function () { setRoleChecks('.role-member-check', false); });
    if (usersSave) usersSave.addEventListener('click', saveRoleUsers);
    if (pickClose) pickClose.addEventListener('click', function () { show('globalRolePickModal', false); });
    if (pickMark) pickMark.addEventListener('click', function () { setRoleChecks('.role-pick-check', true); });
    if (pickUnmark) pickUnmark.addEventListener('click', function () { setRoleChecks('.role-pick-check', false); });
    if (pickSave) pickSave.addEventListener('click', savePick);
    if (productsRoleBtn) productsRoleBtn.addEventListener('click', openRoleProducts);
    if (toolsRoleBtn) toolsRoleBtn.addEventListener('click', openRoleTools);
    ['roleCfgUsd', 'roleCfgCop'].forEach(function (id) {
      var box = document.getElementById(id);
      if (!box) return;
      box.addEventListener('change', function () {
        if (!box.checked) return;
        var other = document.getElementById(id === 'roleCfgUsd' ? 'roleCfgCop' : 'roleCfgUsd');
        if (other) other.checked = false;
      });
    });
    if (priceCancel) priceCancel.addEventListener('click', function () { show('globalPriceModal', false); });
    if (priceClose) priceClose.addEventListener('click', function () { show('globalPriceModal', false); });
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
