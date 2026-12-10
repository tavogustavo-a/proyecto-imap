// app/static/js/manage_permissions.js

document.addEventListener("DOMContentLoaded", function() {
  const permissionsTableBody = document.getElementById("permissionsTableBody");

  function splitTitleLines(title, lines) {
    var words = String(title || '').trim().split(/\s+/).filter(Boolean);
    if (words.length <= 1) return words;
    var total = words.join(' ').length;
    var target = Math.max(1, Math.ceil(total / lines));
    var rows = [];
    var current = [];
    var size = 0;
    words.forEach(function (word, index) {
      var next = size + (current.length ? 1 : 0) + word.length;
      var remaining = words.length - index;
      if (current.length && rows.length < lines - 1 && next > target && remaining >= 1) {
        rows.push(current.join(' '));
        current = [word];
        size = word.length;
      } else {
        current.push(word);
        size = next;
      }
    });
    if (current.length) rows.push(current.join(' '));
    return rows.slice(0, lines);
  }

  function syncPermSearches() {
    document.querySelectorAll('.perm-page .permissions-table').forEach(function (table) {
      var box = table.closest('.permissions-table-container');
      var search = box && box.previousElementSibling;
      if (!search || !search.classList.contains('search-stats-container')) return;
      var width = Math.ceil(table.getBoundingClientRect().width);
      if (width < 1) return;
      var parent = search.parentElement;
      var limit = parent ? parent.clientWidth : width;
      if (limit > 0 && width > limit) width = limit;
      search.style.width = width + 'px';
      search.style.maxWidth = '100%';
      search.style.marginLeft = 'auto';
      search.style.marginRight = 'auto';
      search.style.flex = '0 0 auto';
    });
  }
  window.addEventListener('resize', syncPermSearches);
  const searchUsersInput = document.getElementById("searchUsersInput");
  const savePermissionsBtn = document.getElementById("savePermissionsBtn");
  const saveStatus = document.getElementById("saveStatus");
  const totalUsersSpan = document.getElementById("totalUsers");
  
  let allUsers = [];
  let filteredUsers = [];
  let permUsersPage = 1;
  const showPermUsersCount = document.getElementById('showPermUsersCount');
  const permUsersPagination = document.getElementById('permUsersPagination');

  function permPageSlice(list, page, perPage) {
    var rows = list || [];
    if (!perPage || perPage === 'all') {
      return { rows: rows, pagination: null, page: 1 };
    }
    var size = parseInt(perPage, 10);
    if (!size || size < 1) size = 20;
    var pages = Math.max(1, Math.ceil(rows.length / size) || 1);
    var current = parseInt(page, 10) || 1;
    if (current < 1) current = 1;
    if (current > pages) current = pages;
    var start = (current - 1) * size;
    return {
      rows: rows.slice(start, start + size),
      page: current,
      pagination: rows.length
        ? {
            page: current,
            pages: pages,
            has_prev: current > 1,
            has_next: current < pages,
            prev_num: current - 1,
            next_num: current + 1
          }
        : null
    };
  }

  function paintPermPagination(container, pagination, go) {
    if (!container) return;
    while (container.firstChild) container.removeChild(container.firstChild);
    if (!pagination) return;
    var prevButton = document.createElement('button');
    prevButton.type = 'button';
    prevButton.className = 'btn-panel btn-blue';
    prevButton.textContent = '< Anterior';
    prevButton.disabled = !pagination.has_prev;
    prevButton.addEventListener('click', function () {
      if (pagination.has_prev) go(pagination.prev_num);
    });
    container.appendChild(prevButton);
    var pageInfo = document.createElement('span');
    pageInfo.className = 'mx-2';
    pageInfo.textContent = 'Página ' + pagination.page + ' de ' + pagination.pages;
    container.appendChild(pageInfo);
    var nextButton = document.createElement('button');
    nextButton.type = 'button';
    nextButton.className = 'btn-panel btn-blue';
    nextButton.textContent = 'Siguiente >';
    nextButton.disabled = !pagination.has_next;
    nextButton.addEventListener('click', function () {
      if (pagination.has_next) go(pagination.next_num);
    });
    container.appendChild(nextButton);
  }

  function openUniqueEmailsInfo() {
    const modal = document.getElementById('uniqueAllowedEmailsInfoModal');
    if (!modal) return;
    modal.hidden = false;
    modal.classList.remove('popup-hide');
    modal.classList.add('popup-show');
  }

  function closeUniqueEmailsInfo() {
    const modal = document.getElementById('uniqueAllowedEmailsInfoModal');
    if (!modal) return;
    modal.classList.remove('popup-show');
    modal.classList.add('popup-hide');
    modal.hidden = true;
  }

  document.addEventListener('click', function (event) {
    const modal = document.getElementById('uniqueAllowedEmailsInfoModal');
    if (event.target.closest('.unique-emails-info-btn')) {
      event.preventDefault();
      event.stopPropagation();
      openUniqueEmailsInfo();
      return;
    }
    if (event.target.closest('#closeUniqueAllowedEmailsInfoBtn, #okUniqueAllowedEmailsInfoBtn')) {
      event.preventDefault();
      closeUniqueEmailsInfo();
      return;
    }
    if (modal && modal.classList.contains('popup-show') && !modal.contains(event.target)) {
      closeUniqueEmailsInfo();
    }
  });

  if (showPermUsersCount) {
    showPermUsersCount.addEventListener('change', function () {
      permUsersPage = 1;
      renderTable();
    });
  }
  
  // Definición de permisos con sus nombres descriptivos
  const permissions = [
    { key: 'can_search_any', label: 'Consultar Sin Restricciones', group: 'emails' },
    { key: 'can_bulk_delete_emails', label: 'Borrar Masivamente', group: 'emails' },
    { key: 'can_manage_2fa_emails', label: 'Gestionar 2FA', group: 'emails' },
    { key: 'can_create_subusers', label: 'Crear Sub-usuarios', group: 'emails' },
    { key: 'unique_allowed_emails', label: 'Correos únicos', group: 'emails' }
  ];

  function supportChatValue(user, pending) {
    const src = Object.assign({}, user || {}, pending || {});
    const on = function (key) {
      const value = src[key];
      return value === true || value === 1 || value === 'true';
    };
    if (on('is_support')) return 'soporte';
    if (on('can_manage_subusers')) return 'chat-sub';
    if (on('can_chat')) return 'chat';
    return '';
  }

  function supportChatFlags(value) {
    if (value === 'soporte') {
      return { is_support: true, can_chat: false, can_manage_subusers: false };
    }
    if (value === 'chat') {
      return { is_support: false, can_chat: true, can_manage_subusers: false };
    }
    if (value === 'chat-sub') {
      return { is_support: false, can_chat: true, can_manage_subusers: true };
    }
    return { is_support: false, can_chat: false, can_manage_subusers: false };
  }
  
  // Función para obtener el token CSRF (meta + cookie _csrf de SeaSurf)
  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf_token"]');
    if (meta && meta.content) return meta.content;
    const match = document.cookie.match(/(?:^|;\s*)_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  function permFetchJson(url, options) {
    options = options || {};
    const headers = Object.assign({ 'X-CSRFToken': getCsrfToken() }, options.headers || {});
    const init = Object.assign({}, options, { headers });
    if (window.StoreFetchJson && window.StoreFetchJson.fetch) {
      return window.StoreFetchJson.fetch(url, init);
    }
    return fetch(url, {
      method: init.method || 'GET',
      credentials: init.credentials != null ? init.credentials : 'same-origin',
      headers: headers,
      body: init.body,
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          const err = new Error((data && (data.message || data.error)) || 'Error HTTP ' + res.status);
          err.status = res.status;
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }
  
  let usersLoadPromise = null;

  function fetchAllUsers(force) {
    if (force) usersLoadPromise = null;
    if (!usersLoadPromise) {
      usersLoadPromise = fetch('/admin/search_users_ajax?query=', {
        method: 'GET',
        headers: {
          'X-CSRFToken': getCsrfToken()
        }
      })
        .then(res => res.json())
        .then(data => {
          if (!data || data.status !== 'ok') {
            usersLoadPromise = null;
            const err = new Error((data && data.message) || 'No se pudieron cargar los usuarios');
            err.data = data;
            throw err;
          }
          return data.users || [];
        })
        .catch(err => {
          usersLoadPromise = null;
          throw err;
        });
    }
    return usersLoadPromise;
  }

  // Cargar usuarios al iniciar
  function loadUsers() {
    if (!permissionsTableBody) return;
    fetchAllUsers(true)
    .then(users => {
      allUsers = users;
      filteredUsers = allUsers;
      renderTable();
      updateStats();
    })
    .catch(err => {
      console.error("Error al cargar usuarios:", err);
      const errorP = document.createElement('p');
      errorP.className = 'text-danger';
      errorP.textContent = `Error al cargar usuarios: ${err.message}`;
      while(permissionsTableBody.firstChild) {
        permissionsTableBody.removeChild(permissionsTableBody.firstChild);
      }
      permissionsTableBody.appendChild(errorP);
    });
  }
  
  function emptyPermRow(colspan, text, className) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = colspan;
    cell.className = className;
    cell.textContent = text;
    row.appendChild(cell);
    return row;
  }

  function buildPermissionRow(user) {
      const row = document.createElement('tr');
      row.dataset.userId = user.id;
      
      // Celda de nombre de usuario
      const usernameCell = document.createElement('td');
      usernameCell.textContent = user.username;
      row.appendChild(usernameCell);
      
      const configCell = document.createElement('td');
      configCell.className = 'text-center';
      const configStack = document.createElement('div');
      configStack.className = 'perm-config-stack';
      const pendingForUser = pendingChanges.get(user.id);
      permissions.forEach(function (perm) {
        const line = document.createElement('div');
        line.className = 'perm-config-row';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'permission-checkbox';
        checkbox.dataset.userId = user.id;
        checkbox.dataset.permission = perm.key;
        checkbox.id = `perm-${user.id}-${perm.key}`;
        checkbox.name = `perm_${user.id}_${perm.key}`;
        const permValue = pendingForUser && Object.prototype.hasOwnProperty.call(pendingForUser, perm.key)
          ? pendingForUser[perm.key]
          : user[perm.key];
        checkbox.checked = permValue === true || permValue === 1 || permValue === 'true';
        checkbox.addEventListener('change', function () {
          handlePermissionChange(user.id, perm.key, this.checked, checkbox);
        });
        const label = document.createElement('label');
        label.setAttribute('for', checkbox.id);
        label.className = 'perm-config-label';
        label.textContent = perm.label;
        line.appendChild(checkbox);
        line.appendChild(label);
        configStack.appendChild(line);
      });
      configCell.appendChild(configStack);
      row.appendChild(configCell);

      const supportCell = document.createElement('td');
      supportCell.className = 'text-center';
      const supportSelect = document.createElement('select');
      supportSelect.className = 'perm-support-chat-select';
      supportSelect.id = 'perm-' + user.id + '-support-chat';
      supportSelect.name = 'perm_' + user.id + '_support_chat';
      supportSelect.setAttribute('data-user-id', user.id);
      [
        ['', '------------'],
        ['soporte', 'chat soporte'],
        ['chat', 'chat usuario'],
        ['chat-sub', 'chat con sub-usuarios']
      ].forEach(function (pair) {
        const opt = document.createElement('option');
        opt.value = pair[0];
        opt.textContent = pair[1];
        supportSelect.appendChild(opt);
      });
      supportSelect.value = supportChatValue(user, pendingChanges.get(user.id));
      supportSelect.addEventListener('change', function () {
        const flags = supportChatFlags(this.value);
        Object.keys(flags).forEach(function (key) {
          markAsChanged(user.id, key, flags[key]);
        });
      });
      supportCell.appendChild(supportSelect);
      row.appendChild(supportCell);

      row.appendChild(buildVideosProdCell(user, { type: 'all', title: 'Herramientas admin' }));
      return row;
  }

  function renderTable() {
    if (!permissionsTableBody) return;
    const list = filteredUsers || [];
    const per = showPermUsersCount ? showPermUsersCount.value : 'all';
    const sliced = permPageSlice(list, permUsersPage, per);
    permUsersPage = sliced.page;
    if (!list.length) {
      permissionsTableBody.replaceChildren(
        emptyPermRow(4, 'No se encontraron usuarios.', 'text-center text-secondary')
      );
      paintPermPagination(permUsersPagination, null);
      syncPermSearches();
      return;
    }
    const fragment = document.createDocumentFragment();
    sliced.rows.forEach(function (user) {
      fragment.appendChild(buildPermissionRow(user));
    });
    permissionsTableBody.replaceChildren(fragment);
    paintPermPagination(permUsersPagination, sliced.pagination, function (page) {
      permUsersPage = page;
      renderTable();
    });
    syncPermSearches();
  }
  
  // Marcar cambios pendientes
  const pendingChanges = new Map();
  
  // Manejar cambios de permisos con validaciones
  function handlePermissionChange(userId, permission, value, checkboxElement) {
    // ✅ REGLA: Si se marca is_support, desmarcar can_chat y can_manage_subusers
    if (permission === 'is_support' && value === true) {
      // Desmarcar can_chat
      const chatCheckbox = document.getElementById(`perm-${userId}-can_chat`);
      if (chatCheckbox && chatCheckbox.checked) {
        chatCheckbox.checked = false;
        markAsChanged(userId, 'can_chat', false);
      }
      
      // Desmarcar can_manage_subusers
      const subusersCheckbox = document.getElementById(`perm-${userId}-can_manage_subusers`);
      if (subusersCheckbox && subusersCheckbox.checked) {
        subusersCheckbox.checked = false;
        markAsChanged(userId, 'can_manage_subusers', false);
      }
    }
    
    // ✅ REGLA: Si se marca can_chat o can_manage_subusers y el usuario tiene is_support, desmarcar is_support
    if ((permission === 'can_chat' || permission === 'can_manage_subusers') && value === true) {
      const supportCheckbox = document.getElementById(`perm-${userId}-is_support`);
      if (supportCheckbox && supportCheckbox.checked) {
        supportCheckbox.checked = false;
        markAsChanged(userId, 'is_support', false);
      }
    }
    
    // Marcar el cambio del permiso actual
    markAsChanged(userId, permission, value);
  }
  
  function markAsChanged(userId, permission, value) {
    if (!pendingChanges.has(userId)) {
      pendingChanges.set(userId, {});
    }
    pendingChanges.get(userId)[permission] = value;
    updateSaveButton();
  }

  function rememberUserPerm(userId, permissions) {
    [allUsers, allUsersForPrices].forEach(function (list) {
      (list || []).forEach(function (user) {
        if (String(user.id) !== String(userId)) return;
        Object.keys(permissions).forEach(function (key) {
          user[key] = permissions[key];
        });
      });
    });
  }

  function saveUserPermissionsNow(userId, permissions) {
    return fetch('/admin/update_permissions_bulk_ajax', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': getCsrfToken()
      },
      body: JSON.stringify({
        updates: [{ user_id: parseInt(userId, 10), permissions: permissions }]
      })
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.status !== 'ok') {
          throw new Error((data && data.message) || 'No se pudo guardar');
        }
        rememberUserPerm(userId, permissions);
        if (typeof showUserPricesStatus === 'function') {
          showUserPricesStatus('Guardado', 'text-success');
        }
        return true;
      })
      .catch(function (err) {
        if (typeof showUserPricesStatus === 'function') {
          showUserPricesStatus(err.message || 'No se pudo guardar', 'text-danger');
        }
        return false;
      });
  }

  function appendMergedPermCells(row, user) {
    const configCell = document.createElement('td');
    configCell.className = 'text-center';
    const configStack = document.createElement('div');
    configStack.className = 'perm-config-stack';
    permissions.forEach(function (perm) {
      const line = document.createElement('div');
      line.className = 'perm-config-row';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'permission-checkbox';
      checkbox.dataset.userId = user.id;
      checkbox.dataset.permission = perm.key;
      checkbox.id = 'perm-' + user.id + '-' + perm.key;
      checkbox.name = 'perm_' + user.id + '_' + perm.key;
      const raw = user[perm.key];
      checkbox.checked = raw === true || raw === 1 || raw === 'true';
      checkbox.addEventListener('change', function () {
        const value = this.checked;
        const box = this;
        const payload = {};
        payload[perm.key] = value;
        saveUserPermissionsNow(user.id, payload).then(function (ok) {
          if (!ok) {
            box.checked = !value;
            return;
          }
          user[perm.key] = value;
          if (window.syncEditUserFromPerms) {
            const mirrored = {};
            mirrored[perm.key] = value;
            window.syncEditUserFromPerms(user.id, mirrored);
          }
        });
      });
      const label = document.createElement('label');
      label.setAttribute('for', checkbox.id);
      label.className = 'perm-config-label';
      label.textContent = perm.label;
      line.appendChild(checkbox);
      line.appendChild(label);
      if (perm.key === 'can_create_subusers' && user.global_role_id) {
        checkbox.disabled = true;
        line.classList.add('role-locked');
      }
      if (perm.key === 'unique_allowed_emails') {
        const infoBtn = document.createElement('button');
        infoBtn.type = 'button';
        infoBtn.className = 'btn-panel btn-blue admin-global-api-info-btn unique-emails-info-btn';
        infoBtn.title = 'Qué hace correos únicos';
        infoBtn.setAttribute('aria-label', 'Información sobre correos únicos');
        infoBtn.setAttribute('aria-controls', 'uniqueAllowedEmailsInfoModal');
        infoBtn.setAttribute('aria-haspopup', 'dialog');
        infoBtn.innerHTML = '<i class="fas fa-info-circle" aria-hidden="true"></i>';
        line.appendChild(infoBtn);
      }
      configStack.appendChild(line);
    });
    configCell.appendChild(configStack);
    row.appendChild(configCell);
  }

  const supportChatChoices = [
    ['', '------------'],
    ['soporte', 'chat soporte'],
    ['chat', 'chat usuario'],
    ['chat-sub', 'chat con sub-usuarios']
  ];

  function supportChatRest(value) {
    const found = supportChatChoices.find(function (pair) { return pair[0] === value; });
    return found ? found[1] : '------------';
  }

  function closeSupportChatMenus(except) {
    document.querySelectorAll('.perm-support-chat-menu').forEach(function (menu) {
      if (menu !== except) menu.hidden = true;
    });
  }

  if (!window.__permSupportChatMenuBound) {
    window.__permSupportChatMenuBound = true;
    document.addEventListener('click', function () {
      closeSupportChatMenus(null);
    });
  }

  let globalRoleChoices = [{ id: '', name: 'Opcional' }];

  function loadGlobalRoleChoices() {
    return fetch('/admin/api/global-roles', { credentials: 'same-origin' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        const roles = (data && data.roles) || [];
        globalRoleChoices = [{ id: '', name: 'Opcional', ready: true }].concat(roles.map(function (role) {
          return {
            id: String(role.id),
            name: role.name,
            ready: !!(role.ready || (role.tipo_ready && role.roles_ready))
          };
        }));
        const editSelect = document.getElementById('editUserGlobalRole');
        if (editSelect) fillRoleSelect(editSelect, editSelect.value);
        const createSelect = document.getElementById('newUserGlobalRole');
        if (createSelect) fillRoleSelect(createSelect, createSelect.value);
        document.querySelectorAll('select.perm-user-role-select').forEach(function (select) {
          if (select === editSelect || select === createSelect) return;
          fillRoleSelect(select, select.dataset.roleValue || select.value);
        });
      })
      .catch(function () {});
  }

  function fillRoleSelect(select, selected) {
    const value = selected == null ? '' : String(selected);
    select.replaceChildren();
    globalRoleChoices.forEach(function (role) {
      if (role.id && !role.ready && role.id !== value) return;
      const option = document.createElement('option');
      option.value = role.id;
      option.textContent = role.name;
      select.appendChild(option);
    });
    select.value = globalRoleChoices.some(function (role) { return role.id === value; }) ? value : '';
  }

  loadGlobalRoleChoices();

  function appendRoleSupportRow(parent, user) {
    const line = document.createElement('div');
    line.className = 'perm-support-chat';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-panel btn-blue perm-support-chat-btn';
    button.id = 'perm-' + user.id + '-support-chat';
    button.setAttribute('data-user-id', user.id);
    button.setAttribute('aria-haspopup', 'listbox');
    const menu = document.createElement('div');
    menu.className = 'perm-support-chat-menu';
    menu.hidden = true;
    menu.setAttribute('role', 'listbox');
    let current = supportChatValue(user, null);
    let supportPrev = current;

    function paintButton() {
      button.textContent = supportChatRest(current);
    }

    supportChatChoices.forEach(function (pair) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'perm-support-chat-option';
      item.setAttribute('role', 'option');
      item.textContent = pair[1];
      item.addEventListener('click', function (event) {
        event.stopPropagation();
        const chosen = pair[0];
        menu.hidden = true;
        if (chosen === current) return;
        current = chosen;
        paintButton();
        saveUserPermissionsNow(user.id, supportChatFlags(chosen)).then(function (ok) {
          if (!ok) {
            current = supportPrev;
            paintButton();
          } else {
            supportPrev = chosen;
            if (window.syncEditUserFromPerms) {
              window.syncEditUserFromPerms(user.id, supportChatFlags(chosen));
            }
          }
        });
      });
      menu.appendChild(item);
    });

    function placeMenu() {
      const rect = button.getBoundingClientRect();
      menu.style.position = 'fixed';
      menu.style.left = Math.max(8, rect.left) + 'px';
      menu.style.minWidth = rect.width + 'px';
      menu.style.zIndex = '13000';
      const height = menu.offsetHeight || 150;
      const top = rect.top - height - 4;
      menu.style.top = Math.max(8, top) + 'px';
    }

    paintButton();
    button.addEventListener('click', function (event) {
      event.stopPropagation();
      const willOpen = menu.hidden;
      closeSupportChatMenus(null);
      if (!willOpen) {
        menu.hidden = true;
        return;
      }
      document.body.appendChild(menu);
      menu.hidden = false;
      placeMenu();
    });
    line.appendChild(button);
    line.appendChild(menu);
    parent.appendChild(line);
  }

  function appendRoleChoiceRow(parent, user) {
    const line = document.createElement('div');
    line.className = 'perm-user-role-row';
    const select = document.createElement('select');
    select.className = 'perm-user-role-select';
    select.id = 'perm-role-' + user.id;
    select.name = 'perm_role_' + user.id;
    select.setAttribute('aria-label', 'Rol de ' + (user.username || ''));
    select.dataset.roleValue = user.global_role_id ? String(user.global_role_id) : '';
    fillRoleSelect(select, select.dataset.roleValue);
    select.addEventListener('change', function () {
      const chosen = this.value;
      const previous = user.global_role_id ? String(user.global_role_id) : '';
      const box = this;
      saveUserPermissionsNow(user.id, { global_role_id: chosen || null }).then(function (ok) {
        if (!ok) {
          box.value = previous;
          return;
        }
        user.global_role_id = chosen ? Number(chosen) : null;
        box.dataset.roleValue = chosen || '';
        if (window.syncEditUserFromPerms) {
          window.syncEditUserFromPerms(user.id, { global_role_id: chosen || '' });
        }
        if (window.refreshUserList) window.refreshUserList();
        if (window.refreshPermUsers) window.refreshPermUsers();
      });
    });
    line.appendChild(select);
    parent.appendChild(line);
  }

  function appendRoleToolsRow(parent, user) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-panel btn-blue videos-prod-open-btn';
    button.textContent = 'Herramientas admin';
    button.title = 'Herramientas admin de ' + user.username;
    button.setAttribute('aria-label', 'Elegir herramientas admin de ' + user.username);
    button.addEventListener('click', function () {
      if (window.AdminToolsModal) {
        window.AdminToolsModal.open(user, { type: 'all', title: 'Herramientas admin' });
      }
    });
    parent.appendChild(button);
  }
  
  function updateSaveButton() {
    if (savePermissionsBtn) {
      if (pendingChanges.size > 0) {
        savePermissionsBtn.disabled = false;
        savePermissionsBtn.classList.remove('btn-disabled');
        savePermissionsBtn.classList.add('btn-green');
      } else {
        savePermissionsBtn.disabled = true;
        savePermissionsBtn.classList.add('btn-disabled');
        savePermissionsBtn.classList.remove('btn-green');
      }
    }
  }
  
  // Actualizar estadísticas
  function updateStats() {
    if (totalUsersSpan) {
      totalUsersSpan.textContent = allUsers.length;
    }
  }
  
  // Búsqueda de usuarios
  const clearUsersSearchBtn = document.getElementById('clearUsersSearchBtn');
  
  if (searchUsersInput) {
    let searchTimeout = null;
    
    // Función para mostrar/ocultar botón de limpiar
    function updateClearUsersButton() {
      if (clearUsersSearchBtn) {
        if (searchUsersInput.value.trim().length > 0) {
          clearUsersSearchBtn.classList.add('show');
        } else {
          clearUsersSearchBtn.classList.remove('show');
        }
      }
    }
    
    // Función para limpiar búsqueda de usuarios
    function clearUsersSearch() {
      searchUsersInput.value = '';
      filteredUsers = allUsers;
      permUsersPage = 1;
      renderTable();
      updateStats();
      updateClearUsersButton();
    }
    
    searchUsersInput.addEventListener('input', function() {
      updateClearUsersButton();
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        const query = this.value.trim().toLowerCase();
        
        if (query === '') {
          filteredUsers = allUsers;
        } else {
          filteredUsers = allUsers.filter(user => 
            user.username.toLowerCase().includes(query) ||
            (user.full_name && user.full_name.toLowerCase().includes(query)) ||
            (user.email && user.email.toLowerCase().includes(query))
          );
        }
        
        permUsersPage = 1;
        renderTable();
        updateStats();
      }, 200);
    });
    
    // Click en el botón X para limpiar
    if (clearUsersSearchBtn) {
      clearUsersSearchBtn.addEventListener('click', function(e) {
        e.preventDefault();
        clearUsersSearch();
      });
    }
    
    // Inicializar estado del botón
    updateClearUsersButton();
  }
  
  // Guardar cambios
  if (savePermissionsBtn) {
    savePermissionsBtn.addEventListener('click', function() {
      if (pendingChanges.size === 0) {
        showStatus('No hay cambios para guardar.', 'text-secondary');
        return;
      }
      
      // Deshabilitar botón mientras se guarda
      this.disabled = true;
      this.textContent = 'Guardando...';
      
      // Preparar datos para enviar
      const updates = [];
      pendingChanges.forEach((changes, userId) => {
        updates.push({
          user_id: parseInt(userId),
          permissions: changes
        });
      });
      
      // Enviar actualizaciones
      fetch('/admin/update_permissions_bulk_ajax', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': getCsrfToken()
        },
        body: JSON.stringify({ updates: updates })
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          showStatus('Permisos actualizados correctamente.', 'text-success');
          
          // ✅ Recargar usuarios desde el servidor para obtener el estado real
          // (incluye cambios automáticos del backend, como desactivar can_chat/can_manage_subusers cuando is_support=True)
          loadUsers();
          
          // Limpiar cambios pendientes
          pendingChanges.clear();
          updateSaveButton();
          
          // Ocultar mensaje después de 3 segundos
          setTimeout(() => {
            if (saveStatus) {
              saveStatus.textContent = '';
              saveStatus.className = '';
            }
          }, 3000);
        } else {
          showStatus(`Error: ${data.message || 'No se pudieron actualizar los permisos'}`, 'text-danger');
        }
      })
      .catch(err => {
        console.error("Error al guardar permisos:", err);
        showStatus(`Error al guardar: ${err.message}`, 'text-danger');
      })
      .finally(() => {
        // Rehabilitar botón
        this.disabled = false;
        this.textContent = 'Guardar Cambios';
      });
    });
  }
  
  // Mostrar estado
  function showStatus(message, className) {
    if (saveStatus) {
      saveStatus.textContent = message;
      saveStatus.className = className;
    }
  }
  
  // Inicializar
  loadUsers();
  updateSaveButton();
  
  // ==================== GESTIÓN DE RECURSOS DE HERRAMIENTAS ADMIN ====================
  
  const resourcesPermissionsTableBody = document.getElementById("resourcesPermissionsTableBody");
  const searchResourcesInput = document.getElementById("searchResourcesInput");
  const saveResourcesPermissionsBtn = document.getElementById("saveResourcesPermissionsBtn");
  const saveResourcesStatus = document.getElementById("saveResourcesStatus");
  const totalResourcesSpan = document.getElementById("totalResources");
  const resourcesUsersHeader = document.getElementById("resourcesUsersHeader");
  
  let allResources = [];
  let filteredResources = [];
  let allUsersForResources = [];
  let filteredUsersForResources = [];
  let permResourcesPage = 1;
  const showPermResourcesCount = document.getElementById('showPermResourcesCount');
  const permResourcesPagination = document.getElementById('permResourcesPagination');
  if (showPermResourcesCount) {
    showPermResourcesCount.addEventListener('change', function () {
      permResourcesPage = 1;
      renderResourcesTable(filteredUsersForResources);
    });
  }
  let resourcesPendingChanges = new Map();
  
  // Cargar recursos y usuarios
  const RESOURCE_GROUP_DEFS = [
    { type: 'tool', title: 'Información añadida' },
    { type: 'html', title: 'HTML añadidos' },
    { type: 'youtube', title: 'Videos de Producción' }
  ];

  function loadResources() {
    Promise.all([
      fetch('/admin/get_tools_resources_ajax', {
        method: 'GET',
        headers: {
          'X-CSRFToken': getCsrfToken()
        }
      }).then(res => res.json()),
      fetchAllUsers(false)
    ])
    .then(([resourcesData, users]) => {
      const usersData = { status: 'ok', users: users };
      if (resourcesData.status === "ok" && usersData.status === "ok") {
        allResources = resourcesData.resources || [];
        filteredResources = allResources;
        allUsersForResources = usersData.users || [];
        filteredUsersForResources = allUsersForResources;
        resourceAccessByKey = new Map();
        allResources.forEach(function (resource) {
          resourceAccessByKey.set(
            resource.id + '-' + resource.type,
            new Set(resource.user_ids || [])
          );
        });
        if (window.AdminToolsModal) window.AdminToolsModal.setResources(allResources);
        updateResourcesStats();
      } else {
        console.error(resourcesData.message || usersData.message || 'No se pudieron cargar los recursos');
      }
    })
    .catch(err => {
      console.error("Error al cargar recursos:", err);
    });
  }
  
  // Renderizar tabla de recursos (usuarios en filas, recursos en columnas)
  function renderResourcesTable(users) {
    if (!resourcesPermissionsTableBody || !users) return;

    resourceAccessByKey = new Map();
    allResources.forEach(resource => {
      resourceAccessByKey.set(
        resource.id + '-' + resource.type,
        new Set(resource.user_ids || [])
      );
    });

    const headerRow = document.querySelector('#resourcesPermissionsTable thead tr');
    const headerCount = headerRow ? headerRow.querySelectorAll('th').length : 1;
    const list = (!allResources || !allResources.length) ? [] : (users || []);
    const per = showPermResourcesCount ? showPermResourcesCount.value : 'all';
    const sliced = permPageSlice(list, permResourcesPage, per);
    permResourcesPage = sliced.page;
    if (!list.length) {
      const emptyText = (!allResources || !allResources.length)
        ? 'No se encontraron recursos.'
        : 'No se encontraron usuarios.';
      resourcesPermissionsTableBody.replaceChildren(
        emptyPermRow(headerCount, emptyText, 'text-center text-secondary')
      );
      paintPermPagination(permResourcesPagination, null);
      syncPermSearches();
      return;
    }
    const fragment = document.createDocumentFragment();
    sliced.rows.forEach(function (user) {
      fragment.appendChild(buildResourceRow(user));
    });
    resourcesPermissionsTableBody.replaceChildren(fragment);
    paintPermPagination(permResourcesPagination, sliced.pagination, function (page) {
      permResourcesPage = page;
      renderResourcesTable(filteredUsersForResources);
    });
    syncPermSearches();
  }

  let resourceAccessByKey = new Map();

  function buildResourceRow(user) {
      const row = document.createElement('tr');
      row.dataset.userId = user.id;

      const usernameCell = document.createElement('td');
      usernameCell.textContent = user.username;
      const moneda = String(user.tipo_precio || user.tipo_precio_rol || '').trim().toUpperCase();
      if (moneda === 'USD' || moneda === 'COP') {
        const badge = document.createElement('span');
        badge.className = 'perm-user-moneda perm-user-moneda--' + moneda.toLowerCase();
        badge.textContent = moneda === 'COP' && window.copCurrencyLabel ? window.copCurrencyLabel() : moneda;
        usernameCell.appendChild(badge);
      }
      row.appendChild(usernameCell);

      allResources.forEach(resource => {
        if (resource.type === 'tool' || resource.type === 'html' || resource.type === 'youtube') return;
        const cell = document.createElement('td');
        cell.className = 'text-center';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'resource-permission-checkbox';
        checkbox.dataset.resourceId = resource.id;
        checkbox.dataset.resourceType = resource.type;
        checkbox.dataset.userId = user.id;
        checkbox.id = `resource-${resource.id}-${resource.type}-user-${user.id}`;
        checkbox.name = `resource_${resource.id}_${resource.type}_user_${user.id}`;

        const key = `${resource.id}-${resource.type}`;
        let hasAccess = false;
        if (resourcesPendingChanges.has(key)) {
          const pendingData = resourcesPendingChanges.get(key);
          hasAccess = pendingData.user_ids && pendingData.user_ids.indexOf(user.id) !== -1;
        } else {
          const allowed = resourceAccessByKey.get(key);
          hasAccess = !!(allowed && allowed.has(user.id));
        }
        checkbox.checked = hasAccess;
        checkbox.addEventListener('change', function() {
          handleResourcePermissionChange(resource.id, resource.type, user.id, this.checked);
        });

        cell.appendChild(checkbox);
        row.appendChild(cell);
      });

      var groupedPresent = false;
      RESOURCE_GROUP_DEFS.forEach(function (group) {
        if (allResources.some(function (resource) { return resource.type === group.type; })) {
          groupedPresent = true;
          row.appendChild(buildVideosProdCell(user, group));
        }
      });
      if (groupedPresent) {
        row.appendChild(buildVideosProdCell(user, { type: 'all', title: 'Todos juntos' }));
      }

      return row;
  }

  function buildVideosProdCell(user, group) {
    const cell = document.createElement('td');
    cell.className = 'text-center';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-panel btn-blue videos-prod-open-btn';
    button.title = group.title + ' de ' + user.username;
    button.setAttribute('aria-label', 'Elegir ' + group.title + ' de ' + user.username);
    const icon = document.createElement('i');
    icon.className = 'fas fa-list';
    icon.setAttribute('aria-hidden', 'true');
    button.appendChild(icon);
    button.addEventListener('click', function () {
      if (window.AdminToolsModal) window.AdminToolsModal.open(user, group);
    });
    cell.appendChild(button);
    return cell;
  }

  // Manejar cambios de permisos de recursos
  function handleResourcePermissionChange(resourceId, resourceType, userId, hasAccess) {
    const key = `${resourceId}-${resourceType}`;
    
    // Obtener el recurso original para tener la lista base de usuarios
    const originalResource = allResources.find(r => r.id === resourceId && r.type === resourceType);
    if (!originalResource) {
      return;
    }
    
    // Si no hay cambios pendientes para este recurso, inicializar con los usuarios actuales
    if (!resourcesPendingChanges.has(key)) {
      resourcesPendingChanges.set(key, {
        resource_id: resourceId,
        resource_type: resourceType,
        user_ids: [...(originalResource.user_ids || [])] // Copiar la lista actual
      });
    }
    
    const resourceData = resourcesPendingChanges.get(key);
    
    // Actualizar la lista de user_ids basándose en el estado actual del checkbox
    if (hasAccess) {
      // Agregar el usuario si no está en la lista
      if (!resourceData.user_ids.includes(userId)) {
        resourceData.user_ids.push(userId);
      }
    } else {
      // Remover el usuario si está en la lista
      const index = resourceData.user_ids.indexOf(userId);
      if (index > -1) {
        resourceData.user_ids.splice(index, 1);
      }
    }
    
    // Si no hay cambios respecto al original, eliminar de pendingChanges
    const originalUserIds = originalResource.user_ids || [];
    const currentUserIds = resourceData.user_ids.sort((a, b) => a - b);
    const originalUserIdsSorted = [...originalUserIds].sort((a, b) => a - b);
    
    if (JSON.stringify(currentUserIds) === JSON.stringify(originalUserIdsSorted)) {
      resourcesPendingChanges.delete(key);
    }
    
    updateResourcesSaveButton();
  }
  
  function updateResourcesSaveButton() {
    if (saveResourcesPermissionsBtn) {
      if (resourcesPendingChanges.size > 0) {
        saveResourcesPermissionsBtn.disabled = false;
        saveResourcesPermissionsBtn.classList.remove('btn-disabled');
        saveResourcesPermissionsBtn.classList.add('btn-green');
      } else {
        saveResourcesPermissionsBtn.disabled = true;
        saveResourcesPermissionsBtn.classList.add('btn-disabled');
        saveResourcesPermissionsBtn.classList.remove('btn-green');
      }
    }
  }
  
  // Actualizar estadísticas de recursos
  function updateResourcesStats() {
    if (totalResourcesSpan) {
      totalResourcesSpan.textContent = allResources.length;
    }
  }
  
  // Búsqueda de usuarios en la tabla de recursos
  const clearResourcesSearchBtn = document.getElementById('clearResourcesSearchBtn');
  
  if (searchResourcesInput) {
    let searchTimeout = null;
    
    // Función para mostrar/ocultar botón de limpiar
    function updateClearResourcesButton() {
      if (clearResourcesSearchBtn) {
        if (searchResourcesInput.value.trim().length > 0) {
          clearResourcesSearchBtn.classList.add('show');
        } else {
          clearResourcesSearchBtn.classList.remove('show');
        }
      }
    }
    
    // Función para limpiar búsqueda de recursos
    function clearResourcesSearch() {
      searchResourcesInput.value = '';
      filteredUsersForResources = allUsersForResources;
      permResourcesPage = 1;
      renderResourcesTable(filteredUsersForResources);
      updateClearResourcesButton();
    }
    
    searchResourcesInput.addEventListener('input', function() {
      updateClearResourcesButton();
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        const query = this.value.trim().toLowerCase();
        
        if (query === '') {
          filteredUsersForResources = allUsersForResources;
        } else {
          filteredUsersForResources = allUsersForResources.filter(user => 
            user.username.toLowerCase().includes(query) ||
            (user.full_name && user.full_name.toLowerCase().includes(query)) ||
            (user.email && user.email.toLowerCase().includes(query))
          );
        }
        
        permResourcesPage = 1;
        // Renderizar tabla con usuarios filtrados (los recursos siempre se muestran todos)
        renderResourcesTable(filteredUsersForResources);
      }, 200);
    });
    
    // Click en el botón X para limpiar
    if (clearResourcesSearchBtn) {
      clearResourcesSearchBtn.addEventListener('click', function(e) {
        e.preventDefault();
        clearResourcesSearch();
      });
    }
    
    // Inicializar estado del botón
    updateClearResourcesButton();
  }
  
  // Guardar cambios de recursos
  if (saveResourcesPermissionsBtn) {
    saveResourcesPermissionsBtn.addEventListener('click', function() {
      if (resourcesPendingChanges.size === 0) {
        showResourcesStatus('No hay cambios para guardar.', 'text-secondary');
        return;
      }
      
      // Deshabilitar botón mientras se guarda
      this.disabled = true;
      // Guardar contenido original del botón (texto e icono)
      const saveResourcesBtn = this;
      const originalIcon = saveResourcesBtn.querySelector('i');
      const originalIconClass = originalIcon ? originalIcon.className : '';
      const originalText = saveResourcesBtn.textContent.trim();
      
      // Limpiar contenido del botón
      while(saveResourcesBtn.firstChild) {
        saveResourcesBtn.removeChild(saveResourcesBtn.firstChild);
      }
      // Crear spinner y texto
      const spinnerIcon = document.createElement('i');
      spinnerIcon.className = 'fas fa-spinner fa-spin';
      const textNode = document.createTextNode(' Guardando...');
      saveResourcesBtn.appendChild(spinnerIcon);
      saveResourcesBtn.appendChild(textNode);
      
      // Preparar datos para enviar
      const updates = [];
      resourcesPendingChanges.forEach((resourceData, key) => {
        updates.push({
          resource_id: resourceData.resource_id,
          resource_type: resourceData.resource_type,
          user_ids: resourceData.user_ids
        });
      });
      
      // Enviar actualizaciones
      fetch('/admin/update_tools_resources_permissions_ajax', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': getCsrfToken()
        },
        body: JSON.stringify({ updates: updates })
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          showResourcesStatus('Permisos de recursos actualizados correctamente.', 'text-success');
          
      // Recargar recursos y usuarios desde el servidor
      loadResources();
      
      // Actualizar lista de usuarios después de guardar
      fetch('/admin/search_users_ajax?query=', {
        method: 'GET',
        headers: {
          'X-CSRFToken': getCsrfToken()
        }
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          allUsersForResources = data.users || [];
          filteredUsersForResources = allUsersForResources;
        }
      })
      .catch(err => {
        console.error("Error al recargar usuarios:", err);
      });
          
          // Limpiar cambios pendientes
          resourcesPendingChanges.clear();
          updateResourcesSaveButton();
          
          // Ocultar mensaje después de 3 segundos
          setTimeout(() => {
            if (saveResourcesStatus) {
              saveResourcesStatus.textContent = '';
              saveResourcesStatus.className = '';
            }
          }, 3000);
        } else {
          showResourcesStatus(`Error: ${data.message || 'No se pudieron actualizar los permisos'}`, 'text-danger');
        }
      })
      .catch(err => {
        console.error("Error al guardar permisos de recursos:", err);
        showResourcesStatus(`Error al guardar: ${err.message}`, 'text-danger');
      })
      .finally(() => {
        // Rehabilitar botón
        const saveResourcesBtn = this;
        saveResourcesBtn.disabled = false;
        // Restaurar contenido original del botón
        while(saveResourcesBtn.firstChild) {
          saveResourcesBtn.removeChild(saveResourcesBtn.firstChild);
        }
        // Restaurar icono original si existía
        if (originalIconClass && originalIconClass.includes('fa-save')) {
          const icon = document.createElement('i');
          icon.className = originalIconClass;
          saveResourcesBtn.appendChild(icon);
        }
        // Restaurar texto original
        const textNode = document.createTextNode(' Guardar Cambios de Recursos');
        saveResourcesBtn.appendChild(textNode);
      });
    });
  }
  
  // Mostrar estado de recursos
  function showResourcesStatus(message, className) {
    if (saveResourcesStatus) {
      saveResourcesStatus.textContent = message;
      saveResourcesStatus.className = className;
    }
  }
  
  // Inicializar recursos después de pintar la tabla de permisos.
  if (resourcesPermissionsTableBody) {
    updateResourcesSaveButton();
  }
  
  // ============ Gestión de Precios por Usuario ============
  const userPricesTableBody = document.getElementById("userPricesTableBody");
  const saveUserPricesStatus = document.getElementById("saveUserPricesStatus");
  const searchUserPricesInput = document.getElementById("searchUserPricesInput");
  const clearUserPricesSearchBtn = document.getElementById("clearUserPricesSearchBtn");
  
  let userPricesData = {}; // { userId: { tipo_precio, soporte_licencias, puede_tener_deuda, recarga_automatica, proveedor, limite_deuda_usd, limite_deuda_cop } }
  let userPricesBaseline = {}; // Snapshot inicial por userId para detectar cambios reales
  let userPricesSaveInFlight = {};
  // user_id -> true cuando el admin ya aceptó liquidar el saldo de cuenta
  // Licencias al cambiar el tipo de precio (aviso "este saldo desaparecerá").
  const userPricesConfirmSaldoReset = {};
  let userPricesStatusHideTimer = null;
  let allUsersForPrices = []; // Todos los usuarios cargados
  let filteredUsersForPrices = []; // Usuarios filtrados por búsqueda
  let permPricesPage = 1;
  const showPermPricesCount = document.getElementById('showPermPricesCount');
  const permPricesPagination = document.getElementById('permPricesPagination');
  if (showPermPricesCount) {
    showPermPricesCount.addEventListener('change', function () {
      permPricesPage = 1;
      renderUserPricesTable(filteredUsersForPrices);
    });
  }

  function debtLimitForUserData(userData, tipoPrecioLower) {
    if (!userData || !tipoPrecioLower) return null;
    const tp = String(tipoPrecioLower).toLowerCase();
    if (tp === 'usd') {
      const v = userData.limite_deuda_usd;
      return v != null && v !== '' && Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : null;
    }
    if (tp === 'cop') {
      const v = userData.limite_deuda_cop;
      return v != null && v !== '' && Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : null;
    }
    return null;
  }

  /** Enteros sin decimales; si no, hasta 2 (1.5 → "1.5", no "1"). */
  function formatMoneyAmount(value) {
    var v = Number(value);
    if (!Number.isFinite(v)) v = 0;
    v = Math.round(v * 100) / 100;
    if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
    return String(v);
  }

  function formatDebtLimitBtnLabel(limite, tipoPrecioLower) {
    const cur = String(tipoPrecioLower || '').toUpperCase();
    if (limite == null || !Number.isFinite(Number(limite))) {
      return 'Límite deuda';
    }
    return `Límite: ${formatMoneyAmount(limite)} ${cur}`;
  }

  function syncUserDebtLimitButton(btn, userId, userData, tipoPrecioLower) {
    if (!btn) return;
    const tp = tipoPrecioLower ? String(tipoPrecioLower).toLowerCase() : null;
    btn.disabled = !tp;
    if (!tp) {
      btn.textContent = 'Límite deuda';
      btn.classList.remove('user-debt-limit-btn--set');
      btn.setAttribute('title', 'Activa USD o ' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP') + ' para definir el límite');
      return;
    }
    const lim = debtLimitForUserData(userData, tp);
    btn.textContent = formatDebtLimitBtnLabel(lim, tp);
    btn.classList.toggle('user-debt-limit-btn--set', lim != null);
    btn.setAttribute(
      'title',
      lim != null
        ? `Máximo préstamo: ${formatMoneyAmount(lim)} ${tp.toUpperCase()}`
        : 'Definir monto máximo de deuda (préstamo)'
    );
    btn.setAttribute('data-user-id', String(userId));
    btn.setAttribute('data-tipo-precio', tp);
  }

  function syncUserProveedorEditButton(btn, userData) {
    if (!btn) return;
    const activo = !!(userData && userData.proveedor);
    btn.disabled = !activo;
    btn.setAttribute(
      'title',
      activo ? 'Editar configuración de proveedor' : 'Activa «Proveedor» para configurar'
    );
  }

  function syncUserProductosAsociadosEditLink(userId, userData) {
    const link = document.getElementById(`productos_asociados_edit_${userId}`);
    if (!link) return;
    const hasTipo = !!(userData && userData.tipo_precio);
    link.classList.toggle('user-proveedor-edit-btn--disabled', !hasTipo);
    if (hasTipo) {
      link.removeAttribute('aria-disabled');
      link.removeAttribute('tabindex');
      link.setAttribute('title', 'Editar productos asociados');
    } else {
      link.setAttribute('title', 'Activa USD o ' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP') + ' para asociar productos');
      link.setAttribute('aria-disabled', 'true');
      link.setAttribute('tabindex', '-1');
    }
  }

  function openUserProveedorModal(userId, username) {
    openUserProveedorServicesModal(userId, username);
  }

  function closeUserProveedorModal() {
    closeUserProveedorServicesModal();
  }

  let userProveedorModalServices = [];
  let userProveedorModalLoading = false;

  const userProveedorServicesSearch = document.getElementById('userProveedorServicesSearch');
  const userProveedorServicesList = document.getElementById('userProveedorServicesList');
  const userProveedorModalStatus = document.getElementById('userProveedorModalStatus');
  const saveUserProveedorModalBtn = document.getElementById('saveUserProveedorModalBtn');

  function setUserProveedorModalStatus(message, isError) {
    if (!userProveedorModalStatus) return;
    userProveedorModalStatus.textContent = message || '';
    userProveedorModalStatus.className =
      'user-proveedor-modal-status text-center mb-0' +
      (isError ? ' text-danger' : message ? ' text-success' : '');
  }

  function syncUserProveedorServiceRowLimit(row) {
    if (!row) return;
    const cb = row.querySelector('.user-proveedor-service-cb');
    const limitInp = row.querySelector('.user-proveedor-service-limit');
    if (!limitInp) return;
    const on = !!(cb && cb.checked);
    limitInp.disabled = !on;
    if (!on) {
      limitInp.value = '';
      limitInp.placeholder = 'Ilimitado';
    } else if (!String(limitInp.value || '').trim()) {
      limitInp.placeholder = 'Ilimitado';
    }
    const renewCb = row.querySelector('.user-proveedor-service-renew-cb');
    if (renewCb) {
      renewCb.disabled = !on;
      if (!on) renewCb.checked = false;
    }
  }

  function filterUserProveedorServicesList() {
    if (!userProveedorServicesList || !userProveedorServicesSearch) return;
    const q = String(userProveedorServicesSearch.value || '')
      .trim()
      .toLowerCase();
    userProveedorServicesList.querySelectorAll('.user-proveedor-service-row').forEach(function (row) {
      const name = String(row.getAttribute('data-service-name') || '').toLowerCase();
      row.classList.toggle('is-hidden-by-search', !!q && name.indexOf(q) === -1);
    });
  }

  function renderUserProveedorServicesList(services) {
    if (!userProveedorServicesList) return;
    userProveedorModalServices = Array.isArray(services) ? services.slice() : [];
    while (userProveedorServicesList.firstChild) {
      userProveedorServicesList.removeChild(userProveedorServicesList.firstChild);
    }
    if (!userProveedorModalServices.length) {
      const empty = document.createElement('p');
      empty.className = 'user-proveedor-services-empty mb-0';
      empty.textContent = 'No hay servicios (licencias) habilitados en la tienda.';
      userProveedorServicesList.appendChild(empty);
      return;
    }
    const head = document.createElement('div');
    head.className = 'user-proveedor-services-head';
    head.innerHTML =
      '<span></span><span>Servicio</span><span>Límite</span>' +
      '<span class="user-proveedor-services-head-renew" title="Renovar tu cuenta">🔄 Renovar</span>';
    userProveedorServicesList.appendChild(head);

    userProveedorModalServices.forEach(function (svc) {
      const lid = svc && svc.license_id != null ? String(svc.license_id) : '';
      if (!lid) return;
      const row = document.createElement('div');
      row.className = 'user-proveedor-service-row';
      row.setAttribute('data-license-id', lid);
      row.setAttribute('data-service-name', String((svc && svc.name) || ''));

      const fieldKey = 'proveedor_svc_' + lid;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'user-proveedor-service-cb';
      cb.id = fieldKey + '_enabled';
      cb.name = fieldKey + '_enabled';
      cb.checked = !!(svc && svc.enabled);
      cb.setAttribute('aria-label', 'Permitir vender ' + String((svc && svc.name) || 'servicio'));

      const nameSpan = document.createElement('span');
      nameSpan.className = 'user-proveedor-service-name';
      nameSpan.textContent = String((svc && svc.name) || '—');

      const limitInp = document.createElement('input');
      limitInp.type = 'number';
      limitInp.min = '0';
      limitInp.step = '1';
      limitInp.className = 'user-proveedor-service-limit';
      limitInp.id = fieldKey + '_limit';
      limitInp.name = fieldKey + '_limit';
      limitInp.placeholder = 'Ilimitado';
      limitInp.setAttribute('aria-label', 'Límite de ventas para ' + String((svc && svc.name) || 'servicio'));
      if (svc && svc.sales_limit != null && svc.sales_limit !== '') {
        limitInp.value = String(Math.max(0, parseInt(svc.sales_limit, 10) || 0));
      }

      cb.addEventListener('change', function () {
        syncUserProveedorServiceRowLimit(row);
      });

      const renewCell = document.createElement('span');
      renewCell.className = 'user-proveedor-service-renew-cell';
      const renewCb = document.createElement('input');
      renewCb.type = 'checkbox';
      renewCb.className = 'user-proveedor-service-renew-cb';
      renewCb.id = fieldKey + '_renew';
      renewCb.name = fieldKey + '_renew';
      renewCb.checked = !!(svc && svc.renew_customer);
      renewCb.title = 'Renovar tu cuenta: permitir al proveedor renovar cuentas de clientes de este servicio';
      renewCb.setAttribute(
        'aria-label',
        'Renovar tu cuenta para ' + String((svc && svc.name) || 'servicio')
      );
      renewCell.appendChild(renewCb);

      row.appendChild(cb);
      row.appendChild(nameSpan);
      row.appendChild(limitInp);
      row.appendChild(renewCell);
      syncUserProveedorServiceRowLimit(row);
      userProveedorServicesList.appendChild(row);
    });
    filterUserProveedorServicesList();
  }

  function collectUserProveedorServicesFromModal() {
    const out = [];
    if (!userProveedorServicesList) return out;
    userProveedorServicesList.querySelectorAll('.user-proveedor-service-row').forEach(function (row) {
      const lid = parseInt(row.getAttribute('data-license-id'), 10);
      if (!Number.isFinite(lid)) return;
      const cb = row.querySelector('.user-proveedor-service-cb');
      const limitInp = row.querySelector('.user-proveedor-service-limit');
      const enabled = !!(cb && cb.checked);
      let salesLimit = null;
      if (enabled && limitInp) {
        const raw = String(limitInp.value || '').trim();
        if (raw !== '') {
          const n = parseInt(raw, 10);
          if (Number.isFinite(n) && n >= 0) salesLimit = n;
        }
      }
      const renewCb = row.querySelector('.user-proveedor-service-renew-cb');
      out.push({
        license_id: lid,
        enabled: enabled,
        sales_limit: salesLimit,
        renew_customer: !!(renewCb && renewCb.checked),
      });
    });
    return out;
  }

  function openUserProveedorInfoModal() {
    const overlay = document.getElementById('user-proveedor-info-modal-overlay');
    if (overlay) overlay.classList.remove('d-none');
  }

  function closeUserProveedorInfoModal() {
    const overlay = document.getElementById('user-proveedor-info-modal-overlay');
    if (overlay) overlay.classList.add('d-none');
  }

  function openUserPricesTipoInfoModal() {
    const overlay = document.getElementById('user-prices-tipo-info-modal-overlay');
    if (overlay) overlay.classList.remove('d-none');
  }

  function closeUserPricesTipoInfoModal() {
    const overlay = document.getElementById('user-prices-tipo-info-modal-overlay');
    if (overlay) overlay.classList.add('d-none');
  }

  function openUserProveedorServicesModal(userId, username) {
    const overlay = document.getElementById('user-proveedor-modal-overlay');
    const userIdInput = document.getElementById('userProveedorModalUserId');
    const userLabel = document.getElementById('userProveedorModalUserLabel');
    if (!overlay || userProveedorModalLoading) return;
    userProveedorModalLoading = true;
    if (userIdInput) userIdInput.value = String(userId);
    if (userLabel) {
      userLabel.textContent = username ? 'Usuario: ' + username : '';
    }
    if (userProveedorServicesSearch) userProveedorServicesSearch.value = '';
    closeUserProveedorInfoModal();
    setUserProveedorModalStatus('Cargando servicios…', false);
    overlay.classList.remove('d-none');

    permFetchJson('/admin/user_proveedor_services_ajax?user_id=' + encodeURIComponent(String(userId)))
      .then(function (data) {
        if (!data || data.status !== 'ok') {
          throw new Error((data && data.message) || 'No se pudieron cargar los servicios');
        }
        renderUserProveedorServicesList(data.services || []);
        setUserProveedorModalStatus('');
      })
      .catch(function (err) {
        renderUserProveedorServicesList([]);
        setUserProveedorModalStatus(
          (err && err.message) || 'Error al cargar servicios del proveedor',
          true
        );
      })
      .finally(function () {
        userProveedorModalLoading = false;
      });
  }

  function closeUserProveedorServicesModal() {
    const overlay = document.getElementById('user-proveedor-modal-overlay');
    closeUserProveedorInfoModal();
    if (overlay) overlay.classList.add('d-none');
    setUserProveedorModalStatus('');
    userProveedorModalServices = [];
    if (userProveedorServicesSearch) userProveedorServicesSearch.value = '';
  }

  function saveUserProveedorServicesModal() {
    const userIdInput = document.getElementById('userProveedorModalUserId');
    if (!userIdInput || userProveedorModalLoading) return;
    const userId = parseInt(userIdInput.value, 10);
    if (!Number.isFinite(userId)) return;
    userProveedorModalLoading = true;
    setUserProveedorModalStatus('Guardando…', false);
    permFetchJson('/admin/user_proveedor_services_ajax', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        user_id: userId,
        services: collectUserProveedorServicesFromModal(),
      }),
    })
      .then(function (data) {
        if (!data || data.status !== 'ok') {
          throw new Error((data && data.message) || 'No se pudo guardar');
        }
        renderUserProveedorServicesList(data.services || []);
        setUserProveedorModalStatus(data.message || 'Guardado', false);
        window.setTimeout(closeUserProveedorServicesModal, 500);
      })
      .catch(function (err) {
        setUserProveedorModalStatus((err && err.message) || 'Error al guardar', true);
      })
      .finally(function () {
        userProveedorModalLoading = false;
      });
  }

  if (userProveedorServicesSearch) {
    userProveedorServicesSearch.addEventListener('input', filterUserProveedorServicesList);
  }
  if (saveUserProveedorModalBtn) {
    saveUserProveedorModalBtn.addEventListener('click', saveUserProveedorServicesModal);
  }

  /* ===== Reservar otro día: mismo patrón que el modal de proveedor ===== */

  let userReservaOtroDiaModalLoading = false;
  const userReservaOtroDiaServicesSearch = document.getElementById('userReservaOtroDiaServicesSearch');
  const userReservaOtroDiaServicesList = document.getElementById('userReservaOtroDiaServicesList');
  const userReservaOtroDiaModalStatus = document.getElementById('userReservaOtroDiaModalStatus');
  const saveUserReservaOtroDiaModalBtn = document.getElementById('saveUserReservaOtroDiaModalBtn');

  function syncUserReservaOtroDiaEditButton(btn, userData) {
    if (!btn) return;
    const activo = !!(userData && userData.reserva_otro_dia);
    btn.disabled = !activo;
    btn.setAttribute(
      'title',
      activo
        ? 'Editar productos y límites de reservar otro día'
        : 'Activa «Reservar otro día» para configurar'
    );
  }

  function setUserReservaOtroDiaModalStatus(message, isError) {
    if (!userReservaOtroDiaModalStatus) return;
    userReservaOtroDiaModalStatus.textContent = message || '';
    userReservaOtroDiaModalStatus.className =
      'user-proveedor-modal-status text-center mb-0' +
      (isError ? ' text-danger' : message ? ' text-success' : '');
  }

  function filterUserReservaOtroDiaServicesList() {
    if (!userReservaOtroDiaServicesList || !userReservaOtroDiaServicesSearch) return;
    const q = String(userReservaOtroDiaServicesSearch.value || '')
      .trim()
      .toLowerCase();
    userReservaOtroDiaServicesList
      .querySelectorAll('.user-proveedor-service-row')
      .forEach(function (row) {
        const name = String(row.getAttribute('data-service-name') || '').toLowerCase();
        row.classList.toggle('is-hidden-by-search', !!q && name.indexOf(q) === -1);
      });
  }

  function renderUserReservaOtroDiaServicesList(services) {
    if (!userReservaOtroDiaServicesList) return;
    while (userReservaOtroDiaServicesList.firstChild) {
      userReservaOtroDiaServicesList.removeChild(userReservaOtroDiaServicesList.firstChild);
    }
    const arr = Array.isArray(services) ? services : [];
    if (!arr.length) {
      const empty = document.createElement('p');
      empty.className = 'user-proveedor-services-empty mb-0';
      empty.textContent = 'No hay productos habilitados en la tienda.';
      userReservaOtroDiaServicesList.appendChild(empty);
      return;
    }
    const head = document.createElement('div');
    head.className = 'user-proveedor-services-head';
    head.innerHTML = '<span></span><span>Producto</span><span>Límite</span>';
    userReservaOtroDiaServicesList.appendChild(head);

    arr.forEach(function (svc) {
      const lid = svc && svc.license_id != null ? String(svc.license_id) : '';
      if (!lid) return;
      const row = document.createElement('div');
      row.className = 'user-proveedor-service-row';
      row.setAttribute('data-license-id', lid);
      row.setAttribute('data-service-name', String((svc && svc.name) || ''));

      const fieldKey = 'reserva_otrodia_svc_' + lid;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'user-proveedor-service-cb';
      cb.id = fieldKey + '_enabled';
      cb.name = fieldKey + '_enabled';
      cb.checked = !!(svc && svc.enabled);
      cb.setAttribute('aria-label', 'Permitir reservar ' + String((svc && svc.name) || 'producto'));

      const nameSpan = document.createElement('span');
      nameSpan.className = 'user-proveedor-service-name';
      nameSpan.textContent = String((svc && svc.name) || '—');

      const limitInp = document.createElement('input');
      limitInp.type = 'number';
      limitInp.min = '0';
      limitInp.step = '1';
      limitInp.className = 'user-proveedor-service-limit';
      limitInp.id = fieldKey + '_limit';
      limitInp.name = fieldKey + '_limit';
      limitInp.placeholder = 'Ilimitado';
      limitInp.setAttribute(
        'aria-label',
        'Límite de unidades por reserva para ' + String((svc && svc.name) || 'producto')
      );
      if (svc && svc.limit != null && svc.limit !== '') {
        limitInp.value = String(Math.max(0, parseInt(svc.limit, 10) || 0));
      }

      cb.addEventListener('change', function () {
        syncUserProveedorServiceRowLimit(row);
      });

      row.appendChild(cb);
      row.appendChild(nameSpan);
      row.appendChild(limitInp);
      syncUserProveedorServiceRowLimit(row);
      userReservaOtroDiaServicesList.appendChild(row);
    });
    filterUserReservaOtroDiaServicesList();
  }

  function collectUserReservaOtroDiaServicesFromModal() {
    const out = [];
    if (!userReservaOtroDiaServicesList) return out;
    userReservaOtroDiaServicesList
      .querySelectorAll('.user-proveedor-service-row')
      .forEach(function (row) {
        const lid = parseInt(row.getAttribute('data-license-id'), 10);
        if (!Number.isFinite(lid)) return;
        const cb = row.querySelector('.user-proveedor-service-cb');
        const limitInp = row.querySelector('.user-proveedor-service-limit');
        const enabled = !!(cb && cb.checked);
        let limit = null;
        if (enabled && limitInp) {
          const raw = String(limitInp.value || '').trim();
          if (raw !== '') {
            const n = parseInt(raw, 10);
            if (Number.isFinite(n) && n >= 0) limit = n;
          }
        }
        out.push({ license_id: lid, enabled: enabled, limit: limit });
      });
    return out;
  }

  function openUserReservaOtroDiaInfoModal() {
    const overlay = document.getElementById('user-reservaotrodia-info-modal-overlay');
    if (overlay) overlay.classList.remove('d-none');
  }

  function closeUserReservaOtroDiaInfoModal() {
    const overlay = document.getElementById('user-reservaotrodia-info-modal-overlay');
    if (overlay) overlay.classList.add('d-none');
  }

  function openUserReservaOtroDiaModal(userId, username) {
    const overlay = document.getElementById('user-reservaotrodia-modal-overlay');
    const userIdInput = document.getElementById('userReservaOtroDiaModalUserId');
    const userLabel = document.getElementById('userReservaOtroDiaModalUserLabel');
    if (!overlay || userReservaOtroDiaModalLoading) return;
    userReservaOtroDiaModalLoading = true;
    if (userIdInput) userIdInput.value = String(userId);
    if (userLabel) userLabel.textContent = username ? 'Usuario: ' + username : '';
    if (userReservaOtroDiaServicesSearch) userReservaOtroDiaServicesSearch.value = '';
    closeUserReservaOtroDiaInfoModal();
    setUserReservaOtroDiaModalStatus('Cargando productos…', false);
    overlay.classList.remove('d-none');

    permFetchJson('/admin/user_reserva_otrodia_services_ajax?user_id=' + encodeURIComponent(String(userId)))
      .then(function (data) {
        if (!data || data.status !== 'ok') {
          throw new Error((data && data.message) || 'No se pudieron cargar los productos');
        }
        renderUserReservaOtroDiaServicesList(data.services || []);
        setUserReservaOtroDiaModalStatus('');
      })
      .catch(function (err) {
        renderUserReservaOtroDiaServicesList([]);
        setUserReservaOtroDiaModalStatus((err && err.message) || 'Error al cargar productos', true);
      })
      .finally(function () {
        userReservaOtroDiaModalLoading = false;
      });
  }

  function closeUserReservaOtroDiaModal() {
    const overlay = document.getElementById('user-reservaotrodia-modal-overlay');
    closeUserReservaOtroDiaInfoModal();
    if (overlay) overlay.classList.add('d-none');
    setUserReservaOtroDiaModalStatus('');
    if (userReservaOtroDiaServicesSearch) userReservaOtroDiaServicesSearch.value = '';
  }

  function saveUserReservaOtroDiaServicesModal() {
    const userIdInput = document.getElementById('userReservaOtroDiaModalUserId');
    if (!userIdInput || userReservaOtroDiaModalLoading) return;
    const userId = parseInt(userIdInput.value, 10);
    if (!Number.isFinite(userId)) return;
    userReservaOtroDiaModalLoading = true;
    setUserReservaOtroDiaModalStatus('Guardando…', false);
    permFetchJson('/admin/user_reserva_otrodia_services_ajax', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        user_id: userId,
        services: collectUserReservaOtroDiaServicesFromModal(),
      }),
    })
      .then(function (data) {
        if (!data || data.status !== 'ok') {
          throw new Error((data && data.message) || 'No se pudo guardar');
        }
        renderUserReservaOtroDiaServicesList(data.services || []);
        setUserReservaOtroDiaModalStatus(data.message || 'Guardado', false);
        window.setTimeout(closeUserReservaOtroDiaModal, 500);
      })
      .catch(function (err) {
        setUserReservaOtroDiaModalStatus((err && err.message) || 'Error al guardar', true);
      })
      .finally(function () {
        userReservaOtroDiaModalLoading = false;
      });
  }

  if (userReservaOtroDiaServicesSearch) {
    userReservaOtroDiaServicesSearch.addEventListener('input', filterUserReservaOtroDiaServicesList);
  }
  if (saveUserReservaOtroDiaModalBtn) {
    saveUserReservaOtroDiaModalBtn.addEventListener('click', saveUserReservaOtroDiaServicesModal);
  }

  /** Línea secundaria: el saldo en la moneda no activa sigue en BD al cambiar USD↔COP. */
  function syncSaldoInactivoLine(container, tipoPrecioLower, saldoUsd, saldoCop) {
    if (!container) return;
    const main = container.querySelector('.user-saldo-principal');
    if (!main) return;
    let inactive = container.querySelector('.user-saldo-inactivo');
    const cop = Number(saldoCop) || 0;
    const usd = Number(saldoUsd) || 0;
    const tp = (tipoPrecioLower || '').toLowerCase();
    let text = '';
    if (tp === 'usd' && cop !== 0) {
      text = `${((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP')} guardado: ${formatMoneyAmount(cop)}`;
    } else if (tp === 'cop' && usd !== 0) {
      text = `USD guardado: ${formatMoneyAmount(usd)}`;
    }
    if (text) {
      if (!inactive) {
        inactive = document.createElement('div');
        inactive.className = 'user-saldo-inactivo';
        inactive.setAttribute(
          'title',
          'Este saldo no se borra al cambiar entre USD y ' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP') + '; solo cambia cuál moneda está activa en la tienda.'
        );
        main.insertAdjacentElement('afterend', inactive);
      }
      inactive.textContent = text;
    } else if (inactive) {
      inactive.remove();
    }
  }
  
  function userPricesSnapshotFromUser(user) {
    return {
      tipo_precio: user.tipo_precio || null,
      soporte_licencias: !!user.soporte_licencias,
      puede_tener_deuda: !!user.puede_tener_deuda,
      recarga_automatica: !!user.recarga_automatica,
      proveedor: !!user.proveedor,
      reserva_otro_dia: !!user.reserva_otro_dia,
      limite_deuda_usd:
        user.limite_deuda_usd != null && user.limite_deuda_usd !== ''
          ? Number(user.limite_deuda_usd)
          : null,
      limite_deuda_cop:
        user.limite_deuda_cop != null && user.limite_deuda_cop !== ''
          ? Number(user.limite_deuda_cop)
          : null
    };
  }

  function userPricesSnapshotFromData(userData) {
    const snap = {
      tipo_precio: userData.tipo_precio || null,
      soporte_licencias: !!userData.soporte_licencias,
      puede_tener_deuda: !!userData.puede_tener_deuda,
      recarga_automatica: !!userData.recarga_automatica,
      proveedor: !!userData.proveedor,
      reserva_otro_dia: !!userData.reserva_otro_dia,
      limite_deuda_usd: null,
      limite_deuda_cop: null
    };
    if (snap.puede_tener_deuda) {
      snap.limite_deuda_usd =
        userData.limite_deuda_usd != null ? Number(userData.limite_deuda_usd) : null;
      snap.limite_deuda_cop =
        userData.limite_deuda_cop != null ? Number(userData.limite_deuda_cop) : null;
    }
    return snap;
  }

  function userPricesRowHasChanges(userId) {
    const current = userPricesData[userId];
    const baseline = userPricesBaseline[userId];
    if (!current || !baseline) return false;
    return JSON.stringify(userPricesSnapshotFromData(current)) !== JSON.stringify(baseline);
  }

  function buildUserPricesUpdate(userId, userData) {
    const upd = {
      user_id: parseInt(userId, 10),
      tipo_precio: userData.tipo_precio || null,
      soporte_licencias: !!userData.soporte_licencias,
      puede_tener_deuda: !!userData.puede_tener_deuda,
      recarga_automatica: !!userData.recarga_automatica,
      proveedor: !!userData.proveedor,
      reserva_otro_dia: !!userData.reserva_otro_dia
    };
    if (userData.puede_tener_deuda) {
      upd.limite_deuda_usd = userData.limite_deuda_usd;
      upd.limite_deuda_cop = userData.limite_deuda_cop;
    }
    if (userPricesConfirmSaldoReset[userId]) {
      upd.confirm_saldo_licencias_reset = true;
      delete userPricesConfirmSaldoReset[userId];
    }
    return upd;
  }

  function revertUserPricesUiFromBaseline(userId) {
    const baseline = userPricesBaseline[userId];
    if (!baseline) return;
    userPricesData[userId] = Object.assign({}, userPricesData[userId] || {}, baseline);

    const usdCb = document.querySelector(`input[name="tipo_precio_${userId}"][data-tipo="USD"]`);
    const copCb = document.querySelector(`input[name="tipo_precio_${userId}"][data-tipo="COP"]`);
    if (usdCb) usdCb.checked = baseline.tipo_precio === 'USD';
    if (copCb) copCb.checked = baseline.tipo_precio === 'COP';

    const sl = document.getElementById(`soporte_lic_${userId}`);
    if (sl) sl.checked = !!baseline.soporte_licencias;
    const pd = document.getElementById(`puede_deuda_${userId}`);
    if (pd) pd.checked = !!baseline.puede_tener_deuda;
    const ra = document.getElementById(`recarga_auto_${userId}`);
    if (ra) ra.checked = !!baseline.recarga_automatica;
    const pv = document.getElementById(`proveedor_${userId}`);
    if (pv) pv.checked = !!baseline.proveedor;
    const rd = document.getElementById(`reserva_otrodia_${userId}`);
    if (rd) rd.checked = !!baseline.reserva_otro_dia;

    let tp = null;
    if (baseline.tipo_precio) tp = String(baseline.tipo_precio).toLowerCase();
    const debtBtn = document.getElementById(`debt_limit_btn_${userId}`);
    if (debtBtn) syncUserDebtLimitButton(debtBtn, userId, userPricesData[userId], tp);
    syncUserProveedorEditButton(
      document.getElementById(`proveedor_edit_btn_${userId}`),
      userPricesData[userId]
    );
    syncUserReservaOtroDiaEditButton(
      document.getElementById(`reserva_otrodia_edit_btn_${userId}`),
      userPricesData[userId]
    );
    syncUserProductosAsociadosEditLink(userId, userPricesData[userId]);
  }

  function saveUserPricesRow(userId) {
    if (!userId || !userPricesData[userId]) return Promise.resolve();
    if (!userPricesRowHasChanges(userId)) return Promise.resolve();

    if (userPricesSaveInFlight[userId]) {
      return userPricesSaveInFlight[userId].finally(function () {
        if (userPricesRowHasChanges(userId)) {
          return saveUserPricesRow(userId);
        }
      });
    }

    const update = buildUserPricesUpdate(userId, userPricesData[userId]);
    showUserPricesStatus('Guardando cambios…', 'text-info');

    const req = fetch('/admin/update_user_prices_ajax', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': getCsrfToken()
      },
      body: JSON.stringify({ updates: [update] })
    })
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        if (
          data.status === 'ok' &&
          Array.isArray(data.needs_confirmation) &&
          data.needs_confirmation.length > 0
        ) {
          const nc = data.needs_confirmation[0];
          const saldoNum = Number(nc.saldo) || 0;
          const kindTxt = saldoNum > 0 ? 'una deuda' : 'un saldo a favor';
          const oldCur = nc.old_tipo || 'la moneda anterior';
          const msg =
            'El usuario "' + (nc.username || userId) + '" tiene ' + kindTxt +
            ' en cuenta Licencias de $' + formatMoneyAmount(Math.abs(saldoNum)) +
            ' ' + oldCur + '.\n\n' +
            'Al cambiar el tipo de precio a ' + (nc.new_tipo || '—') +
            ' este saldo DESAPARECERÁ (quedará en 0), porque está expresado ' +
            'en la moneda anterior.\n\n¿Aceptar y continuar?';
          if (window.confirm(msg)) {
            userPricesConfirmSaldoReset[userId] = true;
            showUserPricesStatus('Aplicando cambio…', 'text-info');
            // Diferido: reintentar dentro del mismo then bloquearía la promesa en curso.
            setTimeout(function () {
              saveUserPricesRow(userId);
            }, 0);
            return;
          }
          revertUserPricesUiFromBaseline(userId);
          showUserPricesStatus('Cambio de tipo de precio cancelado', 'text-warning');
          return;
        }
        if (data.status === 'ok' && (data.updated_count || 0) > 0) {
          userPricesBaseline[userId] = userPricesSnapshotFromData(userPricesData[userId]);
          const u = allUsersForPrices.find(function (x) {
            return String(x.id) === String(userId);
          });
          if (u) {
            Object.assign(u, userPricesBaseline[userId]);
          }
          showUserPricesStatus('Cambios guardados', 'text-success');
          return;
        }
        if (data.status === 'ok') {
          revertUserPricesUiFromBaseline(userId);
          showUserPricesStatus(
            data.message || 'No se pudo guardar el cambio',
            'text-warning'
          );
          return;
        }
        revertUserPricesUiFromBaseline(userId);
        showUserPricesStatus(data.message || 'Error al guardar cambios', 'text-danger');
        throw new Error(data.message || 'save failed');
      })
      .catch(function (err) {
        if (err && err.message === 'save failed') return;
        revertUserPricesUiFromBaseline(userId);
        showUserPricesStatus('Error al guardar cambios', 'text-danger');
      })
      .finally(function () {
        delete userPricesSaveInFlight[userId];
        if (userPricesStatusHideTimer) clearTimeout(userPricesStatusHideTimer);
        userPricesStatusHideTimer = setTimeout(function () {
          showUserPricesStatus('', '');
        }, 2500);
      });

    userPricesSaveInFlight[userId] = req;
    return req;
  }

  function rebuildUserPricesBaselineFromUsers(users) {
    userPricesBaseline = {};
    (users || []).forEach(function (user) {
      userPricesBaseline[user.id] = userPricesSnapshotFromUser(user);
    });
  }

  // Cargar usuarios para la tabla de precios
  function loadUsersForPrices() {
    if (!userPricesTableBody) return;

    fetchAllUsers(false)
    .then(users => {
      allUsersForPrices = users;
      userPricesData = {};
      rebuildUserPricesBaselineFromUsers(allUsersForPrices);
      filterUsersForPrices();
    })
    .catch(err => {
      console.error('Error:', err);
      while (userPricesTableBody.firstChild) {
        userPricesTableBody.removeChild(userPricesTableBody.firstChild);
      }
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 4;
      td.className = 'text-center text-danger';
      td.textContent = 'Error al cargar usuarios';
      tr.appendChild(td);
      userPricesTableBody.appendChild(tr);
    });
  }
  
  // Filtrar usuarios por búsqueda
  function filterUsersForPrices() {
    if (!searchUserPricesInput) {
      filteredUsersForPrices = allUsersForPrices;
      renderUserPricesTable(filteredUsersForPrices);
      return;
    }
    
    const query = searchUserPricesInput.value.trim().toLowerCase();
    
    if (query === '') {
      filteredUsersForPrices = allUsersForPrices;
      if (clearUserPricesSearchBtn) {
        clearUserPricesSearchBtn.classList.remove('show');
      }
    } else {
      filteredUsersForPrices = allUsersForPrices.filter(user => 
        user.username.toLowerCase().includes(query)
      );
      if (clearUserPricesSearchBtn) {
        clearUserPricesSearchBtn.classList.add('show');
      }
    }
    
    renderUserPricesTable(filteredUsersForPrices);
  }
  
  // Renderizar tabla de precios por usuario
  function renderUserPricesTable(users) {
    if (!userPricesTableBody) return;
    const list = users || [];
    const per = showPermPricesCount ? showPermPricesCount.value : 'all';
    const sliced = permPageSlice(list, permPricesPage, per);
    permPricesPage = sliced.page;
    if (!list.length) {
      userPricesTableBody.replaceChildren(
        emptyPermRow(4, 'No hay usuarios', 'text-center text-secondary')
      );
      paintPermPagination(permPricesPagination, null);
      syncPermSearches();
      return;
    }
    const fragment = document.createDocumentFragment();
    sliced.rows.forEach(function (user) {
      fragment.appendChild(buildUserPriceRow(user));
    });
    userPricesTableBody.replaceChildren(fragment);
    bindUserPriceControls();
    paintPermPagination(permPricesPagination, sliced.pagination, function (page) {
      permPricesPage = page;
      renderUserPricesTable(filteredUsersForPrices);
    });
    syncPermSearches();
  }

  function buildUserPriceRow(user) {
      const userId = user.id;
      // Cargar datos de precios desde el usuario si existen, sino usar valores por defecto
      const userData = userPricesData[userId] || {
        tipo_precio: user.tipo_precio || null,
        soporte_licencias: !!user.soporte_licencias,
        puede_tener_deuda: !!user.puede_tener_deuda,
        recarga_automatica: !!user.recarga_automatica,
        proveedor: !!user.proveedor,
        reserva_otro_dia: !!user.reserva_otro_dia,
        limite_deuda_usd:
          user.limite_deuda_usd != null && user.limite_deuda_usd !== ''
            ? Number(user.limite_deuda_usd)
            : null,
        limite_deuda_cop:
          user.limite_deuda_cop != null && user.limite_deuda_cop !== ''
            ? Number(user.limite_deuda_cop)
            : null
      };
      
      const tr = document.createElement('tr');
      tr.setAttribute('data-user-id', userId);
      
      // Usuario
      const tdUsuario = document.createElement('td');
      tdUsuario.className = 'edit-role-product-cell';
      tdUsuario.textContent = user.username;
      if (user.global_role_id && user.global_role_name) {
        const roleTag = document.createElement('span');
        roleTag.className = 'user-role-tag';
        roleTag.textContent = '-' + user.global_role_name;
        tdUsuario.appendChild(roleTag);
      }
      tr.appendChild(tdUsuario);
      
      // Tipo Precio (USD/COP checkboxes) - Vertical
      const tdTipoPrecio = document.createElement('td');
      tdTipoPrecio.className = 'text-center';
      
      const tipoPrecioContainer = document.createElement('div');
      tipoPrecioContainer.className = 'user-prices-tipo-stack';
      
      // Contenedor para USD (checkbox + label juntos sin espacio) - Arriba
      const usdContainer = document.createElement('div');
      usdContainer.className = 'user-prices-tipo-row';
      
      const usdCheckbox = document.createElement('input');
      usdCheckbox.type = 'checkbox';
      usdCheckbox.id = `tipo_usd_${userId}`;
      usdCheckbox.name = `tipo_precio_${userId}`;
      usdCheckbox.value = 'USD';
      usdCheckbox.checked = userData.tipo_precio === 'USD';
      usdCheckbox.className = 'user-price-type-checkbox';
      usdCheckbox.setAttribute('data-user-id', userId);
      usdCheckbox.setAttribute('data-tipo', 'USD');
      
      const usdLabel = document.createElement('label');
      usdLabel.setAttribute('for', `tipo_usd_${userId}`);
      usdLabel.textContent = 'USD';
      usdLabel.className = 'user-price-label';
      usdLabel.style.setProperty('cursor', 'pointer');
      
      usdContainer.appendChild(usdCheckbox);
      usdContainer.appendChild(usdLabel);
      
      // Contenedor para COP (checkbox + label juntos sin espacio) - Abajo
      const copContainer = document.createElement('div');
      copContainer.className = 'user-prices-tipo-row';
      
      const copCheckbox = document.createElement('input');
      copCheckbox.type = 'checkbox';
      copCheckbox.id = `tipo_cop_${userId}`;
      copCheckbox.name = `tipo_precio_${userId}`;
      copCheckbox.value = 'COP';
      copCheckbox.checked = userData.tipo_precio === 'COP';
      copCheckbox.className = 'user-price-type-checkbox';
      copCheckbox.setAttribute('data-user-id', userId);
      copCheckbox.setAttribute('data-tipo', 'COP');
      
      const copLabel = document.createElement('label');
      copLabel.setAttribute('for', `tipo_cop_${userId}`);
      copLabel.textContent = (window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP';
      copLabel.className = 'user-price-label';
      copLabel.style.setProperty('cursor', 'pointer');
      
      copContainer.appendChild(copCheckbox);
      copContainer.appendChild(copLabel);

      const soporteContainer = document.createElement('div');
      soporteContainer.className = 'user-prices-tipo-row';

      const soporteCheckbox = document.createElement('input');
      soporteCheckbox.type = 'checkbox';
      soporteCheckbox.id = `soporte_lic_${userId}`;
      soporteCheckbox.name = `soporte_licencias_${userId}`;
      soporteCheckbox.className = 'user-soporte-licencias-checkbox';
      soporteCheckbox.checked = !!userData.soporte_licencias;
      soporteCheckbox.setAttribute('data-user-id', userId);

      const soporteLabel = document.createElement('label');
      soporteLabel.setAttribute('for', `soporte_lic_${userId}`);
      soporteLabel.textContent = 'Soporte licencias';
      soporteLabel.className = 'user-price-label';
      soporteLabel.style.setProperty('cursor', 'pointer');

      soporteContainer.appendChild(soporteCheckbox);
      soporteContainer.appendChild(soporteLabel);

      const autoRecargaContainer = document.createElement('div');
      autoRecargaContainer.className = 'user-prices-tipo-row';

      const autoRecargaCheckbox = document.createElement('input');
      autoRecargaCheckbox.type = 'checkbox';
      autoRecargaCheckbox.id = `recarga_auto_${userId}`;
      autoRecargaCheckbox.name = `recarga_automatica_${userId}`;
      autoRecargaCheckbox.className = 'user-recarga-automatica-checkbox';
      autoRecargaCheckbox.checked = !!userData.recarga_automatica;
      autoRecargaCheckbox.setAttribute('data-user-id', userId);

      const autoRecargaLabel = document.createElement('label');
      autoRecargaLabel.setAttribute('for', `recarga_auto_${userId}`);
      autoRecargaLabel.textContent = 'Recarga en automático';
      autoRecargaLabel.className = 'user-price-label';
      autoRecargaLabel.style.setProperty('cursor', 'pointer');
      autoRecargaLabel.setAttribute(
        'title',
        'Al subir comprobante se acredita el saldo al instante; tú revisas después.'
      );

      autoRecargaContainer.appendChild(autoRecargaCheckbox);
      autoRecargaContainer.appendChild(autoRecargaLabel);

      const proveedorContainer = document.createElement('div');
      proveedorContainer.className = 'user-prices-tipo-row user-proveedor-row';

      const proveedorCheckbox = document.createElement('input');
      proveedorCheckbox.type = 'checkbox';
      proveedorCheckbox.id = `proveedor_${userId}`;
      proveedorCheckbox.name = `proveedor_${userId}`;
      proveedorCheckbox.className = 'user-proveedor-checkbox';
      proveedorCheckbox.checked = !!userData.proveedor;
      proveedorCheckbox.setAttribute('data-user-id', userId);

      const proveedorLabel = document.createElement('label');
      proveedorLabel.setAttribute('for', `proveedor_${userId}`);
      proveedorLabel.textContent = 'Proveedor';
      proveedorLabel.className = 'user-price-label';
      proveedorLabel.style.setProperty('cursor', 'pointer');

      const proveedorEditBtn = document.createElement('button');
      proveedorEditBtn.type = 'button';
      proveedorEditBtn.id = `proveedor_edit_btn_${userId}`;
      proveedorEditBtn.name = `proveedor_edit_btn_${userId}`;
      proveedorEditBtn.className = 'user-proveedor-edit-btn open-proveedor-modal';
      proveedorEditBtn.setAttribute('data-user-id', String(userId));
      proveedorEditBtn.setAttribute('data-username', user.username);
      proveedorEditBtn.setAttribute('aria-label', 'Editar configuración de proveedor');
      proveedorEditBtn.innerHTML = '<i class="fas fa-edit" aria-hidden="true"></i>';
      proveedorEditBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        openUserProveedorModal(userId, user.username);
      });
      syncUserProveedorEditButton(proveedorEditBtn, userData);

      proveedorContainer.appendChild(proveedorCheckbox);
      proveedorContainer.appendChild(proveedorLabel);
      proveedorContainer.appendChild(proveedorEditBtn);

      const reservaOtroDiaContainer = document.createElement('div');
      reservaOtroDiaContainer.className = 'user-prices-tipo-row user-proveedor-row user-reserva-otrodia-row';

      const reservaOtroDiaCheckbox = document.createElement('input');
      reservaOtroDiaCheckbox.type = 'checkbox';
      reservaOtroDiaCheckbox.id = `reserva_otrodia_${userId}`;
      reservaOtroDiaCheckbox.name = `reserva_otrodia_${userId}`;
      reservaOtroDiaCheckbox.className = 'user-reserva-otrodia-checkbox';
      reservaOtroDiaCheckbox.checked = !!userData.reserva_otro_dia;
      reservaOtroDiaCheckbox.setAttribute('data-user-id', userId);

      const reservaOtroDiaLabel = document.createElement('label');
      reservaOtroDiaLabel.setAttribute('for', `reserva_otrodia_${userId}`);
      reservaOtroDiaLabel.textContent = 'Reservar otro día';
      reservaOtroDiaLabel.className = 'user-price-label';
      reservaOtroDiaLabel.style.setProperty('cursor', 'pointer');
      reservaOtroDiaLabel.setAttribute(
        'title',
        'Permite programar compras para el día siguiente; se procesan al cerrar el día.'
      );

      const reservaOtroDiaEditBtn = document.createElement('button');
      reservaOtroDiaEditBtn.type = 'button';
      reservaOtroDiaEditBtn.id = `reserva_otrodia_edit_btn_${userId}`;
      reservaOtroDiaEditBtn.name = `reserva_otrodia_edit_btn_${userId}`;
      reservaOtroDiaEditBtn.className = 'user-proveedor-edit-btn open-reserva-otrodia-modal';
      reservaOtroDiaEditBtn.setAttribute('data-user-id', String(userId));
      reservaOtroDiaEditBtn.setAttribute('data-username', user.username);
      reservaOtroDiaEditBtn.setAttribute('aria-label', 'Editar productos y límites de reservar otro día');
      reservaOtroDiaEditBtn.innerHTML = '<i class="fas fa-edit" aria-hidden="true"></i>';
      reservaOtroDiaEditBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        openUserReservaOtroDiaModal(userId, user.username);
      });
      syncUserReservaOtroDiaEditButton(reservaOtroDiaEditBtn, userData);

      reservaOtroDiaContainer.appendChild(reservaOtroDiaCheckbox);
      reservaOtroDiaContainer.appendChild(reservaOtroDiaLabel);
      reservaOtroDiaContainer.appendChild(reservaOtroDiaEditBtn);

      // USD y COP en la misma línea.
      const usdCopRow = document.createElement('div');
      usdCopRow.className = 'user-prices-tipo-row user-prices-usdcop-row';
      usdCopRow.appendChild(usdContainer);
      usdCopRow.appendChild(copContainer);

      let tipoPrecioSaldo = null;
      if (userData.tipo_precio) {
        tipoPrecioSaldo = userData.tipo_precio.toLowerCase();
      }
      if (tipoPrecioSaldo === 'usd' || tipoPrecioSaldo === 'cop') {
      const saldoBlock = document.createElement('div');
      saldoBlock.className = 'user-tipo-saldo';
      const saldoLine = document.createElement('div');
      saldoLine.className = 'user-tipo-saldo-line';
      const saldoText = document.createElement('span');
      saldoText.className = 'user-saldo-principal';
      if (tipoPrecioSaldo === 'usd') {
        saldoText.textContent = `${formatMoneyAmount(user.saldo_usd || 0)} USD`;
      } else {
        saldoText.textContent = `${formatMoneyAmount(user.saldo_cop || 0)} ${((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP')}`;
      }
      saldoLine.appendChild(saldoText);
      {
        const addBalBtn = document.createElement('button');
        addBalBtn.type = 'button';
        addBalBtn.id = `balance_add_${userId}`;
        addBalBtn.name = `balance_add_${userId}`;
        addBalBtn.className = 'action-btn action-btn-icon action-green-balance open-balance-modal';
        addBalBtn.setAttribute('title', 'Añadir saldo');
        addBalBtn.setAttribute('data-balance-mode', 'add');
        addBalBtn.setAttribute('data-username', user.username);
        addBalBtn.setAttribute('data-tipo-precio', tipoPrecioSaldo);
        addBalBtn.setAttribute('data-user-id', String(userId));
        addBalBtn.innerHTML = '<i class="fas fa-plus"></i>';
        const subBalBtn = document.createElement('button');
        subBalBtn.type = 'button';
        subBalBtn.id = `balance_sub_${userId}`;
        subBalBtn.name = `balance_sub_${userId}`;
        subBalBtn.className = 'action-btn action-btn-icon action-amber-balance open-balance-modal';
        subBalBtn.setAttribute('title', 'Descontar saldo');
        subBalBtn.setAttribute('data-balance-mode', 'subtract');
        subBalBtn.setAttribute('data-username', user.username);
        subBalBtn.setAttribute('data-tipo-precio', tipoPrecioSaldo);
        subBalBtn.setAttribute('data-user-id', String(userId));
        subBalBtn.innerHTML = '<i class="fas fa-minus"></i>';
        saldoLine.appendChild(addBalBtn);
        saldoLine.appendChild(subBalBtn);
      }
      saldoBlock.appendChild(saldoLine);
      syncSaldoInactivoLine(saldoBlock, tipoPrecioSaldo, user.saldo_usd, user.saldo_cop);
      tipoPrecioContainer.appendChild(saldoBlock);
      }
      tipoPrecioContainer.appendChild(usdCopRow);
      tipoPrecioContainer.appendChild(soporteContainer);
      tipoPrecioContainer.appendChild(autoRecargaContainer);
      tipoPrecioContainer.appendChild(proveedorContainer);
      tipoPrecioContainer.appendChild(reservaOtroDiaContainer);
      tdTipoPrecio.appendChild(tipoPrecioContainer);
      tr.appendChild(tdTipoPrecio);

      const tdRoles = document.createElement('td');
      tdRoles.className = 'text-center';
      const rolesStack = document.createElement('div');
      rolesStack.className = 'user-roles-stack';
      appendRoleChoiceRow(rolesStack, user);
      if (tipoPrecioSaldo === 'usd' || tipoPrecioSaldo === 'cop') {
        const debtLimitBtn = document.createElement('button');
        debtLimitBtn.type = 'button';
        debtLimitBtn.id = `debt_limit_btn_${userId}`;
        debtLimitBtn.name = `debt_limit_btn_${userId}`;
        debtLimitBtn.className = 'user-debt-limit-btn open-debt-limit-modal';
        debtLimitBtn.setAttribute('data-user-id', String(userId));
        debtLimitBtn.setAttribute('data-username', user.username);
        debtLimitBtn.setAttribute('data-tipo-precio', tipoPrecioSaldo);
        syncUserDebtLimitButton(debtLimitBtn, userId, userData, tipoPrecioSaldo);
        rolesStack.appendChild(debtLimitBtn);
      }
      const productosAsociadosEditLink = document.createElement('button');
      productosAsociadosEditLink.type = 'button';
      productosAsociadosEditLink.id = `productos_asociados_edit_${userId}`;
      productosAsociadosEditLink.className = 'btn-panel btn-blue open-user-products-btn';
      productosAsociadosEditLink.textContent = 'Productos asociados';
      productosAsociadosEditLink.setAttribute('data-user-id', String(userId));
      productosAsociadosEditLink.setAttribute('data-username', user.username || '');
      productosAsociadosEditLink.setAttribute('aria-label', 'Editar productos asociados del usuario');
      if (userData.tipo_precio) {
        productosAsociadosEditLink.setAttribute('title', 'Editar productos asociados');
      } else {
        productosAsociadosEditLink.classList.add('user-proveedor-edit-btn--disabled');
        productosAsociadosEditLink.setAttribute('title', 'Activa USD o ' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP') + ' para asociar productos');
        productosAsociadosEditLink.setAttribute('aria-disabled', 'true');
        productosAsociadosEditLink.setAttribute('tabindex', '-1');
      }
      rolesStack.appendChild(productosAsociadosEditLink);
      appendRoleToolsRow(rolesStack, user);
      appendRoleSupportRow(rolesStack, user);
      tdRoles.appendChild(rolesStack);
      tr.appendChild(tdRoles);
      appendMergedPermCells(tr, user);
      
      userData.soporte_licencias = !!userData.soporte_licencias;
      userData.puede_tener_deuda = !!userData.puede_tener_deuda;
      userData.recarga_automatica = !!userData.recarga_automatica;
      userData.proveedor = !!userData.proveedor;
      userData.tipo_precio = userData.tipo_precio || null;
      if (userData.limite_deuda_usd == null && user.limite_deuda_usd != null) {
        userData.limite_deuda_usd = Number(user.limite_deuda_usd);
      }
      if (userData.limite_deuda_cop == null && user.limite_deuda_cop != null) {
        userData.limite_deuda_cop = Number(user.limite_deuda_cop);
      }
      // Guardar datos iniciales
      userPricesData[userId] = userData;
      if (user.global_role_id) lockRoleOwnedControls(tr);

      return tr;
  }

  function lockRoleOwnedControls(row) {
    row.querySelectorAll(
      '.user-price-type-checkbox, .user-soporte-licencias-checkbox, .user-recarga-automatica-checkbox, .user-proveedor-checkbox, .user-reserva-otrodia-checkbox'
    ).forEach(function (box) {
      box.disabled = true;
    });
    row.querySelectorAll('.open-user-products-btn, .videos-prod-open-btn, .open-proveedor-modal, .open-reserva-otrodia-modal').forEach(function (button) {
      button.disabled = true;
      button.classList.add('role-locked');
      button.setAttribute('aria-disabled', 'true');
    });
  }

  window.refreshPermUsers = function () {
    fetchAllUsers(true).then(function (users) {
      allUsersForPrices = users;
      filterUsersForPrices();
      if (window.syncEditUserFromServerList) window.syncEditUserFromServerList(users);
    }).catch(function () {});
  };

  function bindUserPriceControls() {
    document.querySelectorAll('.user-price-type-checkbox').forEach(checkbox => {
      checkbox.addEventListener('change', function() {
        const userId = this.getAttribute('data-user-id');
        const tipo = this.getAttribute('data-tipo');
        
        if (this.checked) {
          // Desmarcar el otro checkbox
          const otherCheckbox = document.querySelector(`input[name="tipo_precio_${userId}"][data-tipo="${tipo === 'USD' ? 'COP' : 'USD'}"]`);
          if (otherCheckbox) {
            otherCheckbox.checked = false;
          }
          
          // Actualizar datos
          if (!userPricesData[userId]) {
            const sl = document.getElementById(`soporte_lic_${userId}`);
            const pd = document.getElementById(`puede_deuda_${userId}`);
            const ra = document.getElementById(`recarga_auto_${userId}`);
            const pv = document.getElementById(`proveedor_${userId}`);
            const rd = document.getElementById(`reserva_otrodia_${userId}`);
            userPricesData[userId] = {
              tipo_precio: null,
              soporte_licencias: sl ? !!sl.checked : false,
              puede_tener_deuda: pd ? !!pd.checked : false,
              recarga_automatica: ra ? !!ra.checked : false,
              proveedor: pv ? !!pv.checked : false,
              reserva_otro_dia: rd ? !!rd.checked : false
            };
          }
          userPricesData[userId].tipo_precio = tipo;
        } else {
          // Si se desmarca, establecer a null
          if (userPricesData[userId]) {
            userPricesData[userId].tipo_precio = null;
          }
        }
        const uRow = allUsersForPrices.find(function (u) {
          return String(u.id) === String(userId);
        });
        if (uRow && userPricesData[userId]) {
          uRow.tipo_precio = userPricesData[userId].tipo_precio;
        }
        renderUserPricesTable(filteredUsersForPrices);
        saveUserPricesRow(userId);
      });
    });

    document.querySelectorAll('.user-soporte-licencias-checkbox').forEach(cb => {
      cb.addEventListener('change', function() {
        const userId = this.getAttribute('data-user-id');
        if (!userPricesData[userId]) {
          const pd = document.getElementById(`puede_deuda_${userId}`);
          const ra = document.getElementById(`recarga_auto_${userId}`);
          const pv = document.getElementById(`proveedor_${userId}`);
          const rd = document.getElementById(`reserva_otrodia_${userId}`);
          userPricesData[userId] = {
            tipo_precio: null,
            soporte_licencias: !!this.checked,
            puede_tener_deuda: pd ? !!pd.checked : false,
            recarga_automatica: ra ? !!ra.checked : false,
            proveedor: pv ? !!pv.checked : false,
            reserva_otro_dia: rd ? !!rd.checked : false
          };
        } else {
          userPricesData[userId].soporte_licencias = !!this.checked;
        }
        saveUserPricesRow(userId);
      });
    });

    document.querySelectorAll('.user-puede-deuda-checkbox').forEach(cb => {
      cb.addEventListener('change', function() {
        const userId = this.getAttribute('data-user-id');
        if (!userPricesData[userId]) {
          const sl = document.getElementById(`soporte_lic_${userId}`);
          const ra = document.getElementById(`recarga_auto_${userId}`);
          const pv = document.getElementById(`proveedor_${userId}`);
          const rd = document.getElementById(`reserva_otrodia_${userId}`);
          userPricesData[userId] = {
            tipo_precio: null,
            soporte_licencias: sl ? !!sl.checked : false,
            puede_tener_deuda: !!this.checked,
            recarga_automatica: ra ? !!ra.checked : false,
            proveedor: pv ? !!pv.checked : false,
            reserva_otro_dia: rd ? !!rd.checked : false,
            limite_deuda_usd: null,
            limite_deuda_cop: null
          };
        } else {
          userPricesData[userId].puede_tener_deuda = !!this.checked;
          if (!this.checked) {
            userPricesData[userId].limite_deuda_usd = null;
            userPricesData[userId].limite_deuda_cop = null;
          }
        }
        const debtBtn = document.getElementById(`debt_limit_btn_${userId}`);
        const usdCb = document.querySelector(
          `input[name="tipo_precio_${userId}"][data-tipo="USD"]`
        );
        const copCb = document.querySelector(
          `input[name="tipo_precio_${userId}"][data-tipo="COP"]`
        );
        let tp = null;
        if (usdCb && usdCb.checked) tp = 'usd';
        else if (copCb && copCb.checked) tp = 'cop';
        syncUserDebtLimitButton(debtBtn, userId, userPricesData[userId], tp);
        saveUserPricesRow(userId);
      });
    });

    document.querySelectorAll('.user-recarga-automatica-checkbox').forEach(cb => {
      cb.addEventListener('change', function() {
        const userId = this.getAttribute('data-user-id');
        if (!userPricesData[userId]) {
          const sl = document.getElementById(`soporte_lic_${userId}`);
          const pd = document.getElementById(`puede_deuda_${userId}`);
          const pv = document.getElementById(`proveedor_${userId}`);
          const rd = document.getElementById(`reserva_otrodia_${userId}`);
          userPricesData[userId] = {
            tipo_precio: null,
            soporte_licencias: sl ? !!sl.checked : false,
            puede_tener_deuda: pd ? !!pd.checked : false,
            recarga_automatica: !!this.checked,
            proveedor: pv ? !!pv.checked : false,
            reserva_otro_dia: rd ? !!rd.checked : false
          };
        } else {
          userPricesData[userId].recarga_automatica = !!this.checked;
        }
        saveUserPricesRow(userId);
      });
    });

    document.querySelectorAll('.user-proveedor-checkbox').forEach(cb => {
      cb.addEventListener('change', function() {
        const userId = this.getAttribute('data-user-id');
        if (!userPricesData[userId]) {
          const sl = document.getElementById(`soporte_lic_${userId}`);
          const pd = document.getElementById(`puede_deuda_${userId}`);
          const ra = document.getElementById(`recarga_auto_${userId}`);
          const rd = document.getElementById(`reserva_otrodia_${userId}`);
          userPricesData[userId] = {
            tipo_precio: null,
            soporte_licencias: sl ? !!sl.checked : false,
            puede_tener_deuda: pd ? !!pd.checked : false,
            recarga_automatica: ra ? !!ra.checked : false,
            proveedor: !!this.checked,
            reserva_otro_dia: rd ? !!rd.checked : false
          };
        } else {
          userPricesData[userId].proveedor = !!this.checked;
        }
        const provEditBtn = document.getElementById(`proveedor_edit_btn_${userId}`);
        syncUserProveedorEditButton(provEditBtn, userPricesData[userId]);
        saveUserPricesRow(userId);
      });
    });

    document.querySelectorAll('.user-reserva-otrodia-checkbox').forEach(cb => {
      cb.addEventListener('change', function() {
        const userId = this.getAttribute('data-user-id');
        if (!userPricesData[userId]) {
          const sl = document.getElementById(`soporte_lic_${userId}`);
          const pd = document.getElementById(`puede_deuda_${userId}`);
          const ra = document.getElementById(`recarga_auto_${userId}`);
          const pv = document.getElementById(`proveedor_${userId}`);
          userPricesData[userId] = {
            tipo_precio: null,
            soporte_licencias: sl ? !!sl.checked : false,
            puede_tener_deuda: pd ? !!pd.checked : false,
            recarga_automatica: ra ? !!ra.checked : false,
            proveedor: pv ? !!pv.checked : false,
            reserva_otro_dia: !!this.checked
          };
        } else {
          userPricesData[userId].reserva_otro_dia = !!this.checked;
        }
        const rdEditBtn = document.getElementById(`reserva_otrodia_edit_btn_${userId}`);
        syncUserReservaOtroDiaEditButton(rdEditBtn, userPricesData[userId]);
        saveUserPricesRow(userId);
      });
    });
  }
  
  function showUserPricesStatus(message, className) {
    if (saveUserPricesStatus) {
      saveUserPricesStatus.textContent = message || '';
      saveUserPricesStatus.className = 'mt-1 text-center' + (className ? ' ' + className : '');
    }
  }
  
  // Búsqueda automática para precios por usuario
  if (searchUserPricesInput) {
    let searchUserPricesTimeout = null;
    
    // Función para mostrar/ocultar botón de limpiar
    function updateClearUserPricesButton() {
      if (clearUserPricesSearchBtn) {
        if (searchUserPricesInput.value.trim().length > 0) {
          clearUserPricesSearchBtn.classList.add('show');
        } else {
          clearUserPricesSearchBtn.classList.remove('show');
        }
      }
    }
    
    // Función para limpiar búsqueda
    function clearUserPricesSearch() {
      searchUserPricesInput.value = '';
      permPricesPage = 1;
      filterUsersForPrices();
      updateClearUserPricesButton();
    }
    
    // Event listener para búsqueda automática
    searchUserPricesInput.addEventListener('input', function() {
      updateClearUserPricesButton();
      clearTimeout(searchUserPricesTimeout);
      searchUserPricesTimeout = setTimeout(() => {
        permPricesPage = 1;
        filterUsersForPrices();
      }, 200);
    });
    
    // Click en el botón X para limpiar
    if (clearUserPricesSearchBtn) {
      clearUserPricesSearchBtn.addEventListener('click', function(e) {
        e.preventDefault();
        clearUserPricesSearch();
      });
    }
    
    // Inicializar estado del botón
    updateClearUserPricesButton();
  }
  
  // Inicializar tabla de precios por usuario
  if (userPricesTableBody) {
    /* Se carga al abrir la sección, no al entrar a la página. */
  }
  
  // Modal para añadir saldo
  const balanceModalOverlay = document.getElementById('balance-modal-overlay');
  const balanceModal = balanceModalOverlay ? balanceModalOverlay.querySelector('.modal-balance-content') : null;
  const modalUsernameInput = document.getElementById('modal-username');
  const modalBalanceUsdInput = document.getElementById('modal-balance-usd');
  const modalBalanceCopInput = document.getElementById('modal-balance-cop');
  const modalGroupUsd = document.getElementById('modal-group-usd');
  const modalGroupCop = document.getElementById('modal-group-cop');
  const modalBalanceForm = document.getElementById('modal-balance-form');
  const closeBalanceModalBtns = document.querySelectorAll('.close-balance-modal');
  const balanceModalTitle = document.getElementById('balance-modal-title');
  const balanceModalCurrentEl = document.getElementById('balance-modal-current');
  const modalBalanceSubmitBtn = document.getElementById('modal-balance-submit');
  let currentBalanceModalMode = 'add';

  function setBalanceModalUi(mode, ctx) {
    currentBalanceModalMode = mode === 'subtract' ? 'subtract' : 'add';
    const isSub = currentBalanceModalMode === 'subtract';
    const tp = ctx && ctx.tipoPrecio
      ? String(ctx.tipoPrecio).toLowerCase()
      : null;
    if (balanceModalTitle) {
      balanceModalTitle.textContent = isSub ? 'Descontar saldo' : 'Añadir saldo';
    }
    if (modalBalanceSubmitBtn) {
      modalBalanceSubmitBtn.textContent = isSub ? 'Descontar saldo' : 'Añadir saldo';
    }
    if (balanceModalCurrentEl) {
      const c = ctx || {};
      if (tp === 'usd') {
        balanceModalCurrentEl.textContent = `Saldo actual: ${formatMoneyAmount(c.saldoUsd)} USD`;
      } else if (tp === 'cop') {
        balanceModalCurrentEl.textContent = `Saldo actual: ${formatMoneyAmount(c.saldoCop)} ${((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP')}`;
      } else {
        balanceModalCurrentEl.textContent = '';
      }
    }
    if (modalBalanceUsdInput) {
      modalBalanceUsdInput.removeAttribute('max');
      modalBalanceUsdInput.placeholder = isSub
        ? 'Monto a descontar (puede quedar en negativo)'
        : 'Monto (negativo = deuda)';
    }
    if (modalBalanceCopInput) {
      modalBalanceCopInput.removeAttribute('max');
      modalBalanceCopInput.placeholder = isSub
        ? 'Monto a descontar (puede quedar en negativo)'
        : 'Monto (negativo = deuda)';
    }
  }

  // Abrir modal al hacer clic en + / −
  document.addEventListener('click', function(e) {
    const btn = e.target.closest('.open-balance-modal');
    if (!btn) return;
    e.preventDefault();
    const username = btn.getAttribute('data-username');
    const tipoPrecio = btn.getAttribute('data-tipo-precio');
    const mode = btn.getAttribute('data-balance-mode') || 'add';
    const uid = btn.getAttribute('data-user-id');
    const userRow = uid != null ? allUsersForPrices.find(u => String(u.id) === String(uid)) : null;

    if (balanceModalOverlay && balanceModal && modalUsernameInput) {
      balanceModalOverlay.classList.remove('d-none');
      modalUsernameInput.value = username;
      if (modalBalanceUsdInput) modalBalanceUsdInput.value = '';
      if (modalBalanceCopInput) modalBalanceCopInput.value = '';
      setBalanceModalUi(mode, userRow ? {
        tipoPrecio,
        saldoUsd: userRow.saldo_usd,
        saldoCop: userRow.saldo_cop
      } : { tipoPrecio });

      // Mostrar/ocultar campos según tipo de precio
      if (tipoPrecio === 'usd') {
        if (modalGroupUsd) modalGroupUsd.classList.remove('d-none');
        if (modalGroupCop) modalGroupCop.classList.add('d-none');
      } else if (tipoPrecio === 'cop') {
        if (modalGroupUsd) modalGroupUsd.classList.add('d-none');
        if (modalGroupCop) modalGroupCop.classList.remove('d-none');
      } else {
        if (modalGroupUsd) modalGroupUsd.classList.remove('d-none');
        if (modalGroupCop) modalGroupCop.classList.remove('d-none');
      }
    }
  });
  
  // Cerrar modal
  function closeBalanceModal() {
    if (balanceModalOverlay) {
      balanceModalOverlay.classList.add('d-none');
    }
  }
  
  closeBalanceModalBtns.forEach(btn => {
    btn.addEventListener('click', closeBalanceModal);
  });
  
  if (balanceModalOverlay) {
    balanceModalOverlay.addEventListener('click', function(e) {
      if (e.target === balanceModalOverlay) {
        closeBalanceModal();
      }
    });
  }
  
  // Enviar formulario de añadir saldo
  if (modalBalanceForm) {
    modalBalanceForm.addEventListener('submit', function(e) {
      e.preventDefault();
      const username = modalUsernameInput ? modalUsernameInput.value.trim() : '';
      const user = allUsersForPrices.find(u => u.username === username);
      let amountUsd = modalBalanceUsdInput ? modalBalanceUsdInput.value.trim() : '';
      let amountCop = modalBalanceCopInput ? modalBalanceCopInput.value.trim() : '';
      
      if (user) {
        const tipoPrecio = (userPricesData[user.id]?.tipo_precio ? userPricesData[user.id].tipo_precio.toLowerCase() : null);
        if (tipoPrecio === 'usd') {
          amountCop = '';
        } else if (tipoPrecio === 'cop') {
          amountUsd = '';
        }
      }
      
      const parsedUsd = amountUsd !== '' ? Number(String(amountUsd).replace(',', '.')) : 0;
      const parsedCop = amountCop !== '' ? Number(String(amountCop).replace(',', '.')) : 0;
      if (!user || (amountUsd === '' && amountCop === '') || (!Number.isFinite(parsedUsd) || !Number.isFinite(parsedCop))) {
        alert('Debes seleccionar un usuario y un monto numérico válido.');
        return;
      }
      if (parsedUsd === 0 && parsedCop === 0) {
        alert('El monto no puede ser cero.');
        return;
      }

      const subtract = currentBalanceModalMode === 'subtract';
      if (subtract && parsedUsd <= 0 && parsedCop <= 0) {
        alert('Al descontar, indica un monto mayor que cero.');
        return;
      }

      const balanceReq = fetch('/tienda/admin/pagos/add_balance', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': getCsrfToken(),
        },
        body: JSON.stringify({
          username: user.username,
          amount_usd: subtract ? Math.abs(parsedUsd) : parsedUsd,
          amount_cop: subtract ? Math.abs(parsedCop) : parsedCop,
          subtract: subtract,
        }),
      }).then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) {
            const err = new Error((data && (data.message || data.error)) || 'Error HTTP ' + res.status);
            err.status = res.status;
            err.data = data;
            throw err;
          }
          return data;
        });
      });

      balanceReq
      .then(data => {
        if (data.success) {
          const userIndex = allUsersForPrices.findIndex(u => u.id === user.id);
          if (userIndex !== -1) {
            allUsersForPrices[userIndex].saldo_usd = data.new_saldo_usd;
            allUsersForPrices[userIndex].saldo_cop = data.new_saldo_cop;
          }
          const userRow = userPricesTableBody.querySelector(`tr[data-user-id="${user.id}"]`);
          if (userRow) {
            const saldoWrap = userRow.querySelector('.user-tipo-saldo');
            const tipoPrecio = (userPricesData[user.id]?.tipo_precio ? userPricesData[user.id].tipo_precio.toLowerCase() : null);
            const main = saldoWrap && saldoWrap.querySelector('.user-saldo-principal');
            if (main) {
              if (tipoPrecio === 'usd') {
                main.textContent = `${formatMoneyAmount(data.new_saldo_usd)} USD`;
              } else if (tipoPrecio === 'cop') {
                main.textContent = `${formatMoneyAmount(data.new_saldo_cop)} ${((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP')}`;
              } else {
                main.textContent = '-';
              }
            }
            if (saldoWrap && tipoPrecio) {
              syncSaldoInactivoLine(saldoWrap, tipoPrecio, data.new_saldo_usd, data.new_saldo_cop);
            }
          }
          modalBalanceForm.reset();
          closeBalanceModal();
        } else {
          alert(data.error || (subtract ? 'Error al descontar saldo' : 'Error al añadir saldo'));
        }
      })
      .catch(() => alert('Error de red o servidor.'));
    });
  }

  // Modal límite de deuda
  const debtLimitModalOverlay = document.getElementById('debt-limit-modal-overlay');
  const modalDebtLimitForm = document.getElementById('modal-debt-limit-form');
  const modalDebtLimitUserId = document.getElementById('modal-debt-limit-user-id');
  const modalDebtLimitCurrency = document.getElementById('modal-debt-limit-currency');
  const modalDebtLimitAmount = document.getElementById('modal-debt-limit-amount');
  const debtLimitModalUserEl = document.getElementById('debt-limit-modal-user');
  const debtLimitModalLabel = document.getElementById('modal-debt-limit-label');
  const closeDebtLimitModalBtns = document.querySelectorAll('.close-debt-limit-modal');

  function closeDebtLimitModal() {
    if (debtLimitModalOverlay) debtLimitModalOverlay.classList.add('d-none');
  }

  closeDebtLimitModalBtns.forEach(function (btn) {
    btn.addEventListener('click', closeDebtLimitModal);
  });

  if (debtLimitModalOverlay) {
    debtLimitModalOverlay.addEventListener('click', function (e) {
      if (e.target === debtLimitModalOverlay) closeDebtLimitModal();
    });
  }

  document.addEventListener('click', function (e) {
    const btn = e.target.closest('.open-debt-limit-modal');
    if (!btn || btn.disabled) return;
    const userId = btn.getAttribute('data-user-id');
    const tp = (btn.getAttribute('data-tipo-precio') || '').toLowerCase();
    const username = btn.getAttribute('data-username') || '';
    if (!userId || (tp !== 'usd' && tp !== 'cop')) return;
    const ud = userPricesData[userId] || {};

    if (modalDebtLimitUserId) modalDebtLimitUserId.value = userId;
    if (modalDebtLimitCurrency) modalDebtLimitCurrency.value = tp.toUpperCase();
    if (debtLimitModalUserEl) {
      debtLimitModalUserEl.textContent = username ? `Usuario: ${username}` : '';
    }
    const curLabel = tp.toUpperCase();
    if (debtLimitModalLabel) {
      debtLimitModalLabel.textContent = `Monto máximo de deuda (${curLabel})`;
    }
    if (modalDebtLimitAmount) {
      modalDebtLimitAmount.step = tp === 'usd' ? '0.01' : '1';
      const lim = debtLimitForUserData(ud, tp);
      // Sin Math.floor: truncaba centavos USD y al guardar sobrescribía el límite real.
      modalDebtLimitAmount.value = lim != null ? formatMoneyAmount(lim) : '';
    }
    if (debtLimitModalOverlay) debtLimitModalOverlay.classList.remove('d-none');
  });

  if (modalDebtLimitForm) {
    modalDebtLimitForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const userId = modalDebtLimitUserId ? modalDebtLimitUserId.value : '';
      const currency = modalDebtLimitCurrency ? modalDebtLimitCurrency.value : '';
      const raw = modalDebtLimitAmount ? modalDebtLimitAmount.value.trim() : '';
      if (!userId || !currency) return;

      const payload = {
        user_id: parseInt(userId, 10),
        currency: currency,
        limite_deuda: raw === '' ? null : raw
      };

      fetch('/admin/update_user_debt_limit_ajax', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': getCsrfToken()
        },
        body: JSON.stringify(payload)
      })
        .then(function (r) {
          return r.json();
        })
        .then(function (data) {
          if (data.status !== 'ok') {
            alert(data.message || 'No se pudo guardar el límite.');
            return;
          }
          if (!userPricesData[userId]) {
            userPricesData[userId] = { puede_tener_deuda: true };
          }
          userPricesData[userId].limite_deuda_usd =
            data.limite_deuda_usd != null ? Number(data.limite_deuda_usd) : null;
          userPricesData[userId].limite_deuda_cop =
            data.limite_deuda_cop != null ? Number(data.limite_deuda_cop) : null;

          const uRow = allUsersForPrices.find(function (u) {
            return String(u.id) === String(userId);
          });
          if (uRow) {
            uRow.limite_deuda_usd = userPricesData[userId].limite_deuda_usd;
            uRow.limite_deuda_cop = userPricesData[userId].limite_deuda_cop;
          }

          const debtBtn = document.getElementById(`debt_limit_btn_${userId}`);
          const tp = currency.toLowerCase();
          syncUserDebtLimitButton(debtBtn, userId, userPricesData[userId], tp);
          closeDebtLimitModal();
          showUserPricesStatus('Límite de deuda guardado', 'text-success');
        })
        .catch(function () {
          alert('Error de red o servidor.');
        });
    });
  }

  /** SSE admin: actualiza columnas de saldo sin recargar la página (p. ej. recarga acreditada en otra pestaña). */
  const userPricesTipoInfoBtn = document.getElementById('userPricesTipoInfoBtn');
  const userPricesTipoInfoModalOverlay = document.getElementById('user-prices-tipo-info-modal-overlay');
  const closeUserPricesTipoInfoModalBtn = document.getElementById('closeUserPricesTipoInfoModalBtn');
  if (userPricesTipoInfoBtn) {
    userPricesTipoInfoBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openUserPricesTipoInfoModal();
    });
  }
  if (closeUserPricesTipoInfoModalBtn) {
    closeUserPricesTipoInfoModalBtn.addEventListener('click', closeUserPricesTipoInfoModal);
  }
  if (userPricesTipoInfoModalOverlay) {
    userPricesTipoInfoModalOverlay.addEventListener('click', function (e) {
      if (e.target === userPricesTipoInfoModalOverlay) closeUserPricesTipoInfoModal();
    });
  }

  const userProveedorModalOverlay = document.getElementById('user-proveedor-modal-overlay');
  const closeUserProveedorModalBtn = document.getElementById('closeUserProveedorModalBtn');
  const userProveedorInfoBtn = document.getElementById('userProveedorInfoBtn');
  const userProveedorInfoModalOverlay = document.getElementById('user-proveedor-info-modal-overlay');
  const closeUserProveedorInfoModalBtn = document.getElementById('closeUserProveedorInfoModalBtn');
  if (userProveedorInfoBtn) {
    userProveedorInfoBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openUserProveedorInfoModal();
    });
  }
  if (closeUserProveedorInfoModalBtn) {
    closeUserProveedorInfoModalBtn.addEventListener('click', closeUserProveedorInfoModal);
  }
  if (userProveedorInfoModalOverlay) {
    userProveedorInfoModalOverlay.addEventListener('click', function (e) {
      if (e.target === userProveedorInfoModalOverlay) closeUserProveedorInfoModal();
    });
  }
  if (closeUserProveedorModalBtn) {
    closeUserProveedorModalBtn.addEventListener('click', closeUserProveedorModal);
  }
  if (userProveedorModalOverlay) {
    userProveedorModalOverlay.addEventListener('click', function (e) {
      if (e.target === userProveedorModalOverlay) closeUserProveedorModal();
    });
  }

  const userReservaOtroDiaModalOverlay = document.getElementById('user-reservaotrodia-modal-overlay');
  const closeUserReservaOtroDiaModalBtn = document.getElementById('closeUserReservaOtroDiaModalBtn');
  const userReservaOtroDiaInfoBtn = document.getElementById('userReservaOtroDiaInfoBtn');
  const userReservaOtroDiaInfoModalOverlay = document.getElementById('user-reservaotrodia-info-modal-overlay');
  const closeUserReservaOtroDiaInfoModalBtn = document.getElementById('closeUserReservaOtroDiaInfoModalBtn');
  if (userReservaOtroDiaInfoBtn) {
    userReservaOtroDiaInfoBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openUserReservaOtroDiaInfoModal();
    });
  }
  if (closeUserReservaOtroDiaInfoModalBtn) {
    closeUserReservaOtroDiaInfoModalBtn.addEventListener('click', closeUserReservaOtroDiaInfoModal);
  }
  if (userReservaOtroDiaInfoModalOverlay) {
    userReservaOtroDiaInfoModalOverlay.addEventListener('click', function (e) {
      if (e.target === userReservaOtroDiaInfoModalOverlay) closeUserReservaOtroDiaInfoModal();
    });
  }
  if (closeUserReservaOtroDiaModalBtn) {
    closeUserReservaOtroDiaModalBtn.addEventListener('click', closeUserReservaOtroDiaModal);
  }
  if (userReservaOtroDiaModalOverlay) {
    userReservaOtroDiaModalOverlay.addEventListener('click', function (e) {
      if (e.target === userReservaOtroDiaModalOverlay) closeUserReservaOtroDiaModal();
    });
  }

  (function bindAdminBalanceRealtime() {
    if (!userPricesTableBody || typeof window.BalanceRechargeRealtime === 'undefined') {
      return;
    }

    var ADMIN_EVENTS_URL = '/tienda/api/admin/balance-recharges/events';
    var adminBalanceRealtimeConn = null;

    function patchUserPricesSaldoRow(user) {
      if (!user || user.id == null) return;
      var row = userPricesTableBody.querySelector('tr[data-user-id="' + user.id + '"]');
      if (!row) return;
      var saldoWrap = row.querySelector('.user-tipo-saldo');
      var tipoPrecio = userPricesData[user.id] && userPricesData[user.id].tipo_precio
        ? String(userPricesData[user.id].tipo_precio).toLowerCase()
        : (user.tipo_precio ? String(user.tipo_precio).toLowerCase() : null);
      var main = saldoWrap && saldoWrap.querySelector('.user-saldo-principal');
      if (main) {
        if (tipoPrecio === 'usd') {
          main.textContent = formatMoneyAmount(user.saldo_usd) + ' USD';
        } else if (tipoPrecio === 'cop') {
          main.textContent = formatMoneyAmount(user.saldo_cop) + ' ' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP');
        } else {
          main.textContent = '-';
        }
      }
      if (saldoWrap && tipoPrecio) {
        syncSaldoInactivoLine(saldoWrap, tipoPrecio, user.saldo_usd, user.saldo_cop);
      }
    }

    function refreshUserPricesSaldos(eventData) {
      var uid =
        eventData && eventData.user_id != null ? Number(eventData.user_id) : NaN;
      if (Number.isFinite(uid)) {
        var singleUrl = '/tienda/api/admin/users/' + uid + '/store-prepaid-saldo';
        permFetchJson(singleUrl)
          .then(function (data) {
            if (!data || !data.success) return;
            var idx = allUsersForPrices.findIndex(function (u) {
              return u && String(u.id) === String(uid);
            });
            if (idx < 0) return;
            allUsersForPrices[idx].saldo_usd = data.saldo_usd;
            allUsersForPrices[idx].saldo_cop = data.saldo_cop;
            if (data.tipo_precio && !userPricesData[uid]) {
              userPricesData[uid] = { tipo_precio: data.tipo_precio };
            }
            patchUserPricesSaldoRow(allUsersForPrices[idx]);
          })
          .catch(function () {
            refreshUserPricesSaldosAll();
          });
        return;
      }
      refreshUserPricesSaldosAll();
    }

    function refreshUserPricesSaldosAll() {
      permFetchJson('/admin/search_users_ajax?query=')
        .then(function (data) {
          if (!data || data.status !== 'ok' || !Array.isArray(data.users)) return;
          var byId = {};
          data.users.forEach(function (u) {
            if (u && u.id != null) byId[u.id] = u;
          });
          allUsersForPrices.forEach(function (u, idx) {
            var fresh = byId[u.id];
            if (!fresh) return;
            allUsersForPrices[idx].saldo_usd = fresh.saldo_usd;
            allUsersForPrices[idx].saldo_cop = fresh.saldo_cop;
            patchUserPricesSaldoRow(allUsersForPrices[idx]);
          });
        })
        .catch(function () {});
    }

    function onAdminBalanceRealtime(eventData) {
      refreshUserPricesSaldos(eventData);
    }

    function connectAdminBalanceStream() {
      if (adminBalanceRealtimeConn) return;
      if (!document.getElementById('userPricesTableBody')) return;
      var pricesTitle = document.querySelector('[data-section-key="precios"]');
      var pricesBody = pricesTitle && pricesTitle.closest('.admin-card')
        ? pricesTitle.closest('.admin-card').querySelector('.perm-section-body')
        : null;
      if (pricesBody && pricesBody.style.display === 'none') return;
      adminBalanceRealtimeConn = window.BalanceRechargeRealtime.connect(
        ADMIN_EVENTS_URL,
        onAdminBalanceRealtime
      );
    }

    function disconnectAdminBalanceStream() {
      if (!adminBalanceRealtimeConn) return;
      adminBalanceRealtimeConn.close();
      adminBalanceRealtimeConn = null;
    }

    connectAdminBalanceStream();
    document.addEventListener('perm-section-opened', function (ev) {
      if (ev.detail && ev.detail.key === 'precios') connectAdminBalanceStream();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        connectAdminBalanceStream();
      } else {
        disconnectAdminBalanceStream();
      }
    });
  })();

  /* Las secciones de abajo no se miden al cambiar el tamaño de la ventana. */
  (function watchLowerPermCards() {
    document.querySelectorAll('.perm-page > .admin-card:not(.perm-main-card)').forEach(function (card) {
      if (!('IntersectionObserver' in window)) {
        card.classList.add('perm-card-live');
        return;
      }
      const io = new IntersectionObserver(function (entries) {
        if (!entries.some(function (entry) { return entry.isIntersecting; })) return;
        card.classList.add('perm-card-live');
        io.disconnect();
      }, { rootMargin: '500px' });
      io.observe(card);
    });
  })();

  /* Secciones plegables por título (estado recordado por sección en este navegador). */
  (function wirePermSectionCollapse() {
    document.querySelectorAll('.perm-section-toggle').forEach(function (titleEl) {
      const card = titleEl.closest('.admin-card');
      const body = card ? card.querySelector('.perm-section-body') : null;
      if (!body) return;
      const key = 'perm_section_collapsed_' + (titleEl.getAttribute('data-section-key') || 'x');
      const alwaysCollapsed = titleEl.getAttribute('data-always-collapsed') === '1';

      function applyState(collapsed) {
        body.style.display = collapsed ? 'none' : '';
        titleEl.classList.toggle('perm-section-toggle--collapsed', collapsed);
        titleEl.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      }

      if (alwaysCollapsed) {
        applyState(true);
        try { localStorage.removeItem(key); } catch (e) {}
      } else {
        let saved = null;
        try { saved = localStorage.getItem(key); } catch (e) {}
        applyState(saved === '1');
      }

      function toggle() {
        const collapsed = body.style.display !== 'none';
        applyState(collapsed);
        if (!alwaysCollapsed) {
          try { localStorage.setItem(key, collapsed ? '1' : '0'); } catch (e) {}
        }
        if (!collapsed) {
          setTimeout(maybeLoadHeavySections, 0);
          document.dispatchEvent(new CustomEvent('perm-section-opened', {
            detail: { key: titleEl.getAttribute('data-section-key') || '' }
          }));
        }
      }

      titleEl.addEventListener('click', toggle);
      titleEl.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          toggle();
        }
      });
    });
  })();

  function sectionBodyOpen(sectionKey) {
    const title = document.querySelector('.perm-section-toggle[data-section-key="' + sectionKey + '"]');
    const card = title ? title.closest('.admin-card') : null;
    const body = card ? card.querySelector('.perm-section-body') : null;
    return !body || body.style.display !== 'none';
  }

  let resourcesStarted = false;
  let pricesStarted = false;
  let resourcesWatched = false;
  let pricesWatched = false;
  function watchHeavySection(sectionKey, start) {
    if (!sectionBodyOpen(sectionKey)) return;
    const title = document.querySelector('.perm-section-toggle[data-section-key="' + sectionKey + '"]');
    if (!title || !('IntersectionObserver' in window)) {
      start();
      return;
    }
    const io = new IntersectionObserver(function (entries) {
      if (!entries.some(function (e) { return e.isIntersecting; })) return;
      io.disconnect();
      start();
    }, { rootMargin: '120px' });
    io.observe(title);
  }
  function maybeLoadHeavySections() {
    if (!resourcesStarted && resourcesPermissionsTableBody && sectionBodyOpen('precios')) {
      resourcesStarted = true;
      loadResources();
    }
    if (!pricesStarted && !pricesWatched && userPricesTableBody && sectionBodyOpen('precios')) {
      pricesWatched = true;
      watchHeavySection('precios', function () {
        if (pricesStarted) return;
        pricesStarted = true;
        loadUsersForPrices();
      });
    }
  }
  setTimeout(maybeLoadHeavySections, 0);
});
