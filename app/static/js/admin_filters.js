// admin_filters.js

document.addEventListener("DOMContentLoaded", function() {
  const filterSearchForm = document.getElementById("filterSearchForm");
  const filterSearchInput = document.getElementById("filterSearchInput");
  const filterListContainer = document.getElementById("filter-list");

  // Botones Volver al Panel (podrían existir ambos)
  const btnVolverPanelTop = document.getElementById("btnVolverPanelTopFilter");
  const btnVolverPanelBottom = document.getElementById("btnVolverPanelBottomFilter");

  // ===================================
  // FILTROS
  // ===================================

  if (filterSearchForm && filterSearchInput && filterListContainer) {
    filterSearchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      filterSearchInput.value = "";
      fetch(`/admin/search_filters_ajax?query=`, {
        method: "GET",
        headers: { "X-CSRFToken": getCsrfToken() }
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "error") {
          alert("Error: " + data.message);
          return;
        }
        filterListContainer.innerHTML = renderFilterItems(data.filters);
      })
      .catch(err => {});
    });
  }

  function reloadFilterList() {
    const query = filterSearchInput ? filterSearchInput.value.trim() : "";
    return fetch(`/admin/search_filters_ajax?query=${encodeURIComponent(query)}`, {
      method: "GET",
      headers: { "X-CSRFToken": getCsrfToken() }
    })
    .then(res => res.json())
    .then(data => {
      if (data.status !== "ok") {
        throw new Error(data.message || "Error recargando lista");
      }
      if (filterListContainer) {
        filterListContainer.innerHTML = renderFilterItems(data.filters);
      }
    });
  }

  // --- Búsqueda instantánea de filtros ---
  if (filterSearchInput && filterListContainer) {
    let searchTimeout = null;
    filterSearchInput.addEventListener('input', function() {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        const query = filterSearchInput.value.trim();
        fetch(`/admin/search_filters_ajax?query=${encodeURIComponent(query)}`, {
          method: "GET",
          headers: { "X-CSRFToken": getCsrfToken() }
        })
        .then(res => res.json())
        .then(data => {
          if (data.status === "error") {
            alert("Error: " + data.message);
            return;
          }
          filterListContainer.innerHTML = renderFilterItems(data.filters);
        })
        .catch(err => {});
      }, 200);
    });
  }

  function attrEscape(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;");
  }

  function accessButtonsHtml(kind, item) {
    const title = attrEscape(item.description || "");
    return `
            <button
              type="button"
              class="btn-panel btn-blue row-icon-btn regex-filter-access-btn"
              data-kind="${kind}"
              data-scope="users"
              data-id="${item.id}"
              data-title="${title}"
              title="Usuarios"
              aria-label="Usuarios"
            >
              <i class="fas fa-users" aria-hidden="true"></i>
            </button>
            <button
              type="button"
              class="btn-panel btn-blue row-icon-btn regex-filter-access-btn"
              data-kind="${kind}"
              data-scope="subusers"
              data-id="${item.id}"
              data-title="${title}"
              title="Sub-usuarios"
              aria-label="Sub-usuarios"
            >
              <i class="fas fa-user-friends" aria-hidden="true"></i>
            </button>
    `;
  }

  function renderFilterItems(filters) {
    if (!filters || filters.length === 0) {
        return '<p>No se encontraron filtros.</p>';
    }
    let html = "";
    filters.forEach(f => {
      html += `
        <div class="filter-item">
          <strong>Remitente:</strong> ${f.sender || "(vacío)"}<br>
          <strong>Palabra Clave:</strong> ${f.keyword || "(vacío)"}<br>
          <strong>Descripción:</strong> ${f.description || "(vacío)"}<br>
          <strong>Cortar DESDE ARRIBA:</strong> ${f.cut_after_html || "(N/A)"}<br>
          <strong>Cortar DESDE ABAJO:</strong> ${f.cut_before_html || "(N/A)"}<br>
          <div class="mt-05"> 
            <button
              type="button"
              class="btn-orange mr-05 edit-filter-btn row-icon-btn"
              data-id="${f.id}"
              data-sender="${attrEscape(f.sender || "")}"
              data-keyword="${attrEscape(f.keyword || "")}"
              data-cut-after-html="${attrEscape(f.cut_after_html || "")}"
              data-cut-before-html="${attrEscape(f.cut_before_html || "")}"
              data-description="${attrEscape(f.description || "")}"
              data-enabled="${f.enabled ? "true" : "false"}"
              title="Editar"
              aria-label="Editar"
            >
              <i class="fas fa-pen" aria-hidden="true"></i>
            </button>
            ${accessButtonsHtml("filter", f)}
            ${stateSwitchHtml(!!f.enabled, 'toggle-filter mr-05', `data-id="${f.id}" data-enabled="${f.enabled ? 'true' : 'false'}"`)}
            <button
              type="button"
              class="btn-panel btn-red btn-sm delete-filter"
              data-id="${f.id}"
              title="Eliminar"
            >
              <i class="fas fa-trash"></i>
            </button>
          </div>
        </div>
      `;
    });
    return html;
  }

  document.addEventListener("click", (e) => {
    const target = e.target;

    const editBtn = target.closest(".edit-filter-btn");
    if (editBtn) {
        e.preventDefault();
        openFilterEditModal(editBtn);
        return;
    }

    // --- Botones Toggle (Filtro) --- 
    let isToggle = false;
    let toggleUrl = "";
    let toggleId = "";
    let currentlyEnabled = false;

    const filterToggle = target.closest(".toggle-filter");
    if (filterToggle) {
        isToggle = true;
        toggleUrl = "/admin/toggle_filter_ajax";
        toggleId = filterToggle.getAttribute("data-id");
        currentlyEnabled = (filterToggle.getAttribute("data-enabled") === "true");
    }

    if (isToggle) {
        e.preventDefault();
        const body = {};
        body.filter_id = toggleId;
        body.currently_enabled = currentlyEnabled;

        fetch(toggleUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-CSRFToken": getCsrfToken()
            },
            body: JSON.stringify(body)
        })
        .then(res => res.json())
        .then(data => {
            if (data.status === "ok") {
                reloadFilterList().catch(function () {
                    alert("Estado del filtro cambiado, pero hubo un error al recargar la lista.");
                });
            } else {
                alert("Error: " + data.message);
            }
        })
        .catch(err => {});
        return; // Detener procesamiento
    }

    // --- Botones Delete (Filtro) --- 
    if (target.classList.contains("delete-filter") || target.closest(".delete-filter")) {
        e.preventDefault();
        e.stopPropagation();
        const button = target.classList.contains("delete-filter") ? target : target.closest(".delete-filter");
        const deleteId = button.getAttribute("data-id");
        
        if (!confirm("¿Deseas eliminar este filtro?")) return;
        
        // Feedback visual inmediato
        button.disabled = true;
        const originalHTML = button.innerHTML;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        
        fetch("/admin/delete_filter_ajax", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": getCsrfToken()
          },
          body: JSON.stringify({ filter_id: deleteId })
        })
        .then(res => res.json())
        .then(data => {
          if (data.status === "ok") {
             reloadFilterList().catch(function () {
                  alert("Filtro eliminado, pero hubo un error al recargar la lista.");
              });
          } else {
            alert("Error: " + data.message);
          }
        })
        .catch(err => {
          alert("Error de red: " + err.message);
        })
        .finally(() => {
          // Restaurar botón
          button.disabled = false;
          button.innerHTML = originalHTML;
        });
        return; // Detener procesamiento
    }
  });

  function getCsrfToken() {
    const csrfMeta = document.querySelector('meta[name="csrf_token"]');
    return csrfMeta ? csrfMeta.getAttribute("content") : "";
  }

  // --- Cargar filtros inicialmente ---
  function loadInitialFilters() {
    if (filterListContainer) {
      fetch(`/admin/search_filters_ajax?query=`, {
        method: "GET",
        headers: { "X-CSRFToken": getCsrfToken() }
      })
      .then(res => res.json())
      .then(data => {
        if (data.status === "error") {
          console.error("Error loading filters:", data.message);
          return;
        }
        filterListContainer.innerHTML = renderFilterItems(data.filters);
      })
      .catch(err => {
        console.error("Error loading filters:", err);
      });
    }
  }

  // Cargar filtros al inicio
  loadInitialFilters();

  // --- Botones "Volver al Panel" --- 
  function setupVolverButton(buttonElement) {
    if (buttonElement) {
        const url = buttonElement.getAttribute('data-dashboard-url');
        if (url) {
            buttonElement.addEventListener('click', () => {
                window.location.href = url;
            });
        }
    }
  }
  setupVolverButton(btnVolverPanelTop);
  setupVolverButton(btnVolverPanelBottom);

  function showFilterEditError(message) {
    const node = document.getElementById("editFilterError");
    if (!node) return;
    if (!message) {
      node.textContent = "";
      node.hidden = true;
      return;
    }
    node.textContent = message;
    node.hidden = false;
  }

  function closeFilterEditModal() {
    const modal = document.getElementById("editFilterModal");
    if (modal) modal.classList.add("d-none");
  }

  function openFilterEditModal(button) {
    const modal = document.getElementById("editFilterModal");
    if (!modal) return;
    document.getElementById("editFilterId").value = button.dataset.id || "";
    document.getElementById("editFilterSender").value = button.dataset.sender || "";
    document.getElementById("editFilterKeyword").value = button.dataset.keyword || "";
    document.getElementById("editFilterCutHtml").value = button.dataset.cutAfterHtml || "";
    document.getElementById("editFilterCutHtmlBefore").value = button.dataset.cutBeforeHtml || "";
    document.getElementById("editFilterDescription").value = button.dataset.description || "";
    document.getElementById("editFilterEnabled").checked = button.dataset.enabled === "true";
    showFilterEditError("");
    modal.classList.remove("d-none");
  }

  const editFilterForm = document.getElementById("editFilterForm");
  if (editFilterForm) {
    editFilterForm.addEventListener("submit", function (event) {
      event.preventDefault();
      showFilterEditError("");
      fetch("/admin/update_filter_ajax", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify({
          id: parseInt(document.getElementById("editFilterId").value, 10),
          sender: document.getElementById("editFilterSender").value,
          keyword: document.getElementById("editFilterKeyword").value,
          cut_after_html: document.getElementById("editFilterCutHtml").value,
          cut_before_html: document.getElementById("editFilterCutHtmlBefore").value,
          description: document.getElementById("editFilterDescription").value,
          enabled: document.getElementById("editFilterEnabled").checked
        })
      })
      .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok || result.data.status !== "ok") {
          throw new Error((result.data && result.data.message) || "No se pudo guardar");
        }
        closeFilterEditModal();
        return reloadFilterList();
      })
      .catch(function (err) {
        showFilterEditError(err.message || "No se pudo guardar");
      });
    });
  }

  document.querySelectorAll('[data-close-edit="editFilterModal"]').forEach(function (button) {
    button.addEventListener("click", function () { closeFilterEditModal(); });
  });
  const editFilterModal = document.getElementById("editFilterModal");
  if (editFilterModal) {
    editFilterModal.addEventListener("click", function (event) {
      if (event.target === editFilterModal) closeFilterEditModal();
    });
  }
});