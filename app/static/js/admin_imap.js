// app/static/js/admin_imap.js

document.addEventListener("DOMContentLoaded", function() {
  const imapSearchForm = document.getElementById("imapSearchForm");
  const imapSearchInput = document.getElementById("imapSearchInput");
  const imapList = document.getElementById("imapList");
  const btnGoToParrafos = document.getElementById("btnGoToParrafos");
  const btnGoToFilters = document.getElementById("btnGoToFilters");
  const btnGoToRegex = document.getElementById("btnGoToRegex");
  const btnGoToServices = document.getElementById("btnGoToServices");
  const btnGoToUsuarios = document.getElementById("btnGoToUsuarios");

  if (imapSearchForm && imapList) {
    imapSearchForm.addEventListener("submit", function(e) {
      e.preventDefault();
      const query = imapSearchInput.value.trim();

      fetch(`/admin/search_imap_ajax?query=${encodeURIComponent(query)}`, {
        method: "GET",
        headers: { "X-CSRFToken": getCsrfToken() }
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          renderImapList(data.servers);
        } else {
          alert("Error: " + data.message);
        }
      })
      .catch(err => {
        alert("Error de red: " + err.message);
      });
    });
  }

  // Búsqueda automática al escribir
  if (imapSearchInput && imapList) {
    let searchTimeout = null;
    imapSearchInput.addEventListener('input', function() {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        const query = imapSearchInput.value.trim();
        fetch(`/admin/search_imap_ajax?query=${encodeURIComponent(query)}`, {
          method: "GET",
          headers: { "X-CSRFToken": getCsrfToken() }
        })
        .then(res => res.json())
        .then(data => {
          if (data.status === "ok") {
            renderImapList(data.servers);
          }
        })
        .catch(() => {
          // Error silencioso en búsqueda automática
        });
      }, 200);
    });
  }

  function renderImapList(servers) {
    const buzonRow = document.getElementById("emailBuzonAdminRow");
    while (imapList.firstChild) {
      imapList.removeChild(imapList.firstChild);
    }
    if (buzonRow) {
      imapList.appendChild(buzonRow);
    }
    
    servers.forEach(s => {
      const div = document.createElement("div");
      div.className = "imap-item mb-1 imap-admin-row";

      const emailSpan = document.createElement("span");
      emailSpan.className = "imap-admin-row__email";
      emailSpan.textContent = s.username || "";
      div.appendChild(emailSpan);

      const foldersSpan = document.createElement("span");
      foldersSpan.className = "imap-admin-row__folders";
      const foldersEm = document.createElement("em");
      foldersEm.textContent = "Carpetas: ";
      foldersSpan.appendChild(foldersEm);
      foldersSpan.appendChild(document.createTextNode(s.folders || "INBOX"));
      div.appendChild(foldersSpan);

      const actionsDiv = document.createElement("div");
      actionsDiv.className = "imap-admin-row__actions";

      // Formulario Probar
      const testForm = document.createElement("form");
      testForm.action = `/admin/test_imap/${s.id}`;
      testForm.method = "POST";
      testForm.className = "d-inline";
      
      const csrfInput = document.createElement("input");
      csrfInput.type = "hidden";
      csrfInput.name = "_csrf_token";
      csrfInput.value = getCsrfToken();
      testForm.appendChild(csrfInput);
      
      const testBtn = document.createElement("button");
      testBtn.type = "submit";
      testBtn.className = "btn-blue row-test-btn";
      testBtn.title = "Probar";
      testBtn.setAttribute("aria-label", "Probar");
      const testIcon = document.createElement("i");
      testIcon.className = "fas fa-plug";
      testIcon.setAttribute("aria-hidden", "true");
      testBtn.appendChild(testIcon);
      testForm.appendChild(testBtn);
      actionsDiv.appendChild(testForm);

      // Botón Toggle
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "toggle-imap-btn ml-03";
      toggleBtn.setAttribute("data-id", s.id);
      toggleBtn.setAttribute("data-enabled", s.enabled ? "true" : "false");
      paintStateSwitch(toggleBtn, !!s.enabled);
      actionsDiv.appendChild(toggleBtn);

      // Botón Editar
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn-orange ml-03 edit-imap-btn row-icon-btn";
      editBtn.dataset.id = s.id;
      editBtn.dataset.host = s.host || "";
      editBtn.dataset.port = s.port || 993;
      editBtn.dataset.username = s.username || "";
      editBtn.dataset.folders = s.folders || "INBOX";
      editBtn.dataset.description = s.description || "";
      editBtn.title = "Editar";
      editBtn.setAttribute("aria-label", "Editar");
      const editIcon = document.createElement("i");
      editIcon.className = "fas fa-pen";
      editIcon.setAttribute("aria-hidden", "true");
      editBtn.appendChild(editIcon);
      actionsDiv.appendChild(editBtn);

      // Botón Eliminar
      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "btn-red delete-imap-btn ml-03 btn-imap-action btn-imap-small";
      deleteBtn.setAttribute("data-id", s.id);
      deleteBtn.title = "Eliminar";
      
      const trashIcon = document.createElement("i");
      trashIcon.className = "fas fa-trash";
      deleteBtn.appendChild(trashIcon);
      actionsDiv.appendChild(deleteBtn);

      div.appendChild(actionsDiv);
      imapList.appendChild(div);
    });
  }

  function escapeHtml(text) {
    if (text == null) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  // Event listener para probar servidor IMAP (interceptar formulario)
  document.addEventListener('submit', function(e) {
    if (e.target.closest('form') && e.target.closest('form').action && e.target.closest('form').action.includes('/admin/test_imap/')) {
      e.preventDefault();
      const form = e.target.closest('form');
      const actionUrl = form.action;
      const serverIdMatch = actionUrl.match(/\/admin\/test_imap\/(\d+)/);
      
      if (!serverIdMatch) {
        alert('Error: No se pudo identificar el servidor.');
        return;
      }
      
      const serverId = parseInt(serverIdMatch[1]);
      const submitBtn = form.querySelector('button[type="submit"]');
      
      // Feedback visual
      if (submitBtn) {
        paintTestButtonBusy(submitBtn, true);
        
        fetch('/admin/test_imap_ajax', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': getCsrfToken()
          },
          body: JSON.stringify({
            server_id: serverId
          })
        })
        .then(res => res.json())
        .then(data => {
          if (data.status === 'ok') {
            alertImapTestResult(true, data.message || 'Conexión correcta.');
          } else {
            alertImapTestResult(false, data.message);
          }
        })
        .catch(() => {
          alertImapTestOffline();
        })
        .finally(() => {
          if (submitBtn) {
            paintTestButtonBusy(submitBtn, false);
          }
        });
      }
      return;
    }
  });

  document.addEventListener("click", function(e) {
    const target = e.target.closest(".toggle-imap-btn") || e.target.closest(".edit-imap-btn") || e.target;

    // Toggle IMAP
    if (target.classList.contains("toggle-imap-btn")) {
      e.preventDefault();
      e.stopPropagation();
      
      const srvId = target.getAttribute("data-id");
      const currentlyEnabled = (target.getAttribute("data-enabled") === "true");
      
      // Actualización optimista: cambiar el estado del botón inmediatamente
      const newEnabled = !currentlyEnabled;
      target.setAttribute("data-enabled", newEnabled.toString());
      paintStateSwitch(target, newEnabled);
      
      // Feedback visual mínimo
      target.disabled = true;
      
      fetch("/admin/toggle_imap_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify({ 
          server_id: parseInt(srvId),
          currently_enabled: currentlyEnabled
        })
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          renderImapList(data.servers);
        } else {
          // Revertir cambio optimista en caso de error
          target.setAttribute("data-enabled", currentlyEnabled.toString());
          paintStateSwitch(target, currentlyEnabled);
          alert("Error: " + data.message);
        }
      })
      .catch(err => {
        // Revertir cambio optimista en caso de error de red
        target.setAttribute("data-enabled", currentlyEnabled.toString());
        paintStateSwitch(target, currentlyEnabled);
        alert("Error de red: " + err.message);
      })
      .finally(() => {
        target.disabled = false;
      });
    }

    // Delete IMAP
    if (target.classList.contains("delete-imap-btn") || target.closest(".delete-imap-btn")) {
      e.preventDefault();
      e.stopPropagation();
      const button = target.classList.contains("delete-imap-btn") ? target : target.closest(".delete-imap-btn");
      const srvId = button.getAttribute("data-id");
      if (!confirm("¿Deseas eliminar este servidor IMAP?")) return;

      // Actualización optimista: eliminar el elemento de la lista inmediatamente
      const imapItem = button.closest(".imap-item");
      if (imapItem) {
        imapItem.style.transition = "none";
        imapItem.style.opacity = "0";
        imapItem.style.height = imapItem.offsetHeight + "px";
        setTimeout(() => {
          imapItem.remove();
        }, 100);
      }

      // Feedback visual mínimo
      button.disabled = true;
      button.style.transition = "none";

      fetch("/admin/delete_imap_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify({ server_id: parseInt(srvId) })
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          // Recargar lista completa para asegurar sincronización
          renderImapList(data.servers);
        } else {
          // Revertir eliminación optimista en caso de error
          if (imapItem && imapItem.parentNode) {
            imapItem.style.opacity = "1";
            imapItem.style.height = "auto";
            if (!imapList.contains(imapItem)) {
              imapList.appendChild(imapItem);
            }
          }
          alert("Error: " + data.message);
        }
      })
      .catch(err => {
        // Revertir eliminación optimista en caso de error de red
        if (imapItem && imapItem.parentNode) {
          imapItem.style.opacity = "1";
          imapItem.style.height = "auto";
          if (!imapList.contains(imapItem)) {
            imapList.appendChild(imapItem);
          }
        }
        alert("Error de red: " + err.message);
      })
      .finally(() => {
        button.disabled = false;
      });
    }

    const editBtn = target.classList.contains("edit-imap-btn") ? target : null;
    if (editBtn) {
      e.preventDefault();
      openEditImapModal(editBtn);
    }
  });

  function showEditImapError(message) {
    const node = document.getElementById("editImapError");
    if (!node) return;
    if (!message) {
      node.textContent = "";
      node.hidden = true;
      return;
    }
    node.textContent = message;
    node.hidden = false;
  }

  function closeEditImapModal() {
    const modal = document.getElementById("editImapModal");
    if (modal) modal.classList.add("d-none");
  }

  function openEditImapModal(button) {
    const modal = document.getElementById("editImapModal");
    if (!modal || !button) return;
    document.getElementById("editImapId").value = button.dataset.id || "";
    document.getElementById("editImapDescription").value = button.dataset.description || "";
    document.getElementById("editImapHost").value = button.dataset.host || "";
    document.getElementById("editImapPort").value = button.dataset.port || 993;
    document.getElementById("editImapUser").value = button.dataset.username || "";
    document.getElementById("editImapPassword").value = "";
    document.getElementById("editImapFolders").value = button.dataset.folders || "INBOX";
    showEditImapError("");
    modal.classList.remove("d-none");
  }

  const editImapForm = document.getElementById("editImapForm");
  if (editImapForm) {
    editImapForm.addEventListener("submit", function (event) {
      event.preventDefault();
      showEditImapError("");
      fetch("/admin/update_imap_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify({
          id: parseInt(document.getElementById("editImapId").value, 10),
          description: document.getElementById("editImapDescription").value,
          host: document.getElementById("editImapHost").value,
          port: document.getElementById("editImapPort").value,
          username: document.getElementById("editImapUser").value,
          password: document.getElementById("editImapPassword").value,
          folders: document.getElementById("editImapFolders").value
        })
      })
      .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok || result.data.status !== "ok") {
          throw new Error((result.data && result.data.message) || "No se pudo guardar");
        }
        const query = imapSearchInput ? imapSearchInput.value.trim() : "";
        return fetch(`/admin/search_imap_ajax?query=${encodeURIComponent(query)}`, {
          headers: { "X-CSRFToken": getCsrfToken() }
        }).then(function (res) { return res.json(); });
      })
      .then(function (data) {
        if (data && data.status === "ok") renderImapList(data.servers);
        closeEditImapModal();
      })
      .catch(function (err) {
        showEditImapError(err.message || "No se pudo guardar");
      });
    });
  }
  document.querySelectorAll('[data-close-modal="editImapModal"]').forEach(function (button) {
    button.addEventListener("click", closeEditImapModal);
  });
  const editImapModal = document.getElementById("editImapModal");
  if (editImapModal) {
    editImapModal.addEventListener("click", function (event) {
      if (event.target === editImapModal) closeEditImapModal();
    });
  }

  // Listener para confirmar logout de todos
  const logoutAllForm = document.getElementById("logoutAllForm");
  if (logoutAllForm) {
    logoutAllForm.addEventListener("submit", function(event) {
      if (!confirm("¿Estás seguro de cerrar la sesión de TODOS los usuarios?")) {
        event.preventDefault(); // Detener el envío del formulario si no se confirma
      }
      // Si se confirma, el formulario se envía normalmente
    });
  }

  // --- Helper para añadir listener de navegación --- 
  function addNavigationListener(buttonId, targetUrl) {
      const button = document.getElementById(buttonId);
      if (button) {
          const url = button.dataset.url || targetUrl; // Usar data-url si existe
          if (url) {
              button.addEventListener("click", () => { window.location.href = url; });
          }
      }
  }

  // --- Añadir Listeners de Navegación --- 
  addNavigationListener("btnGoToParrafos");
  addNavigationListener("btnGoToFilters");
  addNavigationListener("btnGoToRegex");
  addNavigationListener("btnGoToServices");
  addNavigationListener("btnGoToUsuarios");
  addNavigationListener("btnGoToStore");
  // Nota: Los botones "Volver al Panel" ya se manejan en la refactorización anterior.

  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf_token"]');
    return meta ? meta.getAttribute('content') : '';
  }

  // Confirmación para el formulario de importación
  const importForm = document.getElementById('importConfigForm');
  if (importForm) {
    importForm.addEventListener('submit', function(event) {
      const confirmation = confirm('¿Estás seguro? Esto borrará Filtros, Regex, Servicios y Alias existentes antes de importar.');
      if (!confirmation) {
        event.preventDefault(); // Cancela el envío si el usuario dice "No"
      }
      // Si el usuario confirma, el formulario se envía normalmente.
    });
  }

  // Hacer que el botón Limpiar solo borre el campo y dispare búsqueda automática
  if (imapSearchForm && imapSearchInput) {
    const limpiarBtn = imapSearchForm.querySelector('button[type="submit"]');
    if (limpiarBtn) {
      limpiarBtn.type = 'button';
      limpiarBtn.addEventListener('click', function(e) {
        imapSearchInput.value = '';
        imapSearchInput.dispatchEvent(new Event('input'));
      });
    }
  }

  // Limpiar logs: manejado únicamente por clear_trigger_logs.js para evitar confirm duplicado

  // Manejar creación de servidor IMAP vía AJAX
  const createImapForm = document.getElementById('createImapForm');
  if (createImapForm && !createImapForm.querySelector('input[name="server_id"]')) {
    createImapForm.addEventListener("submit", function(e) {
      e.preventDefault();
      
      const description = document.getElementById("imap_description") ? document.getElementById("imap_description").value.trim() : "";
      const host = document.getElementById("imap_host").value.trim();
      const port = parseInt(document.getElementById("imap_port").value) || 993;
      const username = document.getElementById("imap_username").value.trim();
      const password = document.getElementById("imap_password").value.trim();
      const folders = document.getElementById("imap_folders").value.trim() || "INBOX";
      
      if (!host || !username) {
        alert("Host y usuario son obligatorios.");
        return;
      }

      const submitButton = createImapForm.querySelector('button[type="submit"]');
      
      // Guardar valores antes de limpiar (por si hay que revertir)
      const formData = {
        host: host,
        port: port,
        username: username,
        password: password,
        folders: folders,
        description: description
      };
      
      // Actualización optimista: limpiar formulario inmediatamente
      createImapForm.reset();
      document.getElementById("imap_port").value = "993";
      document.getElementById("imap_folders").value = "INBOX";
      
      // Feedback visual mínimo
      submitButton.disabled = true;
      submitButton.style.transition = "none";

      fetch("/admin/create_imap_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify({
          description: description,
          host: host,
          port: port,
          username: username,
          password: password,
          folders: folders
        })
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          // Actualizar la lista con los datos del servidor
          renderImapList(data.servers);
        } else {
          // Revertir limpieza del formulario en caso de error
          document.getElementById("imap_host").value = formData.host;
          document.getElementById("imap_port").value = formData.port.toString();
          document.getElementById("imap_username").value = formData.username;
          document.getElementById("imap_password").value = formData.password;
          document.getElementById("imap_folders").value = formData.folders;
          if (document.getElementById("imap_description")) {
            document.getElementById("imap_description").value = formData.description;
          }
          alert("Error: " + (data.message || "Error desconocido"));
        }
      })
      .catch(err => {
        // Revertir limpieza del formulario en caso de error de red
        document.getElementById("imap_host").value = formData.host;
        document.getElementById("imap_port").value = formData.port.toString();
        document.getElementById("imap_username").value = formData.username;
        document.getElementById("imap_password").value = formData.password;
        document.getElementById("imap_folders").value = formData.folders;
        if (document.getElementById("imap2_description")) {
          document.getElementById("imap2_description").value = formData.description;
        }
        alert("Error de red: " + err.message);
      })
      .finally(() => {
        submitButton.disabled = false;
      });
    });
  }
});
