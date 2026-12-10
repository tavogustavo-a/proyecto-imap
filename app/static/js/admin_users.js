// app/static/js/admin_users.js

document.addEventListener("DOMContentLoaded", function() {

  const userSearchForm = document.getElementById("userSearchForm");
  const userSearchInput = document.getElementById("userSearchInput");
  const userListContainer = document.getElementById("userListContainer");
  const showUserCount = document.getElementById("showUserCount");
  const paginationContainer = document.getElementById("userListPagination")
    || document.querySelector(".usuarios-page .pagination-buttons");

  const createUserBtn = document.getElementById("createUserBtn");
  const newUsername = document.getElementById("newUsername");
  const newUserPassword = document.getElementById("newUserPassword");
  const newUserPosition = document.getElementById("newUserPosition");
  const newUserGlobalRole = document.getElementById("newUserGlobalRole");
  const toggleNewPass = document.getElementById("toggleNewPass");
  const newUserFullName = document.getElementById("newUserFullName");
  const newUserPhone = document.getElementById("newUserPhone");
  const newUserEmail = document.getElementById("newUserEmail");

  // Edit Popup
  const editUserPopup = document.getElementById("editUserPopup");
  const editUserId = document.getElementById("editUserId");
  const editUserUsername = document.getElementById("editUserUsername");
  const editUserPassword = document.getElementById("editUserPassword");
  const editUserColor = document.getElementById("editUserColor");
  const editUserPosition = document.getElementById("editUserPosition");
  const editUserCanSearchAny = document.getElementById("editUserCanSearchAny");
  const editUserCanCreateSubusers = document.getElementById("editUserCanCreateSubusers");
  const editUserSaveBtn = document.getElementById("editUserSaveBtn");
  const editUserCancelBtn = document.getElementById("editUserCancelBtn");
  const toggleEditPass = document.getElementById("toggleEditPass");
  const editUserFullName = document.getElementById("editUserFullName");
  const editUserPhone = document.getElementById("editUserPhone");
  const editUserEmail = document.getElementById("editUserEmail");

  const EDIT_PERM_FIELDS = {
    can_search_any: "cansearch",
    can_create_subusers: "cancreatesubusers",
    can_bulk_delete_emails: "canbulkdeleteemails",
    can_manage_2fa_emails: "canmanage2faemails",
    unique_allowed_emails: "uniqueemails",
    is_support: "issupport",
    can_chat: "canchat",
    can_manage_subusers: "canmanagesubusers"
  };

  function syncEditRoleLocks() {
    const role = document.getElementById("editUserGlobalRole");
    const locked = !!(role && role.value);
    if (editUserCanCreateSubusers) editUserCanCreateSubusers.disabled = locked;
    const tools = document.getElementById("editUserAdminToolsBtn");
    if (tools) {
      tools.disabled = locked;
      tools.classList.toggle("role-locked", locked);
    }
  }

  function supportChatFromFlags(fields) {
    if (fields.is_support) return "soporte";
    if (fields.can_manage_subusers) return "chat-sub";
    if (fields.can_chat) return "chat";
    return "";
  }

  window.syncEditUserFromPerms = function (userId, fields) {
    fields = fields || {};
    const editBtn = document.querySelector('.edit-user-btn[data-id="' + userId + '"]');
    if (editBtn) {
      Object.keys(EDIT_PERM_FIELDS).forEach(function (key) {
        if (!Object.prototype.hasOwnProperty.call(fields, key)) return;
        editBtn.dataset[EDIT_PERM_FIELDS[key]] = fields[key] ? "true" : "false";
      });
      if (Object.prototype.hasOwnProperty.call(fields, "global_role_id")) {
        const roleId = fields.global_role_id;
        editBtn.dataset.globalroleid = roleId == null || roleId === "" ? "" : String(roleId);
      }
    }
    if (!editUserId || String(editUserId.value) !== String(userId)) return;
    if (!editUserPopup || !editUserPopup.classList.contains("popup-show")) return;
    if (Object.prototype.hasOwnProperty.call(fields, "can_search_any") && editUserCanSearchAny) {
      editUserCanSearchAny.checked = !!fields.can_search_any;
    }
    if (Object.prototype.hasOwnProperty.call(fields, "can_create_subusers") && editUserCanCreateSubusers) {
      editUserCanCreateSubusers.checked = !!fields.can_create_subusers;
    }
    const bulk = document.getElementById("editUserCanBulkDeleteEmails");
    if (bulk && Object.prototype.hasOwnProperty.call(fields, "can_bulk_delete_emails")) {
      bulk.checked = !!fields.can_bulk_delete_emails;
    }
    const twofa = document.getElementById("editUserCanManage2FAEmails");
    if (twofa && Object.prototype.hasOwnProperty.call(fields, "can_manage_2fa_emails")) {
      twofa.checked = !!fields.can_manage_2fa_emails;
    }
    const unique = document.getElementById("editUserUniqueAllowedEmails");
    if (unique && Object.prototype.hasOwnProperty.call(fields, "unique_allowed_emails")) {
      unique.checked = !!fields.unique_allowed_emails;
    }
    const roleSelect = document.getElementById("editUserGlobalRole");
    if (roleSelect && Object.prototype.hasOwnProperty.call(fields, "global_role_id")) {
      const roleId = fields.global_role_id == null ? "" : String(fields.global_role_id);
      roleSelect.value = roleId;
      if (roleSelect.value !== roleId) roleSelect.value = "";
    }
    const supportKeys = ["is_support", "can_chat", "can_manage_subusers"];
    if (supportKeys.some(function (key) { return Object.prototype.hasOwnProperty.call(fields, key); })) {
      const support = document.getElementById("editUserSupportChat");
      if (support) support.value = supportChatFromFlags(fields);
    }
    syncEditRoleLocks();
  };

  window.syncEditUserFromServerList = function (users) {
    if (!editUserId || !editUserId.value) return;
    if (!editUserPopup || !editUserPopup.classList.contains("popup-show")) return;
    const user = (users || []).find(function (row) {
      return String(row.id) === String(editUserId.value);
    });
    if (!user) return;
    window.syncEditUserFromPerms(user.id, {
      can_search_any: user.can_search_any,
      can_create_subusers: user.can_create_subusers,
      can_bulk_delete_emails: user.can_bulk_delete_emails,
      can_manage_2fa_emails: user.can_manage_2fa_emails,
      unique_allowed_emails: user.unique_allowed_emails,
      is_support: user.is_support,
      can_chat: user.can_chat,
      can_manage_subusers: user.can_manage_subusers,
      global_role_id: user.global_role_id || ""
    });
  };

  // Volver al Panel
  const btnVolverPanelTopUser = document.getElementById("btnVolverPanelTopUser");
  const btnVolverPanelBottomUser = document.getElementById("btnVolverPanelBottomUser");

  let currentPage = 1;

  function clearPagination() {
    if (!paginationContainer) return;
    while (paginationContainer.firstChild) {
      paginationContainer.removeChild(paginationContainer.firstChild);
    }
  }

  function updatePagination(pagination) {
    clearPagination();
    if (!paginationContainer || !pagination) return;

    const prevButton = document.createElement("button");
    prevButton.type = "button";
    prevButton.className = "btn-panel btn-blue";
    prevButton.textContent = "< Anterior";
    prevButton.disabled = !pagination.has_prev;
    prevButton.addEventListener("click", function () {
      if (pagination.has_prev) fetchUsers(pagination.prev_num);
    });
    paginationContainer.appendChild(prevButton);

    const pageInfo = document.createElement("span");
    pageInfo.className = "mx-2";
    pageInfo.textContent = `Página ${pagination.page} de ${pagination.pages}`;
    paginationContainer.appendChild(pageInfo);

    const nextButton = document.createElement("button");
    nextButton.type = "button";
    nextButton.className = "btn-panel btn-blue";
    nextButton.textContent = "Siguiente >";
    nextButton.disabled = !pagination.has_next;
    nextButton.addEventListener("click", function () {
      if (pagination.has_next) fetchUsers(pagination.next_num);
    });
    paginationContainer.appendChild(nextButton);
  }

  function paintUsers(users) {
    if (!userListContainer) return;
    while (userListContainer.firstChild) {
      userListContainer.removeChild(userListContainer.firstChild);
    }
    const track = document.createElement("div");
    track.className = "user-list-track";
    track.appendChild(renderUserItems(users || []));
    userListContainer.appendChild(track);
  }

  function fetchUsers(page) {
    if (!userListContainer) return Promise.resolve();
    const pageNum = parseInt(page, 10) || 1;
    currentPage = pageNum;
    const query = userSearchInput ? userSearchInput.value.trim() : "";
    const perPage = showUserCount ? showUserCount.value : "all";
    let url = `/admin/search_users_ajax?query=${encodeURIComponent(query)}&per_page=${encodeURIComponent(perPage)}`;
    if (perPage !== "all") {
      url += `&page=${pageNum}`;
    }
    return fetch(url, {
      method: "GET",
      headers: { "X-CSRFToken": getCsrfToken() }
    })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          paintUsers(data.users);
          if (perPage !== "all") {
            updatePagination(data.pagination);
          } else {
            clearPagination();
          }
        } else {
          alert("Error: " + data.message);
        }
      })
      .catch(err => console.error("Error fetchUsers:", err));
  }

  window.refreshUserList = function () {
    return fetchUsers(currentPage);
  };

  const editUserGlobalRoleSelect = document.getElementById("editUserGlobalRole");
  if (editUserGlobalRoleSelect) {
    editUserGlobalRoleSelect.addEventListener("change", syncEditRoleLocks);
  }

  // Buscar usuarios (submit limpia búsqueda y recarga)
  if (userSearchForm && userSearchInput && userListContainer) {
    userSearchForm.addEventListener("submit", function(e) {
      e.preventDefault();
      userSearchInput.value = "";
      fetchUsers(1);
    });
  }

  // --- Búsqueda instantánea de usuarios ---
  if (userSearchInput && userListContainer) {
    let searchTimeout = null;

    function performSearch() {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => fetchUsers(1), 150);
    }

    userSearchInput.addEventListener('input', performSearch);
    userSearchInput.addEventListener('keyup', function(e) {
      if (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Tab') {
        return;
      }
      performSearch();
    });
    userSearchInput.addEventListener('search', performSearch);
  }

  if (showUserCount) {
    showUserCount.addEventListener("change", function () {
      fetchUsers(1);
    });
  }

  // Función para verificar si un email ya existe
  async function checkEmailExists(email) {
    try {
      const response = await fetch(`/admin/check_email_exists?email=${encodeURIComponent(email)}`);
      const data = await response.json();
      return data.exists;
    } catch (err) {
      console.error("Error checking email:", err);
      return false;
    }
  }

  // Crear usuario
  const createUserForm = document.getElementById("createUserForm");
  if (createUserForm) {
    createUserForm.addEventListener("submit", async function(e) {
      e.preventDefault();
      const usernameVal = newUsername.value.trim();
      const passwordVal = newUserPassword.value;
      const colorVal = "#ffffff";
      const positionVal = newUserPosition.value.trim() || "1";
      const roleId = newUserGlobalRole ? newUserGlobalRole.value : "";
      const fullNameVal = newUserFullName.value.trim();
      const phoneVal = newUserPhone.value.trim();
      const emailVal = newUserEmail.value.trim();

      if (!usernameVal || !passwordVal) {
        alert("Usuario y contraseña son obligatorios.");
        return;
      }
      if (!emailVal) {
        alert("El correo electrónico es obligatorio.");
        return;
      }

      // Verificar si el email ya existe
      const emailExists = await checkEmailExists(emailVal);
      if (emailExists) {
        alert("El correo electrónico ya está registrado por otro usuario. Por favor, usa un correo diferente.");
        return;
      }

      const payload = {
        username: usernameVal,
        password: passwordVal,
        color: colorVal,
        position: positionVal,
        can_search_any: false,
        global_role_id: roleId || null,
        full_name: fullNameVal,
        phone: phoneVal,
        email: emailVal
      };

      fetch("/admin/create_user_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify(payload)
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          fetchUsers(1);
          if (window.refreshPermUsers) window.refreshPermUsers();
          // limpiar
          newUsername.value = "";
          newUserPassword.value = "";
          newUserPosition.value = "1";
          if (newUserGlobalRole) newUserGlobalRole.value = "";
          if (typeof newUserCanSearchAny !== "undefined" && newUserCanSearchAny) {
            newUserCanSearchAny.checked = false;
          }
          newUserFullName.value = "";
          newUserPhone.value = "";
          newUserEmail.value = "";
        } else {
          alert("Error: " + data.message);
        }
      })
      .catch(err => {
        console.error("Error createUser:", err);
        alert("Error de conexión. Verifica tu conexión a internet e intenta nuevamente.");
      });
    });
  }

  // Mostrar/Ocultar pass en "Crear"
  if (toggleNewPass && newUserPassword) {
    toggleNewPass.addEventListener("click", () => {
      if (newUserPassword.type === "password") {
        newUserPassword.type = "text";
      } else {
        newUserPassword.type = "password";
      }
    });
  }

  // Editar: Mostrar/Ocultar pass
  if (toggleEditPass && editUserPassword) {
    toggleEditPass.addEventListener("click", () => {
      if (editUserPassword.type === "password") {
        editUserPassword.type = "text";
      } else {
        editUserPassword.type = "password";
      }
    });
  }

  // Guardar edición
  const editUserForm = document.getElementById("editUserForm");
  if (editUserForm) {
    editUserForm.addEventListener("submit", function(e) {
      e.preventDefault();
      const userIdVal = editUserId.value;
      const usernameVal = editUserUsername.value.trim();
      const passwordVal = editUserPassword.value;
      const colorVal = editUserColor.value.trim() || "#ffffff";
      const positionVal = editUserPosition.value.trim() || "1";
      const canSearch = editUserCanSearchAny.checked;
      const canCreateSub = editUserCanCreateSubusers.checked;
      const editUserCanBulkDeleteEmails = document.getElementById("editUserCanBulkDeleteEmails");
      const canBulkDeleteEmails = editUserCanBulkDeleteEmails ? editUserCanBulkDeleteEmails.checked : false;
      const editUserCanManage2FAEmails = document.getElementById("editUserCanManage2FAEmails");
      const canManage2FAEmails = editUserCanManage2FAEmails ? editUserCanManage2FAEmails.checked : false;
      const supportChatEl = document.getElementById("editUserSupportChat");
      const supportChat = supportChatEl ? supportChatEl.value : "";
      const fullNameVal = editUserFullName.value.trim();
      const phoneVal = editUserPhone.value.trim();
      const emailVal = editUserEmail.value.trim();

      if (!userIdVal || !usernameVal) {
        alert("Faltan datos para editar el usuario.");
        return;
      }
      if (!emailVal) {
        alert("El correo electrónico es obligatorio.");
        return;
      }

      const payload = {
        user_id: parseInt(userIdVal),
        username: usernameVal,
        password: passwordVal,
        color: colorVal,
        position: positionVal,
        can_search_any: canSearch,
        can_create_subusers: canCreateSub,
        can_bulk_delete_emails: canBulkDeleteEmails,
        can_manage_2fa_emails: canManage2FAEmails,
        unique_allowed_emails: !!(document.getElementById("editUserUniqueAllowedEmails") || {}).checked,
        global_role_id: (document.getElementById("editUserGlobalRole") || {}).value || null,
        is_support: supportChat === "soporte",
        can_chat: supportChat === "chat" || supportChat === "chat-sub",
        can_manage_subusers: supportChat === "chat-sub",
        full_name: fullNameVal,
        phone: phoneVal,
        email: emailVal
      };

      fetch("/admin/update_user_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify(payload)
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          fetchUsers(currentPage);
          if (window.refreshPermUsers) window.refreshPermUsers();
          // Ocultar popup y overlay al guardar correctamente
          editUserPopup.classList.remove('popup-show');
          editUserPopup.classList.add('popup-hide');
          const overlay = document.getElementById("editUserOverlay");
          if (overlay) {
            overlay.classList.remove('overlay-show');
            overlay.classList.add('overlay-hide');
          }
        } else {
          alert("Error: " + data.message);
        }
      })
      .catch(err => {
        console.error("Error updateUser:", err);
        alert("Error de conexión al actualizar usuario. Verifica tu conexión e intenta nuevamente.");
      });
    });
  }

  const editUserAdminToolsBtn = document.getElementById("editUserAdminToolsBtn");
  if (editUserAdminToolsBtn) {
    editUserAdminToolsBtn.addEventListener("click", function () {
      const userId = parseInt(editUserId.value, 10);
      const username = editUserUsername.value.trim();
      if (!userId || !window.AdminToolsModal) return;
      window.AdminToolsModal.open(
        { id: userId, username: username },
        { type: "all", title: "Herramientas admin" }
      );
    });
  }

  // Cancelar edición
  if (editUserCancelBtn) {
    editUserCancelBtn.addEventListener("click", function() {
      hideEditUserPopup();
    });
  }

  // Listener para botones "Volver al Panel"
  [btnVolverPanelTopUser, btnVolverPanelBottomUser].forEach(btn => {
    if (btn) {
      const dashboardUrl = btn.dataset.dashboardUrl;
      if (dashboardUrl) {
        btn.addEventListener("click", () => {
          window.location.href = dashboardUrl;
        });
      } else {
        console.error("No se encontró data-dashboard-url en botón Volver (usuarios)");
      }
    }
  });

  // Delegación de eventos optimizada en el contenedor de usuarios
  userListContainer.addEventListener("click", function(e) {
    const target = e.target;

    // Toggle user On/Off
    const toggleBtn = target.closest(".toggle-user");
    if (toggleBtn) {
      e.preventDefault();
      e.stopPropagation();
      
      // Prevenir múltiples clicks rápidos
      if (toggleBtn.disabled) return;
      toggleBtn.disabled = true;
      
      const userId = toggleBtn.getAttribute("data-id");
      const currentlyEnabled = (toggleBtn.getAttribute("data-enabled") === "true");
      const payload = { user_id: parseInt(userId), currently_enabled: currentlyEnabled };
      
      fetch("/admin/toggle_user_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify(payload)
      })
      .then(res => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        }
        return res.json();
      })
      .then(data => {
        if (data.status === "ok") {
          fetchUsers(currentPage);
        } else {
          alert("Error: " + data.message);
        }
      })
      .catch(err => {
        console.error("Error toggleUser:", err);
        if (err.message.includes("403")) {
          alert("Error: No tienes permisos para realizar esta acción. Verifica que estés logueado correctamente.");
        } else if (err.message.includes("Unexpected token")) {
          alert("Error: El servidor devolvió una respuesta inesperada. Recarga la página e intenta nuevamente.");
        } else {
          alert("Error al cambiar el estado del usuario. Intenta nuevamente.");
        }
      })
      .finally(() => {
        toggleBtn.disabled = false;
      });
    }

    // Eliminar usuario
    if (target.classList.contains("delete-user") || target.closest(".delete-user")) {
      e.preventDefault();
      e.stopPropagation();
      
      const button = target.classList.contains("delete-user") ? target : target.closest(".delete-user");
      
      // Prevenir múltiples clicks rápidos
      if (button.disabled) return;
      button.disabled = true;
      
      const userId = button.getAttribute("data-id");
      if (!confirm("¿Deseas eliminar este usuario?")) {
        button.disabled = false;
        return;
      }
      
      const payload = { user_id: parseInt(userId) };
      fetch("/admin/delete_user_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify(payload)
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          fetchUsers(currentPage);
        } else {
          alert("Error: " + data.message);
        }
      })
      .catch(err => {
        console.error("Error deleteUser:", err);
        alert("Error al eliminar el usuario. Intenta nuevamente.");
      })
      .finally(() => {
        button.disabled = false;
      });
    }

    // Edit user (Abrir popup)
    if (target.classList.contains("edit-user-btn")) {
      e.preventDefault();
      e.stopPropagation();
      
      // Prevenir múltiples clicks rápidos
      if (target.disabled) return;
      target.disabled = true;
      
      const userId = target.getAttribute("data-id");
      const username = target.getAttribute("data-username");
      const color = target.getAttribute("data-color") || "#ffffff";
      const position = target.getAttribute("data-position") || "1";
      const canSearch = (target.getAttribute("data-cansearch") === "true");
      const canCreateSubusers = (target.getAttribute("data-cancreatesubusers") === "true");
      const canAddOwnEmails = (target.getAttribute("data-canaddownemails") === "true");
      const canBulkDeleteEmails = (target.getAttribute("data-canbulkdeleteemails") === "true");
      const canManage2FAEmailsAttr = target.getAttribute("data-canmanage2faemails");
      const canManage2FAEmails = (canManage2FAEmailsAttr === "true");
      const isSupport = target.getAttribute("data-issupport") === "true";
      const canChat = target.getAttribute("data-canchat") === "true";
      const canManageSubusers = target.getAttribute("data-canmanagesubusers") === "true";
      const fullName = target.getAttribute("data-fullname") || "";
      const phone = target.getAttribute("data-phone") || "";
      const email = target.getAttribute("data-email") || "";

      editUserId.value = userId;
      editUserUsername.value = username;
      editUserPassword.value = "";
      editUserColor.value = color;
      editUserPosition.value = position;
      editUserCanSearchAny.checked = canSearch;
      editUserCanCreateSubusers.checked = canCreateSubusers;
      const editUserCanAddOwnEmailsCheckbox = document.getElementById("editUserCanAddOwnEmails");
      if (editUserCanAddOwnEmailsCheckbox) editUserCanAddOwnEmailsCheckbox.checked = canAddOwnEmails;
      const editUserCanBulkDeleteEmailsCheckbox = document.getElementById("editUserCanBulkDeleteEmails");
      if (editUserCanBulkDeleteEmailsCheckbox) editUserCanBulkDeleteEmailsCheckbox.checked = canBulkDeleteEmails;
      const editUserCanManage2FAEmailsCheckbox = document.getElementById("editUserCanManage2FAEmails");
      if (editUserCanManage2FAEmailsCheckbox) editUserCanManage2FAEmailsCheckbox.checked = canManage2FAEmails;
      const editUserUniqueAllowedEmails = document.getElementById("editUserUniqueAllowedEmails");
      if (editUserUniqueAllowedEmails) {
        editUserUniqueAllowedEmails.checked = target.getAttribute("data-uniqueemails") === "true";
      }
      const editUserGlobalRole = document.getElementById("editUserGlobalRole");
      if (editUserGlobalRole) {
        const roleId = target.getAttribute("data-globalroleid") || "";
        if (!editUserGlobalRole.options.length) {
          const empty = document.createElement("option");
          empty.value = "";
          empty.textContent = "Opcional";
          editUserGlobalRole.appendChild(empty);
        }
        editUserGlobalRole.value = roleId;
        if (editUserGlobalRole.value !== roleId) editUserGlobalRole.value = "";
      }
      const editUserSupportChat = document.getElementById("editUserSupportChat");
      if (editUserSupportChat) {
        if (isSupport) editUserSupportChat.value = "soporte";
        else if (canManageSubusers) editUserSupportChat.value = "chat-sub";
        else if (canChat) editUserSupportChat.value = "chat";
        else editUserSupportChat.value = "";
      }
      editUserFullName.value = fullName;
      editUserPhone.value = phone;
      editUserEmail.value = email;
      syncEditRoleLocks();

      // Mostrar popup y overlay correctamente
      showEditUserPopup();
      
      // Re-habilitar el botón después de un breve delay
      setTimeout(() => {
        target.disabled = false;
      }, 100);
    }

    // Botón "Email" -> user_emails/<user_id>
    if (target.classList.contains("email-user")) {
      e.preventDefault();
      e.stopPropagation();
      
      // Prevenir múltiples clicks rápidos
      if (target.disabled) return;
      target.disabled = true;
      
      const userId = target.getAttribute("data-id");
      window.location.href = `/admin/user_emails/${userId}`;
      
      // Re-habilitar el botón después de un breve delay
      setTimeout(() => {
        target.disabled = false;
      }, 100);
    }
  });

  // Al cargar la página, inicializamos la lista
  fetchUsers(1);

  // Función helper para escapar HTML y prevenir XSS
  function escapeHtml(text) {
    if (text == null) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  function roleTagForUser(user) {
    if (!user || user.global_role_id == null || !user.global_role_name) return null;
    const tag = document.createElement('span');
    tag.className = 'user-role-tag';
    tag.textContent = '-' + user.global_role_name;
    return tag;
  }

  function renderUserItems(users) {
    const container = document.createDocumentFragment();
    
    users.forEach(u => {
      // Crear elementos DOM en lugar de usar innerHTML con interpolación
      const userItem = document.createElement('div');
      userItem.className = 'user-item';
      userItem.dataset.userColor = escapeHtml(u.color || '#ffffff');
      
      // Aplicar colores usando CSS custom properties (sin estilos inline)
      const rawColor = String(u.color || '').trim().toLowerCase();
      const hasStripe = rawColor && rawColor !== '#fff' && rawColor !== '#ffffff' && rawColor !== 'white';
      userItem.style.setProperty('--user-bg-color', hasStripe ? (u.color || '').trim() : 'transparent');
      
      const rowInner = document.createElement('div');
      rowInner.className = 'user-item-row';

      const usernameDiv = document.createElement('div');
      usernameDiv.className = 'user-item-name';
      const strong = document.createElement('strong');
      strong.textContent = u.username || '';
      usernameDiv.appendChild(strong);
      const roleTag = roleTagForUser(u);
      if (roleTag) usernameDiv.appendChild(roleTag);

      rowInner.appendChild(usernameDiv);
      
      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'user-item-actions';
      
      // Interruptor: verde a la derecha si el usuario está activo
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'user-switch toggle-user' + (u.enabled ? ' is-on' : '');
      toggleBtn.dataset.id = u.id;
      toggleBtn.dataset.enabled = u.enabled ? 'true' : 'false';
      toggleBtn.setAttribute('aria-pressed', u.enabled ? 'true' : 'false');
      toggleBtn.title = u.enabled ? 'Usuario activo. Clic para desactivar' : 'Usuario inactivo. Clic para activar';
      toggleBtn.setAttribute('aria-label', toggleBtn.title);
      const track = document.createElement('span');
      track.className = 'user-switch-track';
      track.setAttribute('aria-hidden', 'true');
      const knob = document.createElement('span');
      knob.className = 'user-switch-knob';
      track.appendChild(knob);
      toggleBtn.appendChild(track);
      actionsDiv.appendChild(toggleBtn);
      
      // Botón Email
      const emailBtn = document.createElement('button');
      emailBtn.className = 'btn-blue email-user';
      emailBtn.dataset.id = u.id;
      emailBtn.textContent = 'Email';
      actionsDiv.appendChild(emailBtn);
      
      const editWrap = document.createElement('span');
      editWrap.className = 'user-edit-wrap';
      const positionBadge = document.createElement('span');
      positionBadge.className = 'user-position-badge';
      const positionText = u.position != null && String(u.position).trim() !== '' ? String(u.position) : '';
      positionBadge.textContent = positionText;
      if (!positionText) positionBadge.hidden = true;
      positionBadge.title = 'Posición';
      editWrap.appendChild(positionBadge);

      // Botón Editar
      const editBtn = document.createElement('button');
      editBtn.className = 'btn-orange edit-user-btn row-icon-btn';
      editBtn.dataset.id = u.id;
      editBtn.dataset.username = escapeHtml(u.username || '');
      editBtn.dataset.color = escapeHtml(u.color || '');
      editBtn.dataset.position = escapeHtml(u.position || '');
      editBtn.dataset.cansearch = u.can_search_any ? 'true' : 'false';
      editBtn.dataset.cancreatesubusers = u.can_create_subusers ? 'true' : 'false';
      editBtn.dataset.canaddownemails = (u.can_add_own_emails === true) ? 'true' : 'false';
      editBtn.dataset.canbulkdeleteemails = (u.can_bulk_delete_emails === true) ? 'true' : 'false';
      editBtn.dataset.canmanage2faemails = (u.can_manage_2fa_emails === true) ? 'true' : 'false';
      editBtn.dataset.uniqueemails = (u.unique_allowed_emails === true) ? 'true' : 'false';
      editBtn.dataset.globalroleid = u.global_role_id != null ? String(u.global_role_id) : '';
      editBtn.dataset.issupport = (u.is_support === true) ? 'true' : 'false';
      editBtn.dataset.canchat = (u.can_chat === true) ? 'true' : 'false';
      editBtn.dataset.canmanagesubusers = (u.can_manage_subusers === true) ? 'true' : 'false';
      editBtn.dataset.fullname = escapeHtml(u.full_name || '');
      editBtn.dataset.phone = escapeHtml(u.phone || '');
      editBtn.dataset.email = escapeHtml(u.email || '');
      editBtn.title = 'Editar';
      editBtn.setAttribute('aria-label', 'Editar');
      const editIcon = document.createElement('i');
      editIcon.className = 'fas fa-pen';
      editIcon.setAttribute('aria-hidden', 'true');
      editBtn.appendChild(editIcon);
      editWrap.appendChild(editBtn);
      actionsDiv.appendChild(editWrap);
      
      // Botón Eliminar
      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'btn-panel btn-red btn-sm delete-user';
      deleteBtn.dataset.id = u.id;
      deleteBtn.title = 'Eliminar';
      const icon = document.createElement('i');
      icon.classList.add('fas', 'fa-trash');
      deleteBtn.appendChild(icon);
      actionsDiv.appendChild(deleteBtn);
      
      rowInner.appendChild(actionsDiv);
      userItem.appendChild(rowInner);
      container.appendChild(userItem);
    });
    
    // Devolver el fragment directamente (más seguro que convertir a HTML string)
    return container;
  }

  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf_token"]');
    return meta ? meta.getAttribute('content') : '';
  }

  // Funciones para mostrar y ocultar popup de edición de usuario
  function showEditUserPopup() {
    const overlay = document.getElementById('editUserOverlay');
    const popup = document.getElementById('editUserPopup');
    if (overlay) {
      overlay.classList.remove('overlay-hide');
      overlay.classList.add('overlay-show');
    }
    if (popup) {
      popup.classList.remove('popup-hide');
      popup.classList.add('popup-show');
    }
  }
  
  function hideEditUserPopup() {
    const overlay = document.getElementById('editUserOverlay');
    const popup = document.getElementById('editUserPopup');
    if (overlay) {
      overlay.classList.remove('overlay-show');
      overlay.classList.add('overlay-hide');
    }
    if (popup) {
      popup.classList.remove('popup-show');
      popup.classList.add('popup-hide');
    }
    // Limpiar userId cuando se cierra el modal
    editUserCurrentUserId = null;
  }

  // Event listeners para el popup
  const editUserOverlay = document.getElementById('editUserOverlay');
  
  // Función para manejar clic en overlay (compatible con Chrome)
  function handleOverlayClick(e) {
    // Verificar que el clic es directamente en el overlay
    if (e.target === editUserOverlay || e.target.id === 'editUserOverlay') {
      e.preventDefault();
      e.stopPropagation();
      hideEditUserPopup();
      return false;
    }
  }
  
  if (editUserOverlay) {
    // Múltiples formas de capturar el evento para compatibilidad con Chrome
    editUserOverlay.addEventListener('click', handleOverlayClick, true); // Capture phase
    editUserOverlay.addEventListener('mousedown', function(e) {
      // También capturar mousedown para mejor compatibilidad
      if (e.target === editUserOverlay || e.target.id === 'editUserOverlay') {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    
    // Prevenir que el popup cierre cuando se hace clic dentro de él
    if (editUserPopup) {
      editUserPopup.addEventListener('click', function(e) {
        e.stopPropagation();
      });
      
      // También prevenir mousedown dentro del popup
      editUserPopup.addEventListener('mousedown', function(e) {
        e.stopPropagation();
      });
    }
  }
  
  // También agregar listener para cerrar con ESC
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' || e.keyCode === 27) {
      if (editUserPopup && editUserPopup.classList.contains('popup-show')) {
        hideEditUserPopup();
      }
    }
  });

  // Validación de entrada para campos de teléfono - solo permitir números y +
  function validatePhoneInput(input) {
    input.addEventListener('input', function(e) {
      // Remover cualquier carácter que no sea número o +
      let value = e.target.value;
      let cleanValue = value.replace(/[^0-9+]/g, '');
      
      // Asegurar que el + solo esté al inicio
      if (cleanValue.includes('+')) {
        let plusIndex = cleanValue.indexOf('+');
        if (plusIndex > 0) {
          cleanValue = '+' + cleanValue.replace(/\+/g, '');
        }
      }
      
      // Si el valor cambió, actualizarlo
      if (value !== cleanValue) {
        e.target.value = cleanValue;
      }
    });

    // Prevenir pegado de caracteres no válidos
    input.addEventListener('paste', function(e) {
      e.preventDefault();
      let paste = (e.clipboardData || window.clipboardData).getData('text');
      let cleanPaste = paste.replace(/[^0-9+]/g, '');
      
      // Asegurar que el + solo esté al inicio
      if (cleanPaste.includes('+')) {
        let plusIndex = cleanPaste.indexOf('+');
        if (plusIndex > 0) {
          cleanPaste = '+' + cleanPaste.replace(/\+/g, '');
        }
      }
      
      e.target.value = cleanPaste;
    });

    // Prevenir teclas no válidas
    input.addEventListener('keydown', function(e) {
      // Permitir teclas de control (backspace, delete, tab, escape, enter, etc.)
      if (e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Tab' || 
          e.key === 'Escape' || e.key === 'Enter' || e.key === 'ArrowLeft' || 
          e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown' ||
          e.ctrlKey || e.metaKey) {
        return;
      }
      
      // Permitir solo números y +
      if (!/[0-9+]/.test(e.key)) {
        e.preventDefault();
      }
      
      // Si es +, solo permitir si no hay otro + o si está al inicio
      if (e.key === '+') {
        let currentValue = e.target.value;
        let cursorPos = e.target.selectionStart;
        
        // Si ya hay un + y no está al inicio del cursor, prevenir
        if (currentValue.includes('+') && cursorPos > 0) {
          e.preventDefault();
        }
      }
    });
  }

  // Aplicar validación a los campos de teléfono
  if (newUserPhone) {
    validatePhoneInput(newUserPhone);
  }
  
  if (editUserPhone) {
    validatePhoneInput(editUserPhone);
  }

  // ======= ELIMINACIÓN MASIVA DE CORREOS DE TODOS LOS USUARIOS =======
  const bulkDeleteEmailsForm = document.getElementById("bulkDeleteEmailsForm");
  const bulkDeleteEmailsInput = document.getElementById("bulkDeleteEmailsInput");
  const bulkDeleteEmailsBtn = document.getElementById("bulkDeleteEmailsBtn");
  const bulkDeleteEmailsMessage = document.getElementById("bulkDeleteEmailsMessage");

  // Función para parsear correos del texto (separados por comas, espacios o saltos de línea)
  function parseEmailsFromText(text) {
    if (!text || !text.trim()) {
      return [];
    }
    
    // Dividir por comas, espacios, saltos de línea, punto y coma, etc.
    const emails = text
      .split(/[,\s\n\r;]+/)
      .map(email => email.trim().toLowerCase())
      .filter(email => {
        // Validar formato básico de email
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        return email && emailRegex.test(email);
      });
    
    return [...new Set(emails)]; // Eliminar duplicados
  }

  // Función para mostrar mensaje
  function showBulkDeleteMessage(message, isError = false) {
    if (!bulkDeleteEmailsMessage) return;
    
    bulkDeleteEmailsMessage.textContent = message;
    bulkDeleteEmailsMessage.className = `mt-05 text-center ${isError ? 'text-danger' : 'text-success'}`;
    bulkDeleteEmailsMessage.classList.remove('hide-element');
    bulkDeleteEmailsMessage.classList.add('show-block');
    
    // Ocultar mensaje después de 5 segundos si es éxito
    if (!isError) {
      setTimeout(() => {
        if (bulkDeleteEmailsMessage) {
          bulkDeleteEmailsMessage.classList.remove('show-block');
          bulkDeleteEmailsMessage.classList.add('hide-element');
        }
      }, 5000);
    }
  }

  // Manejar envío del formulario
  if (bulkDeleteEmailsForm && bulkDeleteEmailsInput && bulkDeleteEmailsBtn) {
    bulkDeleteEmailsForm.addEventListener("submit", function(e) {
      e.preventDefault();
      
      const text = bulkDeleteEmailsInput.value.trim();
      if (!text) {
        showBulkDeleteMessage("Por favor ingresa al menos un correo.", true);
        return;
      }

      const emailsToDelete = parseEmailsFromText(text);
      if (emailsToDelete.length === 0) {
        showBulkDeleteMessage("No se encontraron correos válidos en el texto ingresado.", true);
        return;
      }

      // Confirmar antes de eliminar
      if (!confirm(`¿Estás seguro de eliminar ${emailsToDelete.length} correo(s) de todos los usuarios?\n\nCorreos a eliminar:\n${emailsToDelete.join('\n')}`)) {
        return;
      }

      // Deshabilitar botón y mostrar estado de carga
      bulkDeleteEmailsBtn.disabled = true;
      bulkDeleteEmailsBtn.setAttribute('aria-label', 'Eliminando correos de todos los usuarios');
      const deleteLabel = bulkDeleteEmailsBtn.querySelector('.bulk-delete-all-emails-btn__label');
      if (deleteLabel) deleteLabel.textContent = "Eliminando...";
      else bulkDeleteEmailsBtn.textContent = "Eliminando...";
      bulkDeleteEmailsMessage.classList.remove('show-block');
      bulkDeleteEmailsMessage.classList.add('hide-element');

      // Enviar petición al servidor
      fetch("/admin/delete_emails_from_all_users_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify({ emails: emailsToDelete })
      })
      .then(response => {
        if (!response.ok) {
          return response.json().then(errData => {
            throw new Error(errData.message || `Error del servidor: ${response.status}`);
          });
        }
        return response.json();
      })
      .then(data => {
        if (data.status === "ok") {
          showBulkDeleteMessage(
            data.message || `Se eliminaron ${data.deleted_count || emailsToDelete.length} instancia(s) de correo(s) de todos los usuarios.`,
            false
          );
          bulkDeleteEmailsInput.value = ""; // Limpiar el campo
        } else {
          showBulkDeleteMessage(data.message || "Error desconocido al eliminar correos.", true);
        }
      })
      .catch(err => {
        console.error("Error al eliminar correos masivamente:", err);
        showBulkDeleteMessage(`Error: ${err.message}`, true);
      })
      .finally(() => {
        bulkDeleteEmailsBtn.disabled = false;
        bulkDeleteEmailsBtn.setAttribute('aria-label', 'Borrar correos de todos');
        bulkDeleteEmailsBtn.setAttribute('title', 'Borrar correos de todos');
        const deleteLabelDone = bulkDeleteEmailsBtn.querySelector('.bulk-delete-all-emails-btn__label');
        if (deleteLabelDone) deleteLabelDone.textContent = "Borrar correos de todos";
        else bulkDeleteEmailsBtn.textContent = "Borrar correos de todos";
      });
    });
  }

  // ======= FIN ELIMINACIÓN MASIVA DE CORREOS =======

  // ======= AÑADIR CORREOS MASIVAMENTE A USUARIOS =======
  const bulkAddEmailsUserSearch = document.getElementById("bulkAddEmailsUserSearch");
  const bulkAddEmailsSearchResults = document.getElementById("bulkAddEmailsSearchResults");
  const bulkAddEmailsSelectedUsers = document.getElementById("bulkAddEmailsSelectedUsers");
  const bulkAddEmailsInput = document.getElementById("bulkAddEmailsInput");
  const bulkAddEmailsBtn = document.getElementById("bulkAddEmailsBtn");
  const bulkAddEmails2faBtn = document.getElementById("bulkAddEmails2faBtn");
  const bulkAddEmailsMessage = document.getElementById("bulkAddEmailsMessage");

  let allUsersForBulkAdd = [];
  let selectedUserIds = new Set();
  let searchTimeoutBulkAdd = null;

  function rememberBulkAddUser(user) {
    if (!user || user.id == null) return;
    const idx = allUsersForBulkAdd.findIndex(u => u.id === user.id);
    if (idx >= 0) allUsersForBulkAdd[idx] = Object.assign({}, allUsersForBulkAdd[idx], user);
    else allUsersForBulkAdd.push(user);
  }

  function userHasUniqueEmails(user) {
    return !!(user && user.unique_allowed_emails);
  }

  // Cargar usuarios al iniciar
  if (bulkAddEmailsUserSearch) {
    fetch("/admin/search_users_ajax?query=&per_page=all", {
      method: "GET",
      headers: { "X-CSRFToken": getCsrfToken() }
    })
    .then(res => res.json())
    .then(data => {
      if (data.status === "ok") {
        (data.users || []).forEach(rememberBulkAddUser);
        renderUserSearchResults([]);
      }
    })
    .catch(err => console.error("Error cargando usuarios:", err));
  }

  // Búsqueda de usuarios
  if (bulkAddEmailsUserSearch) {
    // Manejar cuando se limpia el campo usando la X nativa del campo search
    bulkAddEmailsUserSearch.addEventListener("search", function() {
      if (this.value === "") {
        renderUserSearchResults([]);
      }
    });

    bulkAddEmailsUserSearch.addEventListener("input", function() {
      const query = this.value.trim().toLowerCase();

      clearTimeout(searchTimeoutBulkAdd);
      searchTimeoutBulkAdd = setTimeout(() => {
        if (query) {
          fetch(`/admin/search_users_ajax?query=${encodeURIComponent(query)}&per_page=all`, {
            method: "GET",
            headers: { "X-CSRFToken": getCsrfToken() }
          })
          .then(res => res.json())
          .then(data => {
            if (data.status === "ok") {
              (data.users || []).forEach(rememberBulkAddUser);
              renderUserSearchResults(data.users || []);
            }
          })
          .catch(err => console.error("Error buscando usuarios:", err));
        } else {
          renderUserSearchResults([]);
        }
      }, 200);
    });
  }

  // Renderizar resultados de búsqueda
  function renderUserSearchResults(users) {
    if (!bulkAddEmailsSearchResults) return;

    bulkAddEmailsSearchResults.textContent = "";

    if (users.length === 0 && bulkAddEmailsUserSearch && bulkAddEmailsUserSearch.value.trim()) {
      const noResults = document.createElement("p");
      noResults.className = "text-secondary text-small";
      noResults.textContent = "No se encontraron usuarios.";
      bulkAddEmailsSearchResults.appendChild(noResults);
      return;
    }

    users.forEach(user => {
      if (selectedUserIds.has(user.id)) return; // Ya está seleccionado

      const userItem = document.createElement("div");
      userItem.className = "bulk-add-emails-user-item";

      const userInfo = document.createElement("span");
      userInfo.textContent = `${user.username}${user.full_name ? ` (${user.full_name})` : ""}`;

      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "btn-blue btn-small";
      addBtn.textContent = "Seleccionar";
      addBtn.addEventListener("click", function() {
        rememberBulkAddUser(user);
        if (userHasUniqueEmails(user)) {
          Array.from(selectedUserIds).forEach(function(id) {
            if (id === user.id) return;
            const existing = allUsersForBulkAdd.find(u => u.id === id);
            if (userHasUniqueEmails(existing)) selectedUserIds.delete(id);
          });
        }
        selectedUserIds.add(user.id);
        renderSelectedUsers();
        // Mantener el texto de búsqueda y actualizar los resultados para ocultar el usuario seleccionado
        if (bulkAddEmailsUserSearch && bulkAddEmailsUserSearch.value.trim()) {
          bulkAddEmailsUserSearch.dispatchEvent(new Event("input"));
        }
      });

      userItem.appendChild(userInfo);
      userItem.appendChild(addBtn);
      bulkAddEmailsSearchResults.appendChild(userItem);
    });
  }

  // Renderizar usuarios seleccionados
  function renderSelectedUsers() {
    if (!bulkAddEmailsSelectedUsers) return;

    bulkAddEmailsSelectedUsers.textContent = "";

    if (selectedUserIds.size === 0) {
      return;
    }

    const selectedUsersList = Array.from(selectedUserIds).map(id => {
      return allUsersForBulkAdd.find(u => u.id === id);
    }).filter(Boolean);

    selectedUsersList.forEach(user => {
      const userTag = document.createElement("div");
      userTag.className = "bulk-add-emails-selected-user-tag";

      const userName = document.createElement("span");
      userName.textContent = `${user.username}${user.full_name ? ` (${user.full_name})` : ""}`;

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn-small bg-transparent text-white border-none p-0";
      const removeIcon = document.createElement("i");
      removeIcon.className = "fas fa-times";
      removeBtn.appendChild(removeIcon);
      removeBtn.addEventListener("click", function() {
        selectedUserIds.delete(user.id);
        renderSelectedUsers();
      });

      userTag.appendChild(userName);
      userTag.appendChild(removeBtn);
      bulkAddEmailsSelectedUsers.appendChild(userTag);
    });
  }

  // Inicializar renderizado de usuarios seleccionados
  renderSelectedUsers();

  function runBulkAddEmails(force2fa) {
      if (selectedUserIds.size === 0) {
        bulkAddEmailsMessage.textContent = "Selecciona al menos un usuario.";
        bulkAddEmailsMessage.className = "mt-05 text-center text-color-orange";
        return;
      }

      const rawText = bulkAddEmailsInput.value.trim();
      if (!rawText) {
        bulkAddEmailsMessage.textContent = "Campo de correos vacío.";
        bulkAddEmailsMessage.className = "mt-05 text-center text-color-orange";
        return;
      }

      const emailsToAdd = (function (text, force) {
        const out = [];
        String(text || '').split(/[,;\n]+/).forEach(function (chunk) {
          const tokens = chunk.trim().split(/\s+/).filter(Boolean);
          let current = null;
          tokens.forEach(function (token) {
            if (/^\(?2fa\)?$/i.test(token)) {
              if (current) current.twofa = true;
              return;
            }
            if (token.indexOf('@') !== -1) {
              if (current) out.push(current);
              current = { email: token, twofa: !!force };
            }
          });
          if (current) out.push(current);
        });
        return out.map(function (item) {
          const base = item.email.trim().toLowerCase();
          return item.twofa ? base + ' (2fa)' : base;
        });
      })(rawText, force2fa);
      if (!emailsToAdd.length) {
        bulkAddEmailsMessage.textContent = "No se encontraron correos válidos.";
        bulkAddEmailsMessage.className = "mt-05 text-center text-color-orange";
        return;
      }

      bulkAddEmailsMessage.textContent = "Añadiendo correos...";
      bulkAddEmailsMessage.className = "mt-05 text-center text-color-orange";
      if (bulkAddEmailsBtn) {
        bulkAddEmailsBtn.disabled = true;
        bulkAddEmailsBtn.textContent = "Procesando...";
      }
      if (bulkAddEmails2faBtn) bulkAddEmails2faBtn.disabled = true;

      fetch("/admin/bulk_add_emails_to_users_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify({
          user_ids: Array.from(selectedUserIds),
          emails: emailsToAdd,
          mark_2fa: !!force2fa
        })
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          let msg = `Correos añadidos correctamente. ${data.added_count || 0} añadidos, ${data.skipped_count || 0} omitidos`;
          if (data.removed_elsewhere) {
            msg += `. Quitados de usuarios con correos únicos: ${data.removed_elsewhere}`;
          }
          msg += ".";
          bulkAddEmailsMessage.textContent = msg;
          bulkAddEmailsMessage.className = "mt-05 text-center text-color-green";
          bulkAddEmailsInput.value = "";
        } else {
          throw new Error(data.message || "Error desconocido");
        }
      })
      .catch(err => {
        bulkAddEmailsMessage.textContent = `Error: ${err.message}`;
        bulkAddEmailsMessage.className = "mt-05 text-center text-color-red";
      })
      .finally(() => {
        if (bulkAddEmailsBtn) {
          bulkAddEmailsBtn.disabled = false;
          bulkAddEmailsBtn.textContent = "Añade masivamente";
        }
        if (bulkAddEmails2faBtn) bulkAddEmails2faBtn.disabled = false;
      });
  }

  if (bulkAddEmailsBtn && bulkAddEmailsInput && bulkAddEmailsMessage) {
    bulkAddEmailsBtn.addEventListener("click", function () { runBulkAddEmails(false); });
  }
  if (bulkAddEmails2faBtn && bulkAddEmailsInput && bulkAddEmailsMessage) {
    bulkAddEmails2faBtn.addEventListener("click", function () { runBulkAddEmails(true); });
  }
  // ======= FIN AÑADIR CORREOS MASIVAMENTE A USUARIOS =======

  function freezeWindowScrollBriefly() {
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    const x = window.scrollX || document.documentElement.scrollLeft || 0;
    const restore = () => window.scrollTo(x, y);
    restore();
    requestAnimationFrame(restore);
    setTimeout(restore, 0);
    setTimeout(restore, 50);
  }

  [bulkAddEmailsInput, bulkDeleteEmailsInput].forEach(function(field) {
    if (!field) return;
    field.addEventListener("mousedown", freezeWindowScrollBriefly);
    field.addEventListener("focus", freezeWindowScrollBriefly);
  });
});