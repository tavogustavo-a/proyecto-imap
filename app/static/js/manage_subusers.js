document.addEventListener("DOMContentLoaded", function() {
  function getCsrfToken(){
    const meta = document.querySelector('meta[name="csrf_token"]');
    return meta ? meta.getAttribute('content') : '';
  }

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

  const createForm = document.getElementById("createSubuserForm");
  const subUsername = document.getElementById("subUsername");
  const subPassword = document.getElementById("subPassword");
  const createSubuserMsg = document.getElementById("createSubuserMsg");

  // Si quisieras manual: 
  // const subParentId = document.getElementById("subParentId");

  const searchForm = document.getElementById("searchSubusersForm");
  const searchInput = document.getElementById("searchSubusersInput");
  const subusersContainer = document.getElementById("subusersContainer");
  const showSubuserCount = document.getElementById("showSubuserCount");
  const subuserPaginationContainer = document.getElementById("subuserListPagination");
  const btnVolverBusqueda = document.getElementById("btnVolverBusqueda");
  let currentSubuserPage = 1;

  function clearSubuserPagination() {
    if (!subuserPaginationContainer) return;
    while (subuserPaginationContainer.firstChild) {
      subuserPaginationContainer.removeChild(subuserPaginationContainer.firstChild);
    }
  }

  function updateSubuserPagination(pagination) {
    clearSubuserPagination();
    if (!subuserPaginationContainer || !pagination) return;
    const pages = parseInt(pagination.pages, 10) || 1;
    if (pages <= 1) return;

    if (pagination.has_prev) {
      const prevButton = document.createElement("button");
      prevButton.type = "button";
      prevButton.className = "btn-panel btn-blue";
      prevButton.textContent = "< Anterior";
      prevButton.addEventListener("click", function () {
        fetchSubusers(pagination.prev_num);
      });
      subuserPaginationContainer.appendChild(prevButton);
    }

    const pageInfo = document.createElement("span");
    pageInfo.className = "mx-2";
    pageInfo.textContent = `Página ${pagination.page} de ${pagination.pages}`;
    subuserPaginationContainer.appendChild(pageInfo);

    if (pagination.has_next) {
      const nextButton = document.createElement("button");
      nextButton.type = "button";
      nextButton.className = "btn-panel btn-blue";
      nextButton.textContent = "Siguiente >";
      nextButton.addEventListener("click", function () {
        fetchSubusers(pagination.next_num);
      });
      subuserPaginationContainer.appendChild(nextButton);
    }
  }

  function fetchSubusers(page) {
    if (!subusersContainer) return Promise.resolve();
    const pageNum = parseInt(page, 10) || 1;
    currentSubuserPage = pageNum;
    const query = searchInput ? searchInput.value.trim() : "";
    const perPage = showSubuserCount ? showSubuserCount.value : "all";
    let url = `/subusers/list_subusers_ajax?query=${encodeURIComponent(query)}&per_page=${encodeURIComponent(perPage)}`;
    if (perPage !== "all") {
      url += `&page=${pageNum}`;
    }
    return fetch(url, {
      method: "GET",
      headers: { "X-CSRFToken": getCsrfToken() }
    })
      .then(r => r.json())
      .then(data => {
        if (data.status === "ok") {
          renderSubusers(data.subusers || []);
          if (perPage !== "all") {
            updateSubuserPagination(data.pagination);
          } else {
            clearSubuserPagination();
          }
        } else {
          const errorP = document.createElement("p");
          errorP.classList.add("error-message-text");
          errorP.textContent = `Error: ${data.message}`;
          subusersContainer.innerHTML = "";
          subusersContainer.appendChild(errorP);
          clearSubuserPagination();
        }
      })
      .catch(err => {
        console.error("Error cargando subusuarios:", err);
        const errorP = document.createElement("p");
        errorP.classList.add("error-message-text");
        errorP.textContent = `Error al cargar subusuarios: ${err}`;
        subusersContainer.innerHTML = "";
        subusersContainer.appendChild(errorP);
        clearSubuserPagination();
      });
  }

  // Al cargar => listar sub-usuarios
  if(subusersContainer) {
      fetchSubusers(1);
  } else {
      console.error("Contenedor #subusersContainer no encontrado al cargar.");
  }

  // Listener para botón Volver a Búsqueda
  if (btnVolverBusqueda) {
    const homeUrl = btnVolverBusqueda.dataset.homeUrl;
    if (homeUrl) {
        btnVolverBusqueda.addEventListener("click", () => {
            window.location.href = homeUrl;
        });
    } else {
        console.error("No se encontró data-home-url en el botón #btnVolverBusqueda");
    }
  }

  // 1) CREAR SUB-USUARIO
  if (createForm) { // Verificar que el formulario existe
      createForm.addEventListener("submit", function(e) {
        e.preventDefault();
        const userVal = subUsername.value.trim();
        const passVal = subPassword.value.trim();
        if(!userVal || !passVal){
          createSubuserMsg.textContent = "Usuario y contraseña son obligatorios.";
          return;
        }
        const payload = {
          username: userVal,
          password: passVal
          // parent_id: parseInt(subParentId.value) || null  // si eres admin
        };

        fetch("/subusers/create_subuser_ajax", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": getCsrfToken()
          },
          body: JSON.stringify(payload)
        })
        .then(r=>r.json())
        .then(data=>{
          if(data.status==="ok"){
            subUsername.value = "";
            subPassword.value = "";
            createSubuserMsg.textContent = "";
            fetchSubusers(1);
          } else {
            createSubuserMsg.textContent = "Error: " + data.message;
          }
        })
        .catch(err=> {
          createSubuserMsg.textContent = "Error: " + err;
        });
      });
  } // Fin if (createForm)

  // 2) BUSCAR SUB-USUARIOS
  const clearSearchSubusersBtn = document.getElementById('clearSearchSubusersInputBtn');

  function syncSubusersSearchClearBtn() {
    if (clearSearchSubusersBtn && searchInput) {
      clearSearchSubusersBtn.classList.toggle('show', !!searchInput.value.trim());
    }
  }

  if(searchForm) { // Verificar que el formulario existe
      if(searchInput) {
        let searchTimeout = null;
        searchInput.addEventListener('input', function() {
          syncSubusersSearchClearBtn();
          clearTimeout(searchTimeout);
          searchTimeout = setTimeout(() => fetchSubusers(1), 200);
        });
        searchInput.addEventListener('search', function() {
          fetchSubusers(1);
          syncSubusersSearchClearBtn();
        });
      }
      if (clearSearchSubusersBtn && searchInput) {
        clearSearchSubusersBtn.addEventListener('click', function(e) {
          e.preventDefault();
          searchInput.value = '';
          syncSubusersSearchClearBtn();
          fetchSubusers(1);
          searchInput.focus();
        });
        syncSubusersSearchClearBtn();
      }
      searchForm.addEventListener('submit', function(e) {
        e.preventDefault();
      });
  } // Fin if (searchForm)

  if (showSubuserCount) {
    showSubuserCount.addEventListener("change", function () {
      fetchSubusers(1);
    });
  }

  // 3) CARGAR TODOS (compat)
  function loadAllSubusers(){
    fetchSubusers(1);
  }

  // 4) RENDER SUB-USUARIOS
  function renderSubusers(subuserList) {
    if(!subusersContainer) return; // Salir si el contenedor no existe
    if(!subuserList.length){
      const p = document.createElement('p');
      p.textContent = "No hay sub-usuarios creados.";
      subusersContainer.innerHTML = '';
      subusersContainer.appendChild(p);
      return;
    }
    
    // Limpiar contenedor
    subusersContainer.innerHTML = '';
    const track = document.createElement('div');
    track.className = 'user-list-track';
    
    subuserList.forEach(su => {
      const card = document.createElement('div');
      card.classList.add('subuser-card');
      
      const content = document.createElement('div');
      content.classList.add('subuser-card-content');
      
      const usernameDiv = document.createElement('div');
      usernameDiv.classList.add('subuser-card-username');
      usernameDiv.textContent = su.username || '';
      content.appendChild(usernameDiv);
      
      const actionsDiv = document.createElement('div');
      actionsDiv.classList.add('subuser-card-actions');

      const codigosBtn = document.createElement('button');
      codigosBtn.type = 'button';
      codigosBtn.classList.add('btn-panel', 'btn-blue', 'row-icon-btn', 'subuser-codigos-btn');
      codigosBtn.setAttribute('data-id', su.id);
      codigosBtn.setAttribute('data-username', su.username || '');
      codigosBtn.title = 'Códigos de ' + (su.username || '');
      codigosBtn.setAttribute('aria-label', 'Códigos de ' + (su.username || ''));
      const codigosIcon = document.createElement('i');
      codigosIcon.className = 'fas fa-code';
      codigosIcon.setAttribute('aria-hidden', 'true');
      codigosBtn.appendChild(codigosIcon);
      actionsDiv.appendChild(codigosBtn);
      
      // Botón Editar
      const editBtn = document.createElement('button');
      editBtn.classList.add('btn-orange', 'edit-subuser-btn', 'row-icon-btn');
      editBtn.setAttribute('data-id', su.id);
      editBtn.title = 'Editar';
      editBtn.setAttribute('aria-label', 'Editar');
      const editIcon = document.createElement('i');
      editIcon.className = 'fas fa-pen';
      editIcon.setAttribute('aria-hidden', 'true');
      editBtn.appendChild(editIcon);
      actionsDiv.appendChild(editBtn);
      
      // Botón Toggle (On/Off)
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.classList.add('toggle-subuser');
      toggleBtn.setAttribute('data-enabled', su.enabled ? 'true' : 'false');
      toggleBtn.setAttribute('data-id', su.id);
      paintStateSwitch(toggleBtn, !!su.enabled);
      actionsDiv.appendChild(toggleBtn);
      
      // Botón Eliminar (icono, como en usuarios)
      const deleteBtn = document.createElement('button');
      deleteBtn.classList.add('btn-panel', 'btn-red', 'btn-sm', 'delete-subuser');
      deleteBtn.setAttribute('data-id', su.id);
      deleteBtn.title = 'Eliminar';
      const trashIcon = document.createElement('i');
      trashIcon.classList.add('fas', 'fa-trash');
      deleteBtn.appendChild(trashIcon);
      actionsDiv.appendChild(deleteBtn);
      
      content.appendChild(actionsDiv);
      card.appendChild(content);
      track.appendChild(card);
    });
    subusersContainer.appendChild(track);
  }

  const subuserToggleModal = document.getElementById("subuserToggleModal");
  const subuserToggleWord = document.getElementById("subuserToggleWord");
  const subuserToggleCancel = document.getElementById("subuserToggleCancel");
  const subuserToggleConfirm = document.getElementById("subuserToggleConfirm");
  let pendingSubuserToggle = null;

  function closeSubuserToggleConfirm() {
    pendingSubuserToggle = null;
    if (subuserToggleModal) subuserToggleModal.classList.add("d-none");
  }

  function openSubuserToggleConfirm(subId, currEnabled) {
    if (!subuserToggleModal || !subuserToggleWord) return;
    pendingSubuserToggle = { subId: subId, currEnabled: currEnabled };
    const turningOff = currEnabled;
    subuserToggleWord.textContent = turningOff ? "desactivar" : "activar";
    subuserToggleWord.className = turningOff ? "subuser-toggle-word is-off" : "subuser-toggle-word is-on";
    subuserToggleModal.classList.remove("d-none");
  }

  function sendSubuserToggle() {
    if (!pendingSubuserToggle) return;
    const subId = pendingSubuserToggle.subId;
    const currEnabled = pendingSubuserToggle.currEnabled;
    closeSubuserToggleConfirm();
    fetch("/subusers/toggle_subuser_ajax", {
      method: "POST",
      headers: {
        "Content-Type":"application/json",
        "X-CSRFToken": getCsrfToken()
      },
      body: JSON.stringify({
        sub_id: parseInt(subId),
        currently_enabled: currEnabled
      })
    })
    .then(r => r.json())
    .then(data => {
      if(data.status === "ok") {
        fetchSubusers(currentSubuserPage);
      } else {
        alert("Error al cambiar estado: " + data.message);
      }
    })
    .catch(err => {
      console.error("Error en toggle subuser:", err);
      alert("Error de red al cambiar estado.");
    });
  }

  if (subuserToggleCancel) subuserToggleCancel.addEventListener("click", closeSubuserToggleConfirm);
  if (subuserToggleConfirm) subuserToggleConfirm.addEventListener("click", sendSubuserToggle);
  if (subuserToggleModal) {
    subuserToggleModal.addEventListener("click", function (e) {
      if (e.target === subuserToggleModal) closeSubuserToggleConfirm();
    });
  }

  // 5) Delegación de eventos
  if(subusersContainer) { // Verificar que el contenedor existe
      subusersContainer.addEventListener("click", function(e) {
        const target = e.target.closest("button") || e.target; 

        // Toggle Subuser Enable/Disable
        if(target.classList.contains("toggle-subuser")) {
          e.preventDefault();
          const subId = target.getAttribute("data-id");
          const currEnabled = (target.getAttribute("data-enabled") === "true");
          openSubuserToggleConfirm(subId, currEnabled);
          return;
        }

        // Delete Subuser
        const deleteBtn = e.target.closest(".delete-subuser");
        if(deleteBtn) {
          e.preventDefault();
          const subId = deleteBtn.getAttribute("data-id");
          if(!confirm("¿Deseas eliminar este sub-usuario? Esta acción no se puede deshacer.")) return;

          fetch("/subusers/delete_subuser_ajax", {
            method: "POST",
            headers: {
              "Content-Type":"application/json",
              "X-CSRFToken": getCsrfToken()
            },
            body: JSON.stringify({ subuser_id: parseInt(subId) })
          })
          .then(r => r.json())
          .then(data => {
            if(data.status === "ok") {
              fetchSubusers(currentSubuserPage);
            } else {
              alert("Error al eliminar: " + data.message);
            }
          })
          .catch(err => {
             console.error("Error en delete subuser:", err);
             alert("Error de red al eliminar.");
          });
        }

        const codigosBtn = e.target.closest(".subuser-codigos-btn");
        if (codigosBtn) {
          e.preventDefault();
          const subId = codigosBtn.getAttribute("data-id");
          const username = codigosBtn.getAttribute("data-username") || "";
          if (subId && window.SubuserCodigosModal) {
            window.SubuserCodigosModal.open(subId, username);
          }
          return;
        }
        // <<< --- AÑADIR MANEJO PARA BOTÓN EDITAR --- >>>
        if (target.classList.contains("edit-subuser-btn")) {
            e.preventDefault(); // Buena práctica, aunque aquí no es estrictamente necesario
            const subId = target.getAttribute("data-id");
            if (subId) {
                window.location.href = `/subusers/edit/${subId}`;
            } else {
                console.error("No se encontró data-id en el botón Editar");
            }
        }
        // <<< --- FIN MANEJO EDITAR --- >>>

      }); // Fin del event listener principal
  } // Fin if (subusersContainer)

  // ======= GESTIÓN DE CORREOS DEL USUARIO PRINCIPAL =======
  const subuserManagementContainer = document.getElementById("subuser-management-container");
  const currentUserId = subuserManagementContainer ? subuserManagementContainer.dataset.userId : null;

  // Solo ejecutar el código de gestión de correos si el contenedor existe
  // (el contenedor solo existe si el usuario tiene el permiso can_add_own_emails)
  if (!subuserManagementContainer || !currentUserId) {
    // No mostrar warning si el contenedor no existe (usuario sin permiso)
    // console.warn("No se encontró user_id para gestión de correos");
  } else {
    // Variables de paginación
    let subuserCurrentPage = 1;
    let subuserCurrentPerPage = 20;

    // Elementos
    const subuserSearchEmailsForm = document.getElementById("searchSubuserEmailsForm");
    const subuserSearchEmailsInput = document.getElementById("searchSubuserEmailsInput");
    const subuserEmailsSearchResults = document.getElementById("subuserEmailsSearchResults");
    const subuserSearchStatus = document.getElementById("subuserSearchStatus");
    const subuserDeleteDisplayedBtn = document.getElementById("subuserDeleteDisplayedBtn");
    const subuserDeleteDisplayedContainer = document.getElementById("subuserDeleteDisplayedContainer");
    const subuserPerPageSelect = document.getElementById("subuserPerPageSelect");
    const subuserAllowedEmailsTextContainer = document.getElementById("subuserAllowedEmailsTextContainer");
    const subuserPaginationInfo = document.getElementById("subuserPaginationInfo");
    const subuserDeleteAllEmailsBtn = document.getElementById("subuserDeleteAllEmailsBtn");
    const subuserPrevPageBtn = document.getElementById("subuserPrevPageBtn");
    const subuserNextPageBtn = document.getElementById("subuserNextPageBtn");
    const subuserAddEmailsInput = document.getElementById("subuserAddEmailsInput");
    const subuserAddEmailsBtn = document.getElementById("subuserAddEmailsBtn");
    const subuserAddEmails2faBtn = document.getElementById("subuserAddEmails2faBtn");
    const subuserAddEmailsMsg = document.getElementById("subuserAddEmailsMsg");

    let subuserCurrentlyDisplayedEmails = [];

    // Función helper
    function escapeHtml(text) {
      if (!text) return '';
      const div = document.createElement('div');
      div.textContent = text;
      return div.innerHTML;
    }

    function handleFetchResponse(response) {
      if (!response.ok) {
        return response.json().then(errData => {
          throw new Error(errData.message || `Error del servidor: ${response.status}`);
        });
      }
      return response.json();
    }

    // Función para cargar correos (solo si el contenedor existe)
    function fetchSubuserAllowedEmails(page = 1, perPage = 20) {
      // Verificar que el contenedor existe antes de hacer la petición
      if (!subuserAllowedEmailsTextContainer) {
        return; // Salir silenciosamente si no hay contenedor (usuario sin permiso)
      }
      
      subuserCurrentPage = page;
      subuserCurrentPerPage = parseInt(perPage, 10) || 20;
      if (subuserCurrentPerPage === -1) {
        perPage = 999999;
      } else {
        perPage = subuserCurrentPerPage;
      }
      
      const url = `/subusers/list_current_user_emails_paginated?page=${page}&per_page=${perPage}`;
      
      const loadingP = document.createElement('p');
      loadingP.classList.add('text-secondary');
      loadingP.textContent = 'Cargando...';
      subuserAllowedEmailsTextContainer.innerHTML = '';
      subuserAllowedEmailsTextContainer.appendChild(loadingP);
      
      fetch(url, {
        method: "GET",
        headers: { "X-CSRFToken": getCsrfToken() }
      })
      .then(handleFetchResponse)
      .then(data => {
        if (data.status === "ok") {
          if (subuserAllowedEmailsTextContainer) renderSubuserAllowedEmailsText(data.emails);
          if (subuserPaginationInfo) updateSubuserPaginationControls(data.pagination);
        } else {
          if (subuserAllowedEmailsTextContainer) {
            const errorP = document.createElement('p');
            errorP.classList.add('text-danger');
            errorP.textContent = `Error: ${data.message || 'No se pudieron cargar los correos.'}`;
            subuserAllowedEmailsTextContainer.innerHTML = '';
            subuserAllowedEmailsTextContainer.appendChild(errorP);
          }
        }
      })
      .catch(err => {
        console.error("Fetch error list emails:", err);
        if (subuserAllowedEmailsTextContainer) {
          const errorP = document.createElement('p');
          errorP.classList.add('text-danger');
          errorP.textContent = `Error al cargar correos: ${err.message}`;
          subuserAllowedEmailsTextContainer.innerHTML = '';
          subuserAllowedEmailsTextContainer.appendChild(errorP);
        }
      });
    }

    function renderSubuserAllowedEmailsText(emails) {
      if (!subuserAllowedEmailsTextContainer) return;
      if (!emails || emails.length === 0) {
        subuserAllowedEmailsTextContainer.textContent = "No hay correos permitidos asignados.";
        return;
      }
      subuserAllowedEmailsTextContainer.innerHTML = '';
      emails.forEach(function (email) {
        const line = document.createElement('div');
        paintStoredEmail(line, email);
        subuserAllowedEmailsTextContainer.appendChild(line);
      });
    }

    function updateSubuserPaginationControls(pagination) {
      if (!pagination) return;

      if (subuserPaginationInfo) {
        subuserPaginationInfo.innerHTML =
          '<i class="fas fa-file-alt" aria-hidden="true"></i> ' +
          pagination.page + ' / ' + pagination.total_pages;
      }

      const emailPages = parseInt(pagination.total_pages, 10) || 1;
      const emailNav = document.querySelector("#subuserAllowedEmailsPagination .allowed-emails-page-nav");
      if (emailNav) emailNav.classList.toggle("d-none", emailPages <= 1);
      if (subuserPrevPageBtn) {
        subuserPrevPageBtn.classList.toggle("d-none", !pagination.has_prev);
        subuserPrevPageBtn.disabled = !pagination.has_prev;
      }
      if (subuserNextPageBtn) {
        subuserNextPageBtn.classList.toggle("d-none", !pagination.has_next);
        subuserNextPageBtn.disabled = !pagination.has_next;
      }
      
      if (subuserDeleteAllEmailsBtn) {
        const totalItems = pagination.total_items || 0;
        const label = totalItems > 0
          ? 'Eliminar todos los correos permitidos (' + totalItems + ')'
          : 'Eliminar todos los correos permitidos';
        const countText = totalItems > 0 ? ' (' + totalItems + ')' : '';
        subuserDeleteAllEmailsBtn.innerHTML =
          '<i class="fas fa-trash" aria-hidden="true"></i> Todo' + countText;
        subuserDeleteAllEmailsBtn.title = label;
        subuserDeleteAllEmailsBtn.setAttribute('aria-label', label);
        subuserDeleteAllEmailsBtn.disabled = totalItems <= 0;
        if (totalItems > 0) subuserDeleteAllEmailsBtn.classList.add('btn-inline-block');
      }
      
      if (subuserPerPageSelect) {
        if (pagination.per_page >= 999999) {
          subuserPerPageSelect.value = "-1";
        } else {
          subuserPerPageSelect.value = pagination.per_page;
        }
      }
    }

    // Event listeners para paginación (solo si el contenedor existe)
    if (subuserPrevPageBtn && subuserAllowedEmailsTextContainer) {
      subuserPrevPageBtn.addEventListener("click", () => {
        if (subuserCurrentPage > 1) fetchSubuserAllowedEmails(subuserCurrentPage - 1, subuserCurrentPerPage);
      });
    }
    if (subuserNextPageBtn && subuserAllowedEmailsTextContainer) {
      subuserNextPageBtn.addEventListener("click", () => {
        fetchSubuserAllowedEmails(subuserCurrentPage + 1, subuserCurrentPerPage);
      });
    }
    if (subuserPerPageSelect && subuserAllowedEmailsTextContainer) {
      subuserPerPageSelect.addEventListener("change", () => {
        const newPerPage = parseInt(subuserPerPageSelect.value, 10);
        fetchSubuserAllowedEmails(1, newPerPage);
      });
    }

    // Eliminar todos los correos
    if (subuserDeleteAllEmailsBtn) {
      subuserDeleteAllEmailsBtn.addEventListener("click", () => {
        if (!confirm("¿Seguro que quieres eliminar TODOS los correos permitidos para este usuario? Esta acción no se puede deshacer.")) {
          return;
        }
        
        fetch("/subusers/delete_all_current_user_emails_ajax", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": getCsrfToken()
          },
          body: JSON.stringify({})
        })
        .then(handleFetchResponse)
        .then(data => {
          if (data.status === "ok") {
            alert(`${data.deleted_count || 0} correos eliminados.`);
            fetchSubuserAllowedEmails(1, subuserCurrentPerPage);
          } else {
            alert(`Error al eliminar todos: ${data.message || 'Error desconocido'}`);
          }
        })
        .catch(err => {
          console.error("Fetch error delete all:", err);
          alert(`Error de red al eliminar todos: ${err.message}`);
        });
      });
    }

    // Búsqueda y eliminación de correos
    if (subuserSearchEmailsForm && subuserSearchEmailsInput && subuserEmailsSearchResults) {
      const clearSearchBtn = document.getElementById('clearSubuserSearchBtn');
      
      // Función para limpiar el campo de búsqueda
      function clearSearch() {
        subuserSearchEmailsInput.value = '';
        subuserSearchEmailsInput.dispatchEvent(new Event('input'));
        subuserEmailsSearchResults.innerHTML = '';
        subuserEmailsSearchResults.classList.add('hide-element');
        if (subuserSearchStatus) subuserSearchStatus.textContent = '';
        if (subuserDeleteDisplayedContainer) subuserDeleteDisplayedContainer.classList.add('d-none');
        subuserCurrentlyDisplayedEmails = [];
        if (clearSearchBtn) clearSearchBtn.classList.remove('show');
      }
      
      // Mostrar/ocultar botón X según si hay texto y búsqueda automática
      if (subuserSearchEmailsInput && clearSearchBtn) {
        let searchTimeout = null;
        
        // Función de búsqueda automática con debounce
        function performSubuserEmailSearch() {
          clearTimeout(searchTimeout);
          searchTimeout = setTimeout(() => {
            // Disparar el submit del formulario para ejecutar la búsqueda
            if (subuserSearchEmailsForm) {
              subuserSearchEmailsForm.requestSubmit();
            }
          }, 250); // Debounce de 250ms
        }
        
        // Listener para búsqueda automática mientras escribe
        subuserSearchEmailsInput.addEventListener('input', function() {
          // Mostrar/ocultar botón X
          if (subuserSearchEmailsInput.value.trim()) {
            clearSearchBtn.classList.add('show');
          } else {
            clearSearchBtn.classList.remove('show');
            // Si el campo está vacío, limpiar resultados
            renderSubuserEmailsResults([]);
          }
          // Ejecutar búsqueda automática
          performSubuserEmailSearch();
        });
        
        // También escuchar eventos keyup para mejor compatibilidad
        subuserSearchEmailsInput.addEventListener('keyup', function(e) {
          // Evitar búsqueda en teclas especiales
          if (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Tab') {
            return;
          }
          performSubuserEmailSearch();
        });
        
        // Click en el botón X para limpiar
        clearSearchBtn.addEventListener('click', function(e) {
          e.preventDefault();
          clearSearch();
        });
      }

      subuserSearchEmailsForm.addEventListener("submit", function(e) {
        e.preventDefault();
        const searchText = subuserSearchEmailsInput.value.trim();
        if (!searchText) {
          renderSubuserEmailsResults([]);
          return;
        }

        fetch("/subusers/search_current_user_emails_ajax", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": getCsrfToken()
          },
          body: JSON.stringify({ search_text: searchText })
        })
        .then(handleFetchResponse)
        .then(data => {
          if (data.status === "ok") {
            subuserCurrentlyDisplayedEmails = data.emails || [];
            renderSubuserEmailsResults(subuserCurrentlyDisplayedEmails);
          } else {
            const errorP = document.createElement('p');
            errorP.classList.add('text-danger');
            errorP.textContent = `Error: ${data.message || 'Respuesta inválida'}`;
            subuserEmailsSearchResults.innerHTML = '';
            subuserEmailsSearchResults.appendChild(errorP);
            if (subuserSearchStatus) subuserSearchStatus.textContent = '';
            if (subuserDeleteDisplayedContainer) subuserDeleteDisplayedContainer.classList.add('d-none');
          }
        })
        .catch(err => {
          console.error("Fetch error search:", err);
          const errorP = document.createElement('p');
          errorP.classList.add('text-danger');
          errorP.textContent = `Error al buscar: ${err.message}`;
          subuserEmailsSearchResults.innerHTML = '';
          subuserEmailsSearchResults.appendChild(errorP);
          if (subuserSearchStatus) subuserSearchStatus.textContent = '';
          if (subuserDeleteDisplayedContainer) subuserDeleteDisplayedContainer.classList.add('d-none');
        });
      });
    }

    function renderSubuserEmailsResults(emails) {
      if (!subuserEmailsSearchResults) return;
      subuserEmailsSearchResults.innerHTML = '';
      if (!emails || emails.length === 0) {
        subuserEmailsSearchResults.classList.add('hide-element');
        if (subuserDeleteDisplayedContainer) subuserDeleteDisplayedContainer.classList.add('d-none');
        return;
      }

      subuserEmailsSearchResults.classList.remove('hide-element');
      subuserEmailsSearchResults.classList.add('show-block');
      emails.forEach(email => {
        const itemDiv = document.createElement('div');
        itemDiv.classList.add('search-result-item');
        
        const span = document.createElement('span');
        paintStoredEmail(span, email);
        itemDiv.appendChild(span);
        
        const button = document.createElement('button');
        button.classList.add('delete-search-result-btn');
        button.setAttribute('data-email', email);
        button.setAttribute('title', 'Eliminar este correo');
        button.textContent = 'X';
        itemDiv.appendChild(button);
        
        subuserEmailsSearchResults.appendChild(itemDiv);
      });

      if (subuserDeleteDisplayedBtn && subuserDeleteDisplayedContainer) {
        subuserDeleteDisplayedBtn.textContent = `Eliminar ${emails.length} Mostrados`;
        subuserDeleteDisplayedContainer.classList.remove('d-none');
        subuserDeleteDisplayedBtn.disabled = false;
      }
    }

    if (subuserEmailsSearchResults) {
      subuserEmailsSearchResults.addEventListener("click", function(e) {
        if (e.target.classList.contains("delete-search-result-btn")) {
          e.preventDefault();
          const button = e.target;
          const emailToRemove = button.getAttribute("data-email");
          if (!emailToRemove || !confirm(`¿Eliminar ${emailToRemove}?`)) { return; }

          button.disabled = true;
          button.textContent = '...';

          fetch("/subusers/delete_current_user_email_ajax", {
            method: "POST",
            headers: {"Content-Type": "application/json", "X-CSRFToken": getCsrfToken()},
            body: JSON.stringify({ email: emailToRemove })
          })
          .then(handleFetchResponse)
          .then(data => {
            if (data.status === "ok") {
              button.closest('.search-result-item').remove();
              subuserCurrentlyDisplayedEmails = subuserCurrentlyDisplayedEmails.filter(email => email !== emailToRemove);
              if (subuserCurrentlyDisplayedEmails.length > 0) {
                if (subuserDeleteDisplayedBtn) subuserDeleteDisplayedBtn.textContent = `Eliminar ${subuserCurrentlyDisplayedEmails.length} Mostrados`;
                if (subuserDeleteDisplayedContainer) subuserDeleteDisplayedContainer.classList.remove('d-none');
              } else {
                subuserEmailsSearchResults.classList.add('hide-element');
                if (subuserDeleteDisplayedContainer) subuserDeleteDisplayedContainer.classList.add('d-none');
              }
              fetchSubuserAllowedEmails(subuserCurrentPage, subuserCurrentPerPage);
            } else {
              alert(`Error: ${data.message || 'Error desconocido'}`);
              button.disabled = false;
            }
          })
          .catch(err => {
            alert(`Error de red: ${err.message}`);
            button.disabled = false;
          });
        }
      });
    }

    if (subuserDeleteDisplayedBtn) {
      subuserDeleteDisplayedBtn.addEventListener('click', function(e) {
        e.preventDefault();
        const emailsToDelete = subuserCurrentlyDisplayedEmails;

        if (!emailsToDelete || emailsToDelete.length === 0) { return; }
        if (!confirm(`¿Eliminar los ${emailsToDelete.length} correos mostrados?`)) { return; }

        subuserDeleteDisplayedBtn.disabled = true;
        subuserDeleteDisplayedBtn.textContent = 'Eliminando...';

        fetch("/subusers/delete_many_current_user_emails_ajax", {
          method: "POST",
          headers: {"Content-Type": "application/json", "X-CSRFToken": getCsrfToken()},
          body: JSON.stringify({ emails: emailsToDelete })
        })
        .then(handleFetchResponse)
        .then(data => {
          if (data.status === "ok") {
            if (subuserEmailsSearchResults) subuserEmailsSearchResults.innerHTML = "";
            if (subuserEmailsSearchResults) {
              subuserEmailsSearchResults.classList.remove('show-block');
              subuserEmailsSearchResults.classList.add('hide-element');
            }
            if (subuserDeleteDisplayedContainer) subuserDeleteDisplayedContainer.classList.add('d-none');
            subuserCurrentlyDisplayedEmails = [];
            fetchSubuserAllowedEmails(subuserCurrentPage, subuserCurrentPerPage);
          } else {
            alert(`Error: ${data.message || 'Error desconocido'}`);
          }
        })
        .catch(err => {
          alert(`Error de red: ${err.message}`);
        })
        .finally(() => {
          subuserDeleteDisplayedBtn.disabled = false;
          subuserDeleteDisplayedBtn.textContent = 'Eliminar X Mostrados';
        });
      });
    }

    const clearSubuserAddEmailsBtn = document.getElementById("clearSubuserAddEmailsBtn");

    function syncSubuserAddEmailsClearBtn() {
      if (clearSubuserAddEmailsBtn && subuserAddEmailsInput) {
        clearSubuserAddEmailsBtn.classList.toggle("show", !!subuserAddEmailsInput.value.trim());
      }
    }

    if (subuserAddEmailsInput && clearSubuserAddEmailsBtn) {
      subuserAddEmailsInput.addEventListener("input", syncSubuserAddEmailsClearBtn);
      clearSubuserAddEmailsBtn.addEventListener("click", function (e) {
        e.preventDefault();
        subuserAddEmailsInput.value = "";
        syncSubuserAddEmailsClearBtn();
        subuserAddEmailsInput.focus();
      });
      syncSubuserAddEmailsClearBtn();
    }

    const clearSubuserTwofaEmailsBtn = document.getElementById("clearSubuserTwofaEmailsBtn");
    const subuserTwofaEmailsInput = document.getElementById("subuser-twofa-emails-input");
    function syncSubuserTwofaEmailsClearBtn() {
      if (clearSubuserTwofaEmailsBtn && subuserTwofaEmailsInput) {
        clearSubuserTwofaEmailsBtn.classList.toggle("show", !!subuserTwofaEmailsInput.value.trim());
      }
    }
    if (subuserTwofaEmailsInput && clearSubuserTwofaEmailsBtn) {
      subuserTwofaEmailsInput.addEventListener("input", syncSubuserTwofaEmailsClearBtn);
      clearSubuserTwofaEmailsBtn.addEventListener("click", function (e) {
        e.preventDefault();
        subuserTwofaEmailsInput.value = "";
        syncSubuserTwofaEmailsClearBtn();
        subuserTwofaEmailsInput.focus();
      });
      syncSubuserTwofaEmailsClearBtn();
    }

    function paintStoredEmail(parent, email) {
      const text = String(email || '');
      const mark = text.match(/^(.*?)(\s*\(2fa\))\s*$/i);
      if (!mark) {
        parent.appendChild(document.createTextNode(text));
        return;
      }
      parent.appendChild(document.createTextNode(mark[1]));
      const badge = document.createElement('span');
      badge.className = 'allowed-email-2fa';
      badge.textContent = ' (2fa)';
      parent.appendChild(badge);
    }

    function emailsFromRaw(rawText, force2fa) {
      const out = [];
      String(rawText || '').split(/[,;\n]+/).forEach(function (chunk) {
        const tokens = chunk.trim().split(/\s+/).filter(Boolean);
        let current = null;
        tokens.forEach(function (token) {
          if (/^\(?2fa\)?$/i.test(token)) {
            if (current) current.twofa = true;
            return;
          }
          if (token.indexOf('@') !== -1) {
            if (current) out.push(current);
            current = { email: token, twofa: !!force2fa };
          }
        });
        if (current) out.push(current);
      });
      return out.map(function (item) {
        const base = item.email.trim().toLowerCase();
        return item.twofa ? base + ' (2fa)' : base;
      });
    }

    function submitSubuserEmails(force2fa) {
        const rawText = subuserAddEmailsInput.value.trim();
        if (!rawText) {
          if (subuserAddEmailsMsg) { 
            subuserAddEmailsMsg.textContent = 'Campo vacío.'; 
            subuserAddEmailsMsg.classList.remove('text-color-green', 'text-color-red');
            subuserAddEmailsMsg.classList.add('text-color-orange'); 
          }
          return;
        }
        const emailsToAdd = emailsFromRaw(rawText, force2fa);
        if (!emailsToAdd.length) {
          if (subuserAddEmailsMsg) { 
            subuserAddEmailsMsg.textContent = 'No se encontraron correos válidos.'; 
            subuserAddEmailsMsg.classList.remove('text-color-green', 'text-color-red');
            subuserAddEmailsMsg.classList.add('text-color-orange'); 
          }
          return;
        }

        if (subuserAddEmailsMsg) { 
          subuserAddEmailsMsg.textContent = "Añadiendo..."; 
          subuserAddEmailsMsg.classList.remove('text-color-green', 'text-color-red');
          subuserAddEmailsMsg.classList.add('text-color-orange'); 
        }
        if (subuserAddEmailsBtn) subuserAddEmailsBtn.disabled = true;
        if (subuserAddEmails2faBtn) subuserAddEmails2faBtn.disabled = true;

        fetch("/subusers/add_current_user_emails_ajax", {
          method: "POST",
          headers: {"Content-Type": "application/json", "X-CSRFToken": getCsrfToken()},
          body: JSON.stringify({ emails: emailsToAdd, mark_2fa: !!force2fa })
        })
        .then(handleFetchResponse)
        .then(data => {
          if (data.status === "ok") {
            if (subuserAddEmailsMsg) {
              subuserAddEmailsMsg.textContent = `${data.added_count || 0} añadidos, ${data.skipped_count || 0} omitidos. Recargando lista...`;
              subuserAddEmailsMsg.classList.remove('text-color-orange', 'text-color-red');
              subuserAddEmailsMsg.classList.add('text-color-green');
            }
            subuserAddEmailsInput.value = "";
            syncSubuserAddEmailsClearBtn();
            fetchSubuserAllowedEmails(1, subuserCurrentPerPage);
          } else {
            throw new Error(data.message || 'Error desconocido');
          }
        })
        .catch(err => {
          if (subuserAddEmailsMsg) { 
            subuserAddEmailsMsg.textContent = `Error: ${err.message}`; 
            subuserAddEmailsMsg.classList.remove('text-color-orange', 'text-color-green');
            subuserAddEmailsMsg.classList.add('text-color-red'); 
          }
        })
        .finally(() => {
          if (subuserAddEmailsBtn) subuserAddEmailsBtn.disabled = false;
          if (subuserAddEmails2faBtn) subuserAddEmails2faBtn.disabled = false;
        });
    }

    if (subuserAddEmailsBtn && subuserAddEmailsInput && subuserAddEmailsMsg) {
      subuserAddEmailsBtn.addEventListener("click", function () { submitSubuserEmails(false); });
    }
    if (subuserAddEmails2faBtn && subuserAddEmailsInput && subuserAddEmailsMsg) {
      subuserAddEmails2faBtn.addEventListener("click", function () { submitSubuserEmails(true); });
    }

    // Cargar correos al iniciar (solo si el contenedor existe)
    if (subuserAllowedEmailsTextContainer) {
      fetchSubuserAllowedEmails(1, subuserCurrentPerPage);
    }
  }
  // ======= FIN GESTIÓN DE CORREOS DEL USUARIO PRINCIPAL =======

  // ======= ELIMINACIÓN MASIVA DE CORREOS DE TODOS LOS USUARIOS =======
  const bulkDeleteEmailsSubuserInput = document.getElementById("subuserAddEmailsInput");
  const bulkDeleteEmailsSubuserBtn = document.getElementById("bulkDeleteEmailsSubuserBtn");
  const bulkDeleteEmailsSubuserMessage = document.getElementById("bulkDeleteEmailsSubuserMessage");

  // Función para mostrar mensaje
  function showBulkDeleteSubuserMessage(message, isError = false) {
    if (!bulkDeleteEmailsSubuserMessage) return;
    
    bulkDeleteEmailsSubuserMessage.textContent = message;
    bulkDeleteEmailsSubuserMessage.className = `mt-05 text-center ${isError ? 'text-danger' : 'text-success'}`;
    bulkDeleteEmailsSubuserMessage.classList.remove('hide-element');
    bulkDeleteEmailsSubuserMessage.classList.add('show-block');
    
    // Ocultar mensaje después de 5 segundos si es éxito
    if (!isError) {
      setTimeout(() => {
        if (bulkDeleteEmailsSubuserMessage) {
          bulkDeleteEmailsSubuserMessage.classList.remove('show-block');
          bulkDeleteEmailsSubuserMessage.classList.add('hide-element');
        }
      }, 5000);
    }
  }

  // Manejar envío del formulario
  if (bulkDeleteEmailsSubuserInput && bulkDeleteEmailsSubuserBtn) {
    bulkDeleteEmailsSubuserBtn.addEventListener("click", function(e) {
      e.preventDefault();
      
      const text = bulkDeleteEmailsSubuserInput.value.trim();
      if (!text) {
        showBulkDeleteSubuserMessage("Por favor ingresa al menos un correo.", true);
        return;
      }

      const emailsToDelete = parseEmailsFromText(text);
      if (emailsToDelete.length === 0) {
        showBulkDeleteSubuserMessage("No se encontraron correos válidos en el texto ingresado.", true);
        return;
      }

      // Confirmar antes de eliminar
      if (!confirm(`¿Estás seguro de eliminar ${emailsToDelete.length} correo(s) de todos los usuarios?\n\nCorreos a eliminar:\n${emailsToDelete.join('\n')}`)) {
        return;
      }

      // Deshabilitar botón y mostrar estado de carga
      bulkDeleteEmailsSubuserBtn.disabled = true;
      bulkDeleteEmailsSubuserBtn.setAttribute('aria-label', 'Eliminando correos de todos los usuarios');
      bulkDeleteEmailsSubuserBtn.innerHTML =
        '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Eliminando...';
      bulkDeleteEmailsSubuserMessage.classList.remove('show-block');
      bulkDeleteEmailsSubuserMessage.classList.add('hide-element');

      // Enviar petición al servidor
      fetch("/subusers/delete_emails_from_all_users_ajax", {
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
          showBulkDeleteSubuserMessage(
            data.message || `Se eliminaron ${data.deleted_count || emailsToDelete.length} instancia(s) de correo(s) de todos los usuarios.`,
            false
          );
          bulkDeleteEmailsSubuserInput.value = "";
          bulkDeleteEmailsSubuserInput.dispatchEvent(new Event("input"));
        } else {
          showBulkDeleteSubuserMessage(data.message || "Error desconocido al eliminar correos.", true);
        }
      })
      .catch(err => {
        console.error("Error al eliminar correos masivamente:", err);
        showBulkDeleteSubuserMessage(`Error: ${err.message}`, true);
      })
      .finally(() => {
        bulkDeleteEmailsSubuserBtn.disabled = false;
        bulkDeleteEmailsSubuserBtn.setAttribute('aria-label', 'Eliminar correos de todos los usuarios');
        bulkDeleteEmailsSubuserBtn.setAttribute('title', 'Eliminar correos de todos los usuarios');
        bulkDeleteEmailsSubuserBtn.innerHTML =
          '<i class="fas fa-trash bulk-delete-all-emails-btn__icon" aria-hidden="true"></i> Borrar correos de todos (soporte)';
      });
    });
  }
  // ======= FIN ELIMINACIÓN MASIVA DE CORREOS =======

  // ======= GESTIÓN DE 2FA POR CORREO =======
  // Verificar si la sección de 2FA existe en el DOM (solo si el usuario tiene permiso)
  const subuserTwofaForm = document.getElementById('subuser-twofa-config-form');
  if (subuserTwofaForm) {
    // Solo ejecutar el código de 2FA si el formulario existe (usuario tiene permiso)
    // Esto evita errores cuando el usuario no tiene el permiso can_manage_2fa_emails
  const subuserTwofaConfigsList = document.getElementById('subuser-twofa-configs-list');
  const subuserTwofaEmailsInput = document.getElementById('subuser-twofa-emails-input');
  const subuserTwofaConfigId = document.getElementById('subuser-twofa-config-id');
  const subuserTwofaSecretInput = document.getElementById('subuser-twofa-secret-input');
  const subuserTwofaQrFile = document.getElementById('subuser-twofa-qr-file');
  const subuserTwofaSecretDisplay = document.getElementById('subuser-twofa-secret-display');
  const subuserTwofaSecretDisplayValue = document.getElementById('subuser-twofa-secret-display-value');
  const subuserTwofaSaveBtn = document.getElementById('subuser-twofa-save-btn');
  const subuserTwofaCancelBtn = document.getElementById('subuser-twofa-cancel-btn');
  const subuserTwofaMessage = document.getElementById('subuser-twofa-message');
  const subuserTwofaUploadQrBtn = document.getElementById('subuser-twofa-upload-qr-btn');
  const subuserTwofaQrPreview = document.getElementById('subuser-twofa-qr-preview');
  
  let subuserCurrentSecret = null;
  let subuserCurrentConfigs = [];
  
  // Elementos de búsqueda y paginación
  const subuserSearchTwofaInput = document.getElementById('subuser-searchTwofaInput');
  const subuserShowTwofaCount = document.getElementById('subuser-showTwofaCount');
  const subuserPrevTwofaPageBtn = document.getElementById('subuser-prevTwofaPageBtn');
  const subuserNextTwofaPageBtn = document.getElementById('subuser-nextTwofaPageBtn');
  
  let subuserCurrentTwofaPage = 1;
  let subuserPerPage = subuserShowTwofaCount ? (parseInt(subuserShowTwofaCount.value) || 20) : 20;
  
  // Función para mostrar mensaje
  function showSubuserTwofaMessage(message, type = 'success') {
    if (!subuserTwofaMessage) return;
    subuserTwofaMessage.textContent = message;
    subuserTwofaMessage.className = `mt-05 text-center text-${type === 'error' ? 'danger' : type === 'success' ? 'success' : 'info'}`;
    setTimeout(() => {
      subuserTwofaMessage.textContent = '';
      subuserTwofaMessage.className = 'mt-05 text-center';
    }, 5000);
  }
  
  // Función para resetear formulario
  function resetSubuserTwofaForm() {
    if (subuserTwofaEmailsInput) subuserTwofaEmailsInput.value = '';
    if (subuserTwofaConfigId) subuserTwofaConfigId.value = '';
    if (subuserTwofaSecretInput) subuserTwofaSecretInput.value = '';
    if (subuserTwofaQrFile) subuserTwofaQrFile.value = '';
    subuserCurrentSecret = null;
    if (subuserTwofaSecretDisplay) subuserTwofaSecretDisplay.classList.add('d-none');
    if (subuserTwofaSaveBtn) subuserTwofaSaveBtn.textContent = 'Agregar';
    if (subuserTwofaCancelBtn) subuserTwofaCancelBtn.classList.add('d-none');
    if (subuserTwofaQrPreview) {
      subuserTwofaQrPreview.innerHTML = '';
      subuserTwofaQrPreview.classList.add('d-none');
    }
  }
  
  if (subuserTwofaUploadQrBtn && subuserTwofaUploadQrBtn.tagName === 'BUTTON') {
    subuserTwofaUploadQrBtn.addEventListener('click', function() {
      if (subuserTwofaQrFile) {
        subuserTwofaQrFile.click();
      }
    });
  }
  
  // Manejar subida de archivo QR
  if (subuserTwofaQrFile) {
    subuserTwofaQrFile.addEventListener('change', async function(e) {
      const file = e.target.files[0];
      if (!file) return;
      
      if (!file.type.startsWith('image/')) {
        showSubuserTwofaMessage('Por favor selecciona un archivo de imagen', 'error');
        return;
      }
      
      // Mostrar preview
      const reader = new FileReader();
      reader.onload = function(e) {
        if (subuserTwofaQrPreview) {
          const img = document.createElement('img');
          img.src = e.target.result;
          img.alt = 'QR Preview';
          img.className = 'twofa-qr-preview-img';
          subuserTwofaQrPreview.innerHTML = '';
          subuserTwofaQrPreview.appendChild(img);
          subuserTwofaQrPreview.classList.remove('d-none');
        }
      };
      reader.readAsDataURL(file);
      
      // Leer QR y extraer secreto
      const formData = new FormData();
      formData.append('qr_file', file);
      
      try {
        const response = await fetch('/subusers/twofa-configs/read-qr', {
          method: 'POST',
          headers: {
            'X-CSRFToken': getCsrfToken()
          },
          body: formData
        });
        
        const data = await response.json();
        
        if (data.success && data.secret_key) {
          subuserCurrentSecret = data.secret_key;
          if (subuserTwofaSecretInput) {
            subuserTwofaSecretInput.value = subuserCurrentSecret;
          }
          if (subuserTwofaSecretDisplay && subuserTwofaSecretDisplayValue) {
            subuserTwofaSecretDisplayValue.textContent = subuserCurrentSecret;
            subuserTwofaSecretDisplay.classList.remove('d-none');
          }
          showSubuserTwofaMessage('QR code leído correctamente', 'success');
        } else {
          showSubuserTwofaMessage(data.error || 'Error al leer el código QR', 'error');
        }
      } catch (error) {
        showSubuserTwofaMessage('Error al procesar el QR: ' + error.message, 'error');
      }
    });
  }
  
  // Manejar entrada manual de secreto
  if (subuserTwofaSecretInput) {
    subuserTwofaSecretInput.addEventListener('input', function(e) {
      // Normalizar: eliminar espacios, convertir a mayúsculas
      const secret = e.target.value.replace(/\s+/g, '').toUpperCase();
      if (secret && /^[A-Z0-9]{8,}$/.test(secret)) {
        subuserCurrentSecret = secret;
        if (subuserTwofaSecretDisplay && subuserTwofaSecretDisplayValue) {
          subuserTwofaSecretDisplayValue.textContent = subuserCurrentSecret;
          subuserTwofaSecretDisplay.classList.remove('d-none');
        }
      } else if (secret.length === 0) {
        subuserCurrentSecret = null;
        if (subuserTwofaSecretDisplay) subuserTwofaSecretDisplay.classList.add('d-none');
      }
    });
  }
  
  // Manejar envío del formulario (SOLO PARA CREAR)
  if (subuserTwofaForm) {
    subuserTwofaForm.addEventListener('submit', async function(e) {
      e.preventDefault();
      
      const emails = subuserTwofaEmailsInput ? subuserTwofaEmailsInput.value.trim() : '';
      
      if (!emails) {
        showSubuserTwofaMessage('Debes ingresar al menos un correo', 'error');
        return;
      }
      
      // Normalizar: eliminar espacios, convertir a mayúsculas
      const secretFromInput = subuserTwofaSecretInput ? subuserTwofaSecretInput.value.replace(/\s+/g, '').toUpperCase() : '';
      if (secretFromInput && /^[A-Z0-9]{8,}$/.test(secretFromInput)) {
        subuserCurrentSecret = secretFromInput;
      }
      
      if (!subuserCurrentSecret) {
        showSubuserTwofaMessage('Debes proporcionar un secreto TOTP (ingresa el código manual o sube un QR)', 'error');
        return;
      }
      
      try {
        const response = await fetch('/subusers/twofa-configs', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': getCsrfToken()
          },
          body: JSON.stringify({
            emails: emails,
            secret_key: subuserCurrentSecret
          })
        });
        
        const data = await response.json();
        
        if (data.success) {
          showSubuserTwofaMessage(data.message || 'Configuración guardada correctamente', 'success');
          resetSubuserTwofaForm();
          loadSubuserTwofaConfigs();
          if (window.TwoFALookup) {
            window.TwoFALookup.open(emails);
          }
        } else {
          showSubuserTwofaMessage(data.error || 'Error al guardar la configuración', 'error');
        }
      } catch (error) {
        showSubuserTwofaMessage('Error al guardar: ' + error.message, 'error');
      }
    });
  }
  
  // Manejar cancelar
  if (subuserTwofaCancelBtn) {
    subuserTwofaCancelBtn.addEventListener('click', function() {
      resetSubuserTwofaForm();
    });
  }
  
  // Función para cargar configuraciones
  async function loadSubuserTwofaConfigs() {
    try {
      const response = await fetch('/subusers/twofa-configs', {
        method: 'GET',
        headers: {
          'X-CSRFToken': getCsrfToken()
        }
      });
      
      const data = await response.json();
      
      if (data.success && data.configs) {
        subuserCurrentConfigs = data.configs;
        renderSubuserTwofaConfigsList(data.configs);
      } else {
        if (subuserTwofaConfigsList) {
          const p = document.createElement('p');
          p.className = 'text-center text-secondary';
          p.textContent = 'No hay configuraciones 2FA.';
          subuserTwofaConfigsList.innerHTML = '';
          subuserTwofaConfigsList.appendChild(p);
        }
      }
    } catch (error) {
      if (subuserTwofaConfigsList) {
        const p = document.createElement('p');
        p.className = 'text-center text-danger';
        p.textContent = 'Error al cargar configuraciones.';
        subuserTwofaConfigsList.innerHTML = '';
        subuserTwofaConfigsList.appendChild(p);
      }
    }
  }
  
  // Función para obtener filas filtradas
  function getFilteredSubuserTwofaConfigs() {
    if (!subuserTwofaConfigsList) return [];
    const searchTerm = subuserSearchTwofaInput ? subuserSearchTwofaInput.value.toLowerCase() : '';
    const configItems = Array.from(subuserTwofaConfigsList.querySelectorAll('.regex-item[data-emails]'));
    
    return configItems.filter(item => {
      if (!searchTerm) return true;
      const emails = item.getAttribute('data-emails').toLowerCase();
      return emails.includes(searchTerm);
    });
  }
  
  // Función para renderizar página
  function renderSubuserTwofaPage() {
    const filteredConfigs = getFilteredSubuserTwofaConfigs();
    const totalConfigs = filteredConfigs.length;
    const showCount = subuserShowTwofaCount ? subuserShowTwofaCount.value : '20';
    const currentPerPage = showCount === 'all' ? 999999 : (parseInt(showCount, 10) || subuserPerPage);
    const totalPages = showCount === 'all' ? 1 : Math.ceil(totalConfigs / currentPerPage);
    
    let start = showCount === 'all' ? 0 : (subuserCurrentTwofaPage - 1) * currentPerPage;
    let end = showCount === 'all' ? totalConfigs : start + currentPerPage;
    
    const allConfigs = Array.from(subuserTwofaConfigsList.querySelectorAll('.regex-item[data-emails]'));
    allConfigs.forEach(item => {
      item.classList.add('d-none');
    });
    
    filteredConfigs.slice(start, end).forEach(item => {
      item.classList.remove('d-none');
    });

    const twofaPaginationContainer = document.getElementById('subuserTwofaPagination');
    const showTwofaPagination =
      showCount !== 'all' && totalConfigs > currentPerPage && totalPages > 1;
    if (twofaPaginationContainer) {
      twofaPaginationContainer.classList.toggle('d-none', !showTwofaPagination);
      if (showTwofaPagination) {
        twofaPaginationContainer.removeAttribute('hidden');
      } else {
        twofaPaginationContainer.setAttribute('hidden', '');
      }
    }
    
    if (subuserPrevTwofaPageBtn) {
      const canPrev = showCount !== 'all' && subuserCurrentTwofaPage > 1;
      subuserPrevTwofaPageBtn.classList.toggle("d-none", !canPrev);
      subuserPrevTwofaPageBtn.disabled = !canPrev;
    }
    if (subuserNextTwofaPageBtn) {
      const canNext = showCount !== 'all' && subuserCurrentTwofaPage < totalPages;
      subuserNextTwofaPageBtn.classList.toggle("d-none", !canNext);
      subuserNextTwofaPageBtn.disabled = !canNext;
    }
  }
  
  // Función para filtrar configuraciones
  function filterSubuserTwofaConfigs() {
    subuserCurrentTwofaPage = 1;
    renderSubuserTwofaPage();
  }
  
  // Función para escapar HTML
  function escapeHtmlSubuser(text) {
    if (text == null) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
  
  // Función para renderizar lista de configuraciones
  function renderSubuserTwofaConfigsList(configs) {
    if (!subuserTwofaConfigsList) return;
    
    if (!configs || configs.length === 0) {
      const p = document.createElement('p');
      p.className = 'text-center text-secondary';
      p.textContent = 'No hay configuraciones 2FA. Agrega una nueva configuración arriba.';
      subuserTwofaConfigsList.innerHTML = '';
      subuserTwofaConfigsList.appendChild(p);
      const twofaPaginationContainer = document.getElementById('subuserTwofaPagination');
      if (twofaPaginationContainer) {
        twofaPaginationContainer.classList.add('d-none');
        twofaPaginationContainer.setAttribute('hidden', '');
      }
      return;
    }
    
    subuserTwofaConfigsList.innerHTML = '';
    
    configs.forEach(config => {
      const emailsList = config.emails_list || [];
      const emailsDisplay = emailsList.length > 0 ? emailsList.join(', ') : config.emails || '';
      
      const itemDiv = document.createElement('div');
      itemDiv.className = 'regex-item';
      itemDiv.setAttribute('data-emails', emailsDisplay.toLowerCase());

      const rowDiv = document.createElement('div');
      rowDiv.className = 'd-flex justify-content-between align-items-center subuser-twofa-config-row';

      const contentDiv = document.createElement('div');
      contentDiv.className = 'flex-grow-1';
      
      const emailDiv = document.createElement('div');
      emailDiv.className = 'regex-description';
      emailDiv.textContent = emailsDisplay;
      contentDiv.appendChild(emailDiv);
      
      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'd-flex gap-05 align-items-center subuser-twofa-config-actions flex-shrink-0';

      const lookupBtn = document.createElement('button');
      lookupBtn.type = 'button';
      lookupBtn.className = 'btn-blue lookup-subuser-twofa-config row-icon-btn';
      lookupBtn.title = 'Buscar 2FA';
      lookupBtn.setAttribute('aria-label', 'Buscar 2FA');
      const lookupIcon = document.createElement('i');
      lookupIcon.className = 'fas fa-search';
      lookupIcon.setAttribute('aria-hidden', 'true');
      lookupBtn.appendChild(lookupIcon);
      lookupBtn.addEventListener('click', function() {
        if (window.TwoFALookup) {
          window.TwoFALookup.open(emailsDisplay);
        }
      });

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-orange edit-subuser-twofa-config row-icon-btn';
      editBtn.setAttribute('data-config-id', config.id);
      editBtn.title = 'Editar';
      editBtn.setAttribute('aria-label', 'Editar');
      const editIcon = document.createElement('i');
      editIcon.className = 'fas fa-pen';
      editIcon.setAttribute('aria-hidden', 'true');
      editBtn.appendChild(editIcon);
      editBtn.addEventListener('click', function() {
        editSubuserTwofaConfig(config.id);
      });
      
      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn-red btn-small delete-subuser-twofa-config';
      deleteBtn.setAttribute('data-id', config.id);
      deleteBtn.title = 'Eliminar';
      const deleteIcon = document.createElement('i');
      deleteIcon.className = 'fas fa-trash';
      deleteBtn.appendChild(deleteIcon);
      deleteBtn.addEventListener('click', function() {
        deleteSubuserTwofaConfig(config.id);
      });
      
      actionsDiv.appendChild(lookupBtn);
      actionsDiv.appendChild(editBtn);
      actionsDiv.appendChild(deleteBtn);
      
      rowDiv.appendChild(contentDiv);
      rowDiv.appendChild(actionsDiv);
      itemDiv.appendChild(rowDiv);
      subuserTwofaConfigsList.appendChild(itemDiv);
    });
    
    renderSubuserTwofaPage();
  }
  
  // Elementos del modal de edición
  const subuserTwofaEditModal = document.getElementById('subuser-twofa-edit-modal');
  const subuserTwofaEditForm = document.getElementById('subuser-twofa-edit-form');
  const subuserEditTwofaConfigId = document.getElementById('subuser-edit-twofa-config-id');
  const subuserEditTwofaEmailsInput = document.getElementById('subuser-edit-twofa-emails-input');
  const subuserEditTwofaSecretInput = document.getElementById('subuser-edit-twofa-secret-input');
  const subuserEditTwofaQrFile = document.getElementById('subuser-edit-twofa-qr-file');
  const subuserEditTwofaQrPreview = document.getElementById('subuser-edit-twofa-qr-preview');
  const subuserEditTwofaSecretDisplay = document.getElementById('subuser-edit-twofa-secret-display');
  const subuserEditTwofaSecretDisplayValue = document.getElementById('subuser-edit-twofa-secret-display-value');
  const subuserEditTwofaUploadQrBtn = document.getElementById('subuser-edit-twofa-upload-qr-btn');
  const subuserEditTwofaSaveBtn = document.getElementById('subuser-edit-twofa-save-btn');
  const subuserEditTwofaCancelBtn = document.getElementById('subuser-edit-twofa-cancel-btn');
  const subuserEditTwofaMessage = document.getElementById('subuser-edit-twofa-message');
  const subuserCloseEditTwofaModal = document.getElementById('subuser-close-edit-twofa-modal');
  
  let subuserCurrentEditSecret = null;
  
  // Función para mostrar mensaje en el modal
  function showSubuserEditTwofaMessage(message, type = 'success') {
    if (!subuserEditTwofaMessage) return;
    subuserEditTwofaMessage.textContent = message;
    subuserEditTwofaMessage.className = `mt-05 text-center text-${type === 'error' ? 'danger' : type === 'success' ? 'success' : 'info'}`;
    setTimeout(() => {
      subuserEditTwofaMessage.textContent = '';
      subuserEditTwofaMessage.className = 'mt-05 text-center';
    }, 5000);
  }
  
  // Función para resetear formulario del modal
  function resetSubuserEditTwofaForm() {
    if (subuserEditTwofaEmailsInput) subuserEditTwofaEmailsInput.value = '';
    if (subuserEditTwofaConfigId) subuserEditTwofaConfigId.value = '';
    if (subuserEditTwofaSecretInput) subuserEditTwofaSecretInput.value = '';
    if (subuserEditTwofaQrFile) subuserEditTwofaQrFile.value = '';
    subuserCurrentEditSecret = null;
    if (subuserEditTwofaSecretDisplay) {
      if (subuserEditTwofaSecretDisplayValue) subuserEditTwofaSecretDisplayValue.textContent = '';
    }
    if (subuserEditTwofaQrPreview) {
      subuserEditTwofaQrPreview.innerHTML = '';
      subuserEditTwofaQrPreview.classList.add('d-none');
    }
  }
  
  // Función para abrir modal de edición
  function openSubuserEditTwofaModal() {
    if (subuserTwofaEditModal) {
      subuserTwofaEditModal.classList.remove('d-none');
    }
  }
  
  // Función para cerrar modal de edición
  function closeSubuserEditTwofaModal() {
    if (subuserTwofaEditModal) {
      subuserTwofaEditModal.classList.add('d-none');
    }
    resetSubuserEditTwofaForm();
  }
  
  // Función para editar configuración (carga el secreto completo desde el servidor)
  async function editSubuserTwofaConfig(configId) {
    const config = subuserCurrentConfigs.find(c => c.id == configId);
    if (!config) {
      showSubuserTwofaMessage('Configuración no encontrada', 'error');
      return;
    }

    if (subuserEditTwofaConfigId) subuserEditTwofaConfigId.value = config.id;
    if (subuserEditTwofaEmailsInput) {
      const emailsList = config.emails_list || [];
      subuserEditTwofaEmailsInput.value =
        emailsList.length > 0 ? emailsList.join(', ') : config.emails || '';
    }
    if (subuserEditTwofaSecretInput) subuserEditTwofaSecretInput.value = '';
    subuserCurrentEditSecret = null;
    if (subuserEditTwofaSecretDisplay && subuserEditTwofaSecretDisplayValue) {
      subuserEditTwofaSecretDisplayValue.textContent = 'Cargando…';
      subuserEditTwofaSecretDisplay.classList.remove('d-none');
    }

    openSubuserEditTwofaModal();

    try {
      const response = await fetch(`/subusers/twofa-configs/${configId}`, {
        method: 'GET',
        headers: {
          'X-CSRFToken': getCsrfToken()
        },
        credentials: 'same-origin'
      });
      const data = await response.json().catch(function () { return {}; });
      if (!response.ok || !data.success || !data.config) {
        showSubuserEditTwofaMessage(
          (data && (data.error || data.message)) || 'No se pudo cargar el secreto 2FA',
          'error'
        );
        return;
      }

      const secret = data.config.secret_key || '';
      subuserCurrentEditSecret = secret;
      if (subuserEditTwofaSecretInput) {
        subuserEditTwofaSecretInput.value = secret;
      }
      if (subuserEditTwofaSecretDisplay && subuserEditTwofaSecretDisplayValue) {
        subuserEditTwofaSecretDisplayValue.textContent = secret;
        subuserEditTwofaSecretDisplay.classList.remove('d-none');
      }

      const idx = subuserCurrentConfigs.findIndex(c => c.id == configId);
      if (idx >= 0) {
        subuserCurrentConfigs[idx] = Object.assign({}, subuserCurrentConfigs[idx], {
          emails: data.config.emails,
          emails_list: data.config.emails_list,
          secret_key: secret
        });
      }
    } catch (err) {
      showSubuserEditTwofaMessage(
        'Error al cargar el secreto 2FA: ' + (err && err.message ? err.message : err),
        'error'
      );
    }
  }
  
  // Función para eliminar configuración
  async function deleteSubuserTwofaConfig(configId) {
    if (!confirm('¿Estás seguro de eliminar esta configuración 2FA?')) {
      return;
    }
    
    try {
      const response = await fetch(`/subusers/twofa-configs/${configId}`, {
        method: 'DELETE',
        headers: {
          'X-CSRFToken': getCsrfToken()
        }
      });
      
      const data = await response.json();
      
      if (data.success) {
        showSubuserTwofaMessage(data.message || 'Configuración eliminada correctamente', 'success');
        loadSubuserTwofaConfigs();
      } else {
        showSubuserTwofaMessage(data.error || 'Error al eliminar la configuración', 'error');
      }
    } catch (error) {
      showSubuserTwofaMessage('Error al eliminar: ' + error.message, 'error');
    }
  }
  
  if (subuserEditTwofaUploadQrBtn && subuserEditTwofaUploadQrBtn.tagName === 'BUTTON') {
    subuserEditTwofaUploadQrBtn.addEventListener('click', function() {
      if (subuserEditTwofaQrFile) {
        subuserEditTwofaQrFile.click();
      }
    });
  }
  
  // Manejar selección de archivo QR en el modal de edición
  if (subuserEditTwofaQrFile) {
    subuserEditTwofaQrFile.addEventListener('change', async function(e) {
      const file = e.target.files[0];
      if (!file) return;
      
      if (!file.type.startsWith('image/')) {
        showSubuserEditTwofaMessage('El archivo debe ser una imagen', 'error');
        return;
      }
      
      try {
        const formData = new FormData();
        formData.append('qr_file', file);
        
        const response = await fetch('/subusers/twofa-configs/read-qr', {
          method: 'POST',
          headers: {
            'X-CSRFToken': getCsrfToken()
          },
          body: formData
        });
        
        const data = await response.json();
        
        if (data.success && data.secret_key) {
          subuserCurrentEditSecret = data.secret_key;
          if (subuserEditTwofaSecretInput) {
            subuserEditTwofaSecretInput.value = subuserCurrentEditSecret;
          }
          if (subuserEditTwofaSecretDisplay && subuserEditTwofaSecretDisplayValue) {
            subuserEditTwofaSecretDisplayValue.textContent = subuserCurrentEditSecret;
            subuserEditTwofaSecretDisplay.classList.remove('d-none');
          }
          showSubuserEditTwofaMessage('QR code leído correctamente', 'success');
        } else {
          showSubuserEditTwofaMessage(data.error || 'Error al leer el código QR', 'error');
        }
      } catch (error) {
        showSubuserEditTwofaMessage('Error al procesar el QR: ' + error.message, 'error');
      }
    });
  }
  
  // Manejar entrada manual de secreto en el modal de edición
  if (subuserEditTwofaSecretInput) {
    subuserEditTwofaSecretInput.addEventListener('input', function(e) {
      // Normalizar: eliminar espacios, convertir a mayúsculas
      const secret = e.target.value.replace(/\s+/g, '').toUpperCase();
      if (secret && /^[A-Z0-9]{8,}$/.test(secret)) {
        subuserCurrentEditSecret = secret;
        if (subuserEditTwofaSecretDisplay && subuserEditTwofaSecretDisplayValue) {
          subuserEditTwofaSecretDisplayValue.textContent = subuserCurrentEditSecret;
          subuserEditTwofaSecretDisplay.classList.remove('d-none');
        }
      } else if (secret.length === 0) {
        if (!subuserCurrentEditSecret) {
          if (subuserEditTwofaSecretDisplay) subuserEditTwofaSecretDisplay.classList.add('d-none');
        }
      }
    });
  }
  
  // Manejar envío del formulario de edición
  if (subuserTwofaEditForm) {
    subuserTwofaEditForm.addEventListener('submit', async function(e) {
      e.preventDefault();
      
      const emails = subuserEditTwofaEmailsInput ? subuserEditTwofaEmailsInput.value.trim() : '';
      const configId = subuserEditTwofaConfigId ? subuserEditTwofaConfigId.value : '';
      
      if (!emails) {
        showSubuserEditTwofaMessage('Debes ingresar al menos un correo', 'error');
        return;
      }
      
      if (!configId) {
        showSubuserEditTwofaMessage('ID de configuración no encontrado', 'error');
        return;
      }
      
      // Normalizar: eliminar espacios, convertir a mayúsculas
      const secretFromInput = subuserEditTwofaSecretInput ? subuserEditTwofaSecretInput.value.replace(/\s+/g, '').toUpperCase() : '';
      let secretToUse = subuserCurrentEditSecret;
      
      if (secretFromInput && /^[A-Z0-9]{8,}$/.test(secretFromInput)) {
        secretToUse = secretFromInput;
      }
      
      if (!secretToUse) {
        showSubuserEditTwofaMessage('Debes proporcionar un secreto TOTP (ingresa el código manual o sube un QR)', 'error');
        return;
      }
      
      try {
        const response = await fetch(`/subusers/twofa-configs/${configId}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': getCsrfToken()
          },
          body: JSON.stringify({
            emails: emails,
            secret_key: secretToUse
          })
        });
        
        const data = await response.json();
        
        if (data.success) {
          showSubuserEditTwofaMessage(data.message || 'Configuración actualizada correctamente', 'success');
          setTimeout(() => {
            closeSubuserEditTwofaModal();
            loadSubuserTwofaConfigs();
          }, 1000);
        } else {
          showSubuserEditTwofaMessage(data.error || 'Error al actualizar la configuración', 'error');
        }
      } catch (error) {
        showSubuserEditTwofaMessage('Error al actualizar: ' + error.message, 'error');
      }
    });
  }
  
  // Manejar cerrar modal de edición
  if (subuserCloseEditTwofaModal) {
    subuserCloseEditTwofaModal.addEventListener('click', function() {
      closeSubuserEditTwofaModal();
    });
  }
  
  // Manejar cancelar en el modal de edición
  if (subuserEditTwofaCancelBtn) {
    subuserEditTwofaCancelBtn.addEventListener('click', function() {
      closeSubuserEditTwofaModal();
    });
  }
  
  // Cerrar modal al hacer click fuera de él
  if (subuserTwofaEditModal) {
    subuserTwofaEditModal.addEventListener('click', function(e) {
      if (e.target === subuserTwofaEditModal) {
        closeSubuserEditTwofaModal();
      }
    });
  }
  
  // Event listeners para búsqueda y paginación
  if (subuserSearchTwofaInput) {
    subuserSearchTwofaInput.addEventListener('input', filterSubuserTwofaConfigs);
    subuserSearchTwofaInput.addEventListener('search', function() {
      if (this.value === '') {
        filterSubuserTwofaConfigs();
      }
    });
  }
  
  if (subuserShowTwofaCount) {
    subuserShowTwofaCount.addEventListener('change', function() {
      subuserPerPage = this.value === 'all' ? 999999 : parseInt(this.value);
      subuserCurrentTwofaPage = 1;
      renderSubuserTwofaPage();
    });
  }
  
  if (subuserPrevTwofaPageBtn) {
    subuserPrevTwofaPageBtn.addEventListener('click', function() {
      if (subuserCurrentTwofaPage > 1) {
        subuserCurrentTwofaPage--;
        renderSubuserTwofaPage();
      }
    });
  }
  
  if (subuserNextTwofaPageBtn) {
    subuserNextTwofaPageBtn.addEventListener('click', function() {
      const filteredConfigs = getFilteredSubuserTwofaConfigs();
      const showCount = subuserShowTwofaCount ? subuserShowTwofaCount.value : '20';
      const totalPages = showCount === 'all' ? 1 : Math.ceil(filteredConfigs.length / subuserPerPage);
      if (subuserCurrentTwofaPage < totalPages) {
        subuserCurrentTwofaPage++;
        renderSubuserTwofaPage();
      }
    });
  }
  
  // Cargar configuraciones al iniciar (solo si la sección existe)
  if (subuserTwofaForm && subuserTwofaConfigsList) {
    loadSubuserTwofaConfigs();
  }
  } // Fin del bloque if que verifica si existe la sección de 2FA
  // ======= FIN GESTIÓN DE 2FA POR CORREO =======

  // ======= AÑADIR CORREOS MASIVAMENTE A SUB-USUARIOS =======
  const bulkAddEmailsToSubusersSearch = document.getElementById("bulkAddEmailsToSubusersSearch");
  const bulkAddEmailsToSubusersSearchResults = document.getElementById("bulkAddEmailsToSubusersSearchResults");
  const bulkAddEmailsToSubusersSelected = document.getElementById("bulkAddEmailsToSubusersSelected");
  const bulkAddEmailsToSubusersInput = document.getElementById("bulkAddEmailsToSubusersInput");
  const bulkAddEmailsToSubusersBtn = document.getElementById("bulkAddEmailsToSubusersBtn");
  const bulkAddEmailsToSubusersMessage = document.getElementById("bulkAddEmailsToSubusersMessage");

  const bulkSubuserSearchResults = document.getElementById("bulkSubuserSearchResults");
  const bulkSubuserSelected = document.getElementById("bulkSubuserSelected");
  const clearBulkSubuserSearchBtn = document.getElementById("clearBulkSubuserSearchBtn");
  const bulkEmailSearch = document.getElementById("bulkEmailSearch");
  const clearBulkEmailSearchBtn = document.getElementById("clearBulkEmailSearchBtn");
  const bulkLinkEmailList = document.getElementById("bulkLinkEmailList");

  const bulkEmailSearchResults = document.getElementById("bulkEmailSearchResults");
  const bulkEmailSelected = document.getElementById("bulkEmailSelected");
  let allSubusersForBulkAdd = [];
  let selectedSubuserIds = new Set();
  let allBulkEmails = [];
  let selectedBulkEmails = new Set();

  function paintMovePager(container, page, pages, go) {
    if (!container) return;
    while (container.firstChild) container.removeChild(container.firstChild);
    if (pages <= 1) return;
    if (page > 1) {
      const prev = document.createElement("button");
      prev.type = "button";
      prev.className = "btn-panel btn-blue";
      prev.textContent = "< Anterior";
      prev.addEventListener("click", function () { go(page - 1); });
      container.appendChild(prev);
    }
    const info = document.createElement("span");
    info.className = "mx-2";
    info.textContent = "Página " + page + " de " + pages;
    container.appendChild(info);
    if (page < pages) {
      const next = document.createElement("button");
      next.type = "button";
      next.className = "btn-panel btn-blue";
      next.textContent = "Siguiente >";
      next.addEventListener("click", function () { go(page + 1); });
      container.appendChild(next);
    }
  }

  function pageSlice(list, page, perValue) {
    const per = perValue === "all" ? list.length || 1 : (parseInt(perValue, 10) || list.length || 1);
    const pages = Math.max(1, Math.ceil(list.length / per));
    const safePage = Math.min(Math.max(page, 1), pages);
    const start = (safePage - 1) * per;
    return { rows: list.slice(start, start + per), page: safePage, pages: pages };
  }

  function syncBulkSearchClear(input, button) {
    if (button && input) button.classList.toggle("show", !!input.value.trim());
  }

  function renderBulkSubuserSelected() {
    if (!bulkSubuserSelected) return;
    bulkSubuserSelected.textContent = "";
    Array.from(selectedSubuserIds).forEach(function (id) {
      const subuser = allSubusersForBulkAdd.find(function (item) { return item.id === id; });
      if (!subuser) return;
      const tag = document.createElement("div");
      tag.className = "bulk-add-emails-selected-user-tag";
      const label = document.createElement("span");
      label.textContent = subuser.username + (subuser.full_name ? " (" + subuser.full_name + ")" : "");
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.setAttribute("aria-label", "Quitar sub-usuario");
      const icon = document.createElement("i");
      icon.className = "fas fa-times";
      removeBtn.appendChild(icon);
      removeBtn.addEventListener("click", function () {
        selectedSubuserIds.delete(id);
        renderBulkSubuserSelected();
        renderBulkSubuserList();
      });
      tag.appendChild(label);
      tag.appendChild(removeBtn);
      bulkSubuserSelected.appendChild(tag);
    });
  }

  function renderBulkSubuserList() {
    if (!bulkSubuserSearchResults) return;
    const query = bulkAddEmailsToSubusersSearch ? bulkAddEmailsToSubusersSearch.value.trim().toLowerCase() : "";
    bulkSubuserSearchResults.textContent = "";
    if (!query) return;
    const filtered = allSubusersForBulkAdd.filter(function (subuser) {
      if (selectedSubuserIds.has(subuser.id)) return false;
      const name = String(subuser.username || "").toLowerCase();
      const full = String(subuser.full_name || "").toLowerCase();
      return name.indexOf(query) !== -1 || full.indexOf(query) !== -1;
    });
    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.className = "text-secondary text-small mb-0";
      empty.textContent = "No se encontraron sub-usuarios.";
      bulkSubuserSearchResults.appendChild(empty);
      return;
    }
    filtered.forEach(function (subuser) {
      const row = document.createElement("div");
      row.className = "bulk-add-emails-user-item";
      const label = document.createElement("span");
      label.textContent = subuser.username + (subuser.full_name ? " (" + subuser.full_name + ")" : "");
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "btn-blue btn-small";
      addBtn.textContent = "Seleccionar";
      addBtn.addEventListener("click", function () {
        selectedSubuserIds.add(subuser.id);
        renderBulkSubuserSelected();
        renderBulkSubuserList();
      });
      row.appendChild(label);
      row.appendChild(addBtn);
      bulkSubuserSearchResults.appendChild(row);
    });
  }

  function renderBulkEmailSelected() {
    if (!bulkEmailSelected) return;
    bulkEmailSelected.textContent = "";
    Array.from(selectedBulkEmails).forEach(function (email) {
      const tag = document.createElement("div");
      tag.className = "bulk-add-emails-selected-user-tag";
      const label = document.createElement("span");
      label.textContent = email;
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.setAttribute("aria-label", "Quitar correo");
      const icon = document.createElement("i");
      icon.className = "fas fa-times";
      removeBtn.appendChild(icon);
      removeBtn.addEventListener("click", function () {
        selectedBulkEmails.delete(email);
        renderBulkEmailSelected();
        renderBulkEmailList();
      });
      tag.appendChild(label);
      tag.appendChild(removeBtn);
      bulkEmailSelected.appendChild(tag);
    });
  }

  function renderBulkEmailList() {
    if (!bulkEmailSearchResults) return;
    const query = bulkEmailSearch ? bulkEmailSearch.value.trim().toLowerCase() : "";
    bulkEmailSearchResults.textContent = "";
    if (!query) return;
    const filtered = allBulkEmails.filter(function (email) {
      if (selectedBulkEmails.has(email)) return false;
      return email.indexOf(query) !== -1;
    });
    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.className = "text-secondary text-small mb-0";
      empty.textContent = "No se encontraron correos.";
      bulkEmailSearchResults.appendChild(empty);
      return;
    }
    filtered.forEach(function (email) {
      const row = document.createElement("div");
      row.className = "bulk-add-emails-user-item";
      const label = document.createElement("span");
      label.textContent = email;
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "btn-blue btn-small";
      addBtn.textContent = "Seleccionar";
      addBtn.addEventListener("click", function () {
        selectedBulkEmails.add(email);
        renderBulkEmailSelected();
        renderBulkEmailList();
      });
      row.appendChild(label);
      row.appendChild(addBtn);
      bulkEmailSearchResults.appendChild(row);
    });
  }

  if (bulkAddEmailsToSubusersSearch) {
    fetch("/subusers/search_subusers_for_bulk_add_ajax?query=", {
      method: "GET",
      headers: { "X-CSRFToken": getCsrfToken() }
    })
    .then(res => res.json())
    .then(data => {
      if (data.status === "ok") {
        allSubusersForBulkAdd = data.subusers || [];
        renderBulkSubuserSelected();
        renderBulkSubuserList();
      }
    })
    .catch(err => console.error("Error cargando sub-usuarios:", err));

    bulkAddEmailsToSubusersSearch.addEventListener("input", function () {
      syncBulkSearchClear(bulkAddEmailsToSubusersSearch, clearBulkSubuserSearchBtn);
      renderBulkSubuserList();
    });
  }
  if (clearBulkSubuserSearchBtn && bulkAddEmailsToSubusersSearch) {
    clearBulkSubuserSearchBtn.addEventListener("click", function (e) {
      e.preventDefault();
      bulkAddEmailsToSubusersSearch.value = "";
      syncBulkSearchClear(bulkAddEmailsToSubusersSearch, clearBulkSubuserSearchBtn);
      renderBulkSubuserList();
      bulkAddEmailsToSubusersSearch.focus();
    });
  }
  if (bulkEmailSearch) {
    bulkEmailSearch.addEventListener("input", function () {
      syncBulkSearchClear(bulkEmailSearch, clearBulkEmailSearchBtn);
      renderBulkEmailList();
    });
  }
  if (clearBulkEmailSearchBtn && bulkEmailSearch) {
    clearBulkEmailSearchBtn.addEventListener("click", function (e) {
      e.preventDefault();
      bulkEmailSearch.value = "";
      syncBulkSearchClear(bulkEmailSearch, clearBulkEmailSearchBtn);
      renderBulkEmailList();
      bulkEmailSearch.focus();
    });
  }
  if (bulkLinkEmailList) {
    allBulkEmails = Array.from(bulkLinkEmailList.querySelectorAll(".bulk-link-email-check"))
      .map(function (box) { return (box.value || "").trim().toLowerCase(); })
      .filter(function (email) { return email && email.indexOf("@") !== -1; });
  }
  renderBulkEmailSelected();
  renderBulkEmailList();

  // Añadir correos masivamente
  if (bulkAddEmailsToSubusersBtn && bulkAddEmailsToSubusersMessage) {
    bulkAddEmailsToSubusersBtn.addEventListener("click", function() {
      if (selectedSubuserIds.size === 0) {
        bulkAddEmailsToSubusersMessage.textContent = "Selecciona al menos un sub-usuario.";
        bulkAddEmailsToSubusersMessage.className = "mt-05 text-center text-color-orange";
        return;
      }

      const emailsToAdd = Array.from(selectedBulkEmails);
      if (!emailsToAdd.length) {
        bulkAddEmailsToSubusersMessage.textContent = "Selecciona al menos un correo guardado.";
        bulkAddEmailsToSubusersMessage.className = "mt-05 text-center text-color-orange";
        return;
      }

      bulkAddEmailsToSubusersMessage.textContent = "Añadiendo correos...";
      bulkAddEmailsToSubusersMessage.className = "mt-05 text-center text-color-orange";
      bulkAddEmailsToSubusersBtn.disabled = true;
      bulkAddEmailsToSubusersBtn.textContent = "Procesando...";

      fetch("/subusers/bulk_add_emails_to_subusers_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify({
          subuser_ids: Array.from(selectedSubuserIds),
          emails: emailsToAdd
        })
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "ok") {
          bulkAddEmailsToSubusersMessage.textContent = data.message || `Correos añadidos correctamente. ${data.added_count || 0} añadidos, ${data.skipped_count || 0} omitidos.`;
          bulkAddEmailsToSubusersMessage.className = "mt-05 text-center text-color-green";
          selectedBulkEmails.clear();
          renderBulkEmailSelected();
          renderBulkEmailList();
        } else {
          throw new Error(data.message || "Error desconocido");
        }
      })
      .catch(err => {
        bulkAddEmailsToSubusersMessage.textContent = `Error: ${err.message}`;
        bulkAddEmailsToSubusersMessage.className = "mt-05 text-center text-color-red";
      })
      .finally(() => {
        bulkAddEmailsToSubusersBtn.disabled = false;
        bulkAddEmailsToSubusersBtn.textContent = "Añadir Correos a los sub-usuarios";
      });
    });
  }
  // ======= FIN AÑADIR CORREOS MASIVAMENTE A SUB-USUARIOS =======

  // ======= PLATAFORMAS Y PRECIOS GLOBAL (se aplica a todos los sub-usuarios) =======
  (function initSubuserCatalogGlobalModal() {
    const openBtn = document.getElementById('btnSubuserCatalogGlobal');
    const modal = document.getElementById('subuserCatalogGlobalModal');
    const overlay = document.getElementById('subuserCatalogGlobalOverlay');
    const tbody = document.getElementById('subuserCatalogGlobalTableBody');
    const markupInput = document.getElementById('subuserCatalogGlobalMarkup');
    const currencyEl = document.getElementById('subuserCatalogGlobalCurrency');
    const statusEl = document.getElementById('subuserCatalogGlobalStatus');
    const saveBtn = document.getElementById('saveSubuserCatalogGlobalBtn');
    if (!openBtn || !modal || !tbody || !markupInput) return;

    const catalogUrl = openBtn.getAttribute('data-catalog-url') || '';
    let currencyLabel = 'COP';

    function formatPrice(n, cur) {
      const x = Number(n);
      if (!isFinite(x)) return '—';
      if ((cur || currencyLabel) === 'USD') {
        return '$' + (Math.abs(x - Math.round(x)) < 1e-9 ? String(Math.round(x)) : x.toFixed(2));
      }
      return '$' + Math.round(x).toLocaleString('es-CO');
    }

    function roundSale(n, cur) {
      const x = Number(n);
      if (!isFinite(x) || x < 0) return 0;
      if ((cur || currencyLabel) === 'USD') return Math.round(x * 100) / 100;
      return Math.round(x);
    }

    function setStatus(text, isError) {
      if (!statusEl) return;
      statusEl.textContent = text || '';
      statusEl.style.color = isError ? '#b91c1c' : '#15803d';
    }

    function showModal(show) {
      modal.hidden = !show;
      modal.style.display = show ? 'block' : 'none';
      if (overlay) {
        overlay.hidden = !show;
        overlay.style.display = show ? 'block' : 'none';
      }
    }

    function currentMarkup() {
      const n = Number(String(markupInput.value || '').replace(',', '.'));
      return isFinite(n) && n >= 0 ? n : 0;
    }

    function applyMarkupToAutoRows() {
      const markup = currentMarkup();
      tbody.querySelectorAll('tr').forEach(function (row) {
        if (row.getAttribute('data-manual') === '1') return;
        const parent = Number(row.getAttribute('data-parent-price') || 0);
        const saleInput = row.querySelector('.subuser-catalog-sale');
        if (!saleInput) return;
        saleInput.value = roundSale(parent + markup, currencyLabel);
      });
    }

    function renderRows(products) {
      tbody.innerHTML = (products || []).map(function (p) {
        const parent = Number(p.parent_price || 0);
        const sale = Number(p.sale_price || 0);
        const manual = !!p.manual;
        const pid = String(p.id);
        const enabledId = 'subuser_catalog_global_enabled_' + pid;
        const saleId = 'subuser_catalog_global_sale_' + pid;
        const safeName = String(p.name || '').replace(/[&<>"]/g, function (c) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
          });
        const ariaName = String(p.name || 'plataforma').replace(/"/g, "'");
        return (
          '<tr data-id="' + p.id + '" data-parent-price="' + parent + '" data-manual="' + (manual ? '1' : '0') + '"' +
          (manual ? ' class="is-manual"' : '') + '>' +
          '<td class="subuser-catalog-platform-cell">' +
          '<input type="checkbox" class="subuser-catalog-enabled" id="' + enabledId + '" name="' + enabledId + '"' +
          ' aria-label="Mostrar ' + ariaName + '"' +
          (p.enabled ? ' checked' : '') + '>' +
          '<span class="subuser-catalog-platform-name">' + safeName + '</span></td>' +
          '<td>' + formatPrice(parent, currencyLabel) + '</td>' +
          '<td><input type="number" class="subuser-catalog-sale" id="' + saleId + '" name="' + saleId + '" min="' + parent + '" step="' +
          (currencyLabel === 'USD' ? '0.01' : '1') + '" value="' + sale + '"></td>' +
          '</tr>'
        );
      }).join('');
    }

    function loadCatalog() {
      if (!catalogUrl) return;
      setStatus('Cargando…', false);
      fetch(catalogUrl, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (!data || data.status !== 'ok') {
            throw new Error(data && data.message ? data.message : 'No se pudo cargar el catálogo global.');
          }
          currencyLabel = data.currency_label || data.tipo_precio || 'COP';
          if (currencyEl) currencyEl.textContent = currencyLabel;
          markupInput.value = data.markup != null ? data.markup : data.default_markup;
          renderRows(data.products || []);
          setStatus('', false);
          showModal(true);
        })
        .catch(function (err) {
          setStatus(err.message || 'Error de red.', true);
          showModal(true);
        });
    }

    tbody.addEventListener('input', function (ev) {
      const input = ev.target.closest('.subuser-catalog-sale');
      if (!input) return;
      const row = input.closest('tr');
      if (!row) return;
      row.setAttribute('data-manual', '1');
      row.classList.add('is-manual');
    });

    markupInput.addEventListener('input', applyMarkupToAutoRows);

    openBtn.addEventListener('click', function (e) {
      e.preventDefault();
      loadCatalog();
    });

    function closeModal() {
      showModal(false);
      setStatus('', false);
    }

    const closeBtn = document.getElementById('closeSubuserCatalogGlobalBtn');
    const cancelBtn = document.getElementById('cancelSubuserCatalogGlobalBtn');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeModal);
    if (overlay) overlay.addEventListener('click', closeModal);

    if (saveBtn) {
      saveBtn.addEventListener('click', function (e) {
        e.preventDefault();
        const markup = currentMarkup();
        const products = [];
        let invalid = '';
        tbody.querySelectorAll('tr').forEach(function (row) {
          const parent = Number(row.getAttribute('data-parent-price') || 0);
          const saleInput = row.querySelector('.subuser-catalog-sale');
          const enabled = !!(row.querySelector('.subuser-catalog-enabled') || {}).checked;
          const sale = roundSale(saleInput ? saleInput.value : 0, currencyLabel);
          if (sale < parent) {
            invalid = 'Hay un precio menor que el precio real. Corrígelo antes de guardar.';
          }
          const isManual = row.getAttribute('data-manual') === '1';
          products.push({
            id: parseInt(row.getAttribute('data-id'), 10),
            enabled: enabled,
            manual: isManual,
            manual_price: isManual ? sale : null
          });
        });
        if (invalid) {
          setStatus(invalid, true);
          return;
        }
        if (!window.confirm('Esto sobrescribe las plataformas y precios de TODOS tus sub-usuarios. ¿Continuar?')) {
          return;
        }
        setStatus('Guardando…', false);
        saveBtn.disabled = true;
        fetch(catalogUrl, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': getCsrfToken(),
            Accept: 'application/json'
          },
          body: JSON.stringify({ markup: markup, products: products })
        })
          .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, data: j }; }); })
          .then(function (res) {
            if (!res.ok || !res.data || res.data.status !== 'ok') {
              throw new Error((res.data && res.data.message) || 'No se pudo guardar.');
            }
            setStatus(res.data.message || 'Catálogo global guardado.', false);
            setTimeout(closeModal, 1200);
          })
          .catch(function (err) {
            setStatus(err.message || 'Error de red.', true);
          })
          .finally(function () {
            saveBtn.disabled = false;
          });
      });
    }
  })();

  (function initSubuserCatalogGlobalInfoModal() {
    const infoBtn = document.getElementById('subuserCatalogGlobalInfoBtn');
    const infoModal = document.getElementById('subuserCatalogGlobalInfoModal');
    const closeInfoBtn = document.getElementById('closeSubuserCatalogGlobalInfoBtn');
    const okInfoBtn = document.getElementById('okSubuserCatalogGlobalInfoBtn');
    if (!infoBtn || !infoModal) return;

    function openInfoModal() {
      infoModal.removeAttribute('hidden');
      infoModal.classList.remove('popup-hide');
      infoModal.classList.add('popup-show');
    }

    function closeInfoModal() {
      infoModal.classList.remove('popup-show');
      infoModal.classList.add('popup-hide');
      infoModal.setAttribute('hidden', '');
    }

    infoBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openInfoModal();
    });
    if (closeInfoBtn) closeInfoBtn.addEventListener('click', closeInfoModal);
    if (okInfoBtn) okInfoBtn.addEventListener('click', closeInfoModal);

    document.addEventListener('mousedown', function (e) {
      if (!infoModal.classList.contains('popup-show')) return;
      if (infoModal.contains(e.target)) return;
      if (infoBtn.contains(e.target)) return;
      closeInfoModal();
    });
  })();
  // ======= FIN PLATAFORMAS Y PRECIOS GLOBAL =======

  (function initSubuserCodigosModal() {
    const overlay = document.getElementById("subuserCodigosModal");
    const body = document.getElementById("subuserCodigosBody");
    const title = document.getElementById("subuserCodigosTitle");
    const status = document.getElementById("subuserCodigosStatus");
    const markAll = document.getElementById("subuserCodigosMarkAll");
    const unmarkAll = document.getElementById("subuserCodigosUnmarkAll");
    const saveBtn = document.getElementById("subuserCodigosSave");
    const closeBtn = document.getElementById("subuserCodigosClose");
    let currentSubId = null;

    function setStatus(text, danger) {
      if (!status) return;
      status.textContent = text || "";
      status.className = "videos-prod-modal-status m-0" + (danger ? " text-danger" : " text-secondary");
    }

    function close() {
      if (overlay) overlay.classList.add("d-none");
      currentSubId = null;
      if (status) {
        status.textContent = "";
        status.className = "videos-prod-modal-status m-0";
      }
    }

    function appendRow(item, kind, stripe) {
      const row = document.createElement("tr");
      row.className = "videos-prod-item" + (stripe ? " videos-prod-item--alt" : "");
      const nameCell = document.createElement("td");
      nameCell.textContent = item.title || "";
      const checkCell = document.createElement("td");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.dataset.kind = kind;
      box.dataset.itemId = String(item.id);
      box.checked = !!item.checked;
      checkCell.appendChild(box);
      row.appendChild(nameCell);
      row.appendChild(checkCell);
      body.appendChild(row);
    }

    function paint(data) {
      if (!body) return;
      body.replaceChildren();
      let stripe = 0;
      appendRow({ id: 0, title: "Consultar 2FA en las plataformas", checked: data.consult_2fa !== false }, "consult_2fa", stripe % 2 === 1);
      stripe += 1;
      appendRow({ id: 0, title: "Consultar mensajes de texto", checked: data.consult_sms !== false }, "consult_sms", stripe % 2 === 1);
      stripe += 1;
      const regexes = data.regexes || [];
      const filters = data.filters || [];
      regexes.forEach(function (item) {
        appendRow(item, "regex", stripe % 2 === 1);
        stripe += 1;
      });
      filters.forEach(function (item) {
        appendRow(item, "filter", stripe % 2 === 1);
        stripe += 1;
      });
      if (!regexes.length && !filters.length) {
        const empty = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 2;
        cell.textContent = "No hay códigos vinculados.";
        empty.appendChild(cell);
        body.appendChild(empty);
      }
    }

    function open(subId, username) {
      if (!overlay || !body) return;
      currentSubId = subId;
      if (title) {
        title.replaceChildren();
        const titleIcon = document.createElement("i");
        titleIcon.className = "fas fa-code";
        titleIcon.setAttribute("aria-hidden", "true");
        title.appendChild(titleIcon);
        title.appendChild(document.createTextNode(" Códigos-" + (username || "")));
      }
      setStatus("Cargando...", false);
      body.replaceChildren();
      overlay.classList.remove("d-none");
      fetch("/subusers/subuser_codigos/" + encodeURIComponent(subId), {
        credentials: "same-origin",
        headers: { Accept: "application/json", "X-CSRFToken": getCsrfToken() }
      })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          if (!data || data.status !== "ok") {
            throw new Error((data && data.message) || "No se pudo cargar.");
          }
          setStatus("", false);
          paint(data);
        })
        .catch(function (err) {
          setStatus(err.message || "No se pudo cargar.", true);
        });
    }

    function collectedIds(kind) {
      const ids = [];
      if (!body) return ids;
      body.querySelectorAll('input[type="checkbox"][data-kind="' + kind + '"]').forEach(function (box) {
        if (box.checked) ids.push(parseInt(box.dataset.itemId, 10));
      });
      return ids;
    }

    function save() {
      if (!currentSubId) return;
      if (saveBtn) saveBtn.disabled = true;
      setStatus("Guardando...", false);
      fetch("/subusers/subuser_codigos/" + encodeURIComponent(currentSubId), {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify({
          regex_ids: collectedIds("regex"),
          filter_ids: collectedIds("filter"),
          consult_2fa: !!(body.querySelector('input[type="checkbox"][data-kind="consult_2fa"]') || {}).checked,
          consult_sms: !!(body.querySelector('input[type="checkbox"][data-kind="consult_sms"]') || {}).checked
        })
      })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          if (!data || data.status !== "ok") {
            throw new Error((data && data.message) || "No se pudo guardar.");
          }
          close();
        })
        .catch(function (err) {
          setStatus(err.message || "No se pudo guardar.", true);
        })
        .finally(function () {
          if (saveBtn) saveBtn.disabled = false;
        });
    }

    if (closeBtn) closeBtn.addEventListener("click", close);
    if (markAll) {
      markAll.addEventListener("click", function () {
        if (!body) return;
        body.querySelectorAll('input[type="checkbox"]').forEach(function (box) { box.checked = true; });
      });
    }
    if (unmarkAll) {
      unmarkAll.addEventListener("click", function () {
        if (!body) return;
        body.querySelectorAll('input[type="checkbox"]').forEach(function (box) { box.checked = false; });
      });
    }
    if (saveBtn) saveBtn.addEventListener("click", save);
    if (overlay) {
      overlay.addEventListener("click", function (event) {
        if (event.target === overlay) close();
      });
    }

    window.SubuserCodigosModal = { open: open, close: close };
  })();


}); // Fin DOMContentLoaded 
