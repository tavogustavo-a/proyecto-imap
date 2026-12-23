// admin_regex.js

document.addEventListener("DOMContentLoaded", function() {
    // ===================================
    // REGEX
    // ===================================
  
    const regexSearchForm = document.getElementById("regexSearchForm");
    const regexSearchInput = document.getElementById("regexSearchInput");
    const regexListContainer = document.getElementById("regex-list");
    const btnVolverPanelTop = document.getElementById("btnVolverPanelTop");
    const btnVolverPanelBottom = document.getElementById("btnVolverPanelBottom");
  
    if (regexSearchForm && regexSearchInput && regexListContainer) {
      regexSearchForm.addEventListener("submit", (e) => {
        e.preventDefault();
        regexSearchInput.value = "";
        fetch(`/admin/search_regex_ajax?query=`, {
          method: "GET",
          headers: { "X-CSRFToken": getCsrfToken() }
        })
        .then(res => res.json())
        .then(data => {
          if (data.status === "error") {
            alert("Error: " + data.message);
            return;
          }
          regexListContainer.innerHTML = renderRegexItems(data.regexes);
        })
        .catch(err => {});
      });
    }
  
    function attrEscape(value) {
      return String(value)
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;");
    }

    function sortRegexesByDescription(regexes) {
      return [...(regexes || [])].sort((a, b) => {
        const da = (a.description || "").toLocaleLowerCase("es");
        const db = (b.description || "").toLocaleLowerCase("es");
        const cmp = da.localeCompare(db, "es", { numeric: true, sensitivity: "base" });
        if (cmp !== 0) return cmp;
        return (a.id || 0) - (b.id || 0);
      });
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

    function renderRegexItems(regexes) {
      let html = "";
      const sorted = sortRegexesByDescription(regexes);
      if (!sorted.length) {
        return "<p>No se encontraron Regex.</p>";
      }
      sorted.forEach(r => {
        html += `
          <div class="regex-item">
            <strong>Remitente:</strong> ${escapeHtml(r.sender || "(vacío)")}<br>
            <strong>Descripción:</strong> ${escapeHtml(r.description || "(vacío)")}<br>
            <strong>Patrón:</strong> ${escapeHtml(r.pattern || "")}<br>
            <div class="mt-05">
        `;
        if (!r.protected) {
          html += `
            <button
              type="button"
              class="btn-orange mr-05 edit-regex-btn row-icon-btn"
              data-id="${r.id}"
              data-sender="${attrEscape(r.sender || "")}"
              data-pattern="${attrEscape(r.pattern || "")}"
              data-description="${attrEscape(r.description || "")}"
              data-enabled="${r.enabled ? "true" : "false"}"
              title="Editar"
              aria-label="Editar"
            >
              <i class="fas fa-pen" aria-hidden="true"></i>
            </button>
            <button
              class="btn-panel btn-red btn-sm delete-regex mr-05"
              data-id="${r.id}"
              title="Eliminar"
            >
              <i class="fas fa-trash"></i>
            </button>
          `;
        }
        html += accessButtonsHtml("regex", r);
        html += stateSwitchHtml(!!r.enabled, 'toggle-regex', `data-id="${r.id}" data-enabled="${r.enabled ? 'true' : 'false'}"`);
        html += `
            </div>
          </div>
        `;
      });
      return html;
    }
  
    function reloadRegexList() {
      const query = regexSearchInput ? regexSearchInput.value.trim() : "";
      return fetch(`/admin/search_regex_ajax?query=${encodeURIComponent(query)}`, {
        method: "GET",
        headers: { "X-CSRFToken": getCsrfToken() }
      })
      .then(res => res.json())
      .then(searchData => {
        if (searchData.status !== "ok") {
          throw new Error(searchData.message || "Error recargando lista");
        }
        if (regexListContainer) {
          regexListContainer.innerHTML = renderRegexItems(searchData.regexes);
        }
      });
    }
  
    function getCsrfToken() {
      const csrfMeta = document.querySelector('meta[name="csrf_token"]');
      return csrfMeta ? csrfMeta.getAttribute("content") : "";
    }
  
    // Listener para botones "Volver al Panel"
    [btnVolverPanelTop, btnVolverPanelBottom].forEach(btn => {
      if (btn) {
        const dashboardUrl = btn.dataset.dashboardUrl;
        if (dashboardUrl) {
          btn.addEventListener("click", () => {
            window.location.href = dashboardUrl;
          });
        }
      }
    });
  
    // Listener para acciones en la lista (delegación)
    if (regexListContainer) {
      regexListContainer.addEventListener("click", (e) => {
        const target = e.target;
  
        const editBtn = target.closest(".edit-regex-btn");
        if (editBtn) {
          e.preventDefault();
          openRegexEditModal(editBtn);
          return;
        }
  
        // Acción Toggle
        if (e.target.closest(".toggle-regex")) {
          e.preventDefault();
          const toggleBtn = e.target.closest(".toggle-regex");
          const regexId = toggleBtn.getAttribute("data-id");
          const currentEnabled = toggleBtn.getAttribute("data-enabled") === 'true';
          fetch("/admin/toggle_regex_ajax", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-CSRFToken": getCsrfToken()
            },
            body: JSON.stringify({ regex_id: parseInt(regexId), currently_enabled: currentEnabled })
          })
          .then(res => res.json())
          .then(data => {
            if (data.status === "ok") {
              reloadRegexList().catch(function () {
                alert("Estado Regex cambiado, pero hubo un error al recargar la lista.");
              });
            } else {
              alert("Error: " + data.message);
            }
          })
          .catch(err => {});
        }
  
        // Acción Eliminar
        if (target.classList.contains("delete-regex") || target.closest(".delete-regex")) {
          e.preventDefault();
          e.stopPropagation();
          const button = target.classList.contains("delete-regex") ? target : target.closest(".delete-regex");
          const regexId = button.getAttribute("data-id");
          if (!confirm("¿Deseas eliminar este regex?")) return;

          // Feedback visual inmediato
          button.disabled = true;
          const originalHTML = button.innerHTML;
          button.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';

          fetch("/admin/delete_regex_ajax", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-CSRFToken": getCsrfToken()
            },
            body: JSON.stringify({ regex_id: parseInt(regexId) })
          })
          .then(res => {
              if (!res.ok) {
                  return res.json().then(errData => { throw new Error(errData.message || `Error ${res.status}`); });
              }
              return res.json();
          })
          .then(data => {
            if (data.status === "ok") {
              reloadRegexList()
              .catch(reloadErr => {
                  alert("Regex eliminado, pero hubo un error al recargar la lista.");
                  target.closest('.regex-item')?.remove(); 
              });
              
            } else {
              throw new Error(data.message || 'Error desconocido al eliminar');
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
        }
      });
    }
  
    // --- Búsqueda instantánea de regex ---
    if (regexSearchInput && regexListContainer) {
      let searchTimeout = null;
      regexSearchInput.addEventListener('input', function() {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
          const query = regexSearchInput.value.trim();
          fetch(`/admin/search_regex_ajax?query=${encodeURIComponent(query)}`, {
            method: "GET",
            headers: { "X-CSRFToken": getCsrfToken() }
          })
          .then(res => res.json())
          .then(data => {
            if (data.status === "ok") {
              regexListContainer.innerHTML = renderRegexItems(data.regexes);
            } else {
              alert("Error: " + data.message);
            }
          })
          .catch(err => {});
        }, 200);
      });
    }
  
    // Carga inicial
    fetch("/admin/search_regex_ajax?query=", {
      method: "GET",
      headers: { "X-CSRFToken": getCsrfToken() }
    })
    .then(res => res.json())
    .then(data => {
      if (data.status === "ok") {
        if (regexListContainer) {
          regexListContainer.innerHTML = renderRegexItems(data.regexes);
        }
      }
    })
    .catch(err => {});

    function showEditError(node, message) {
      if (!node) return;
      if (!message) {
        node.textContent = "";
        node.hidden = true;
        return;
      }
      node.textContent = message;
      node.hidden = false;
    }

    function closeEditModal(id) {
      const modal = document.getElementById(id);
      if (modal) modal.classList.add("d-none");
    }

    function openRegexEditModal(button) {
      const modal = document.getElementById("editRegexModal");
      if (!modal) return;
      document.getElementById("editRegexId").value = button.dataset.id || "";
      document.getElementById("editRegexSender").value = button.dataset.sender || "";
      document.getElementById("editRegexPattern").value = button.dataset.pattern || "";
      document.getElementById("editRegexDescription").value = button.dataset.description || "";
      document.getElementById("editRegexEnabled").checked = button.dataset.enabled === "true";
      showEditError(document.getElementById("editRegexError"), "");
      modal.classList.remove("d-none");
    }

    const editRegexForm = document.getElementById("editRegexForm");
    if (editRegexForm) {
      editRegexForm.addEventListener("submit", function (event) {
        event.preventDefault();
        const errorNode = document.getElementById("editRegexError");
        showEditError(errorNode, "");
        fetch("/admin/update_regex_ajax", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": getCsrfToken()
          },
          body: JSON.stringify({
            id: parseInt(document.getElementById("editRegexId").value, 10),
            sender: document.getElementById("editRegexSender").value,
            pattern: document.getElementById("editRegexPattern").value,
            description: document.getElementById("editRegexDescription").value,
            enabled: document.getElementById("editRegexEnabled").checked
          })
        })
        .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
        .then(function (result) {
          if (!result.ok || result.data.status !== "ok") {
            throw new Error((result.data && result.data.message) || "No se pudo guardar");
          }
          closeEditModal("editRegexModal");
          return reloadRegexList();
        })
        .catch(function (err) {
          showEditError(errorNode, err.message || "No se pudo guardar");
        });
      });
    }

    document.querySelectorAll('[data-close-edit="editRegexModal"]').forEach(function (button) {
      button.addEventListener("click", function () { closeEditModal("editRegexModal"); });
    });
    const editRegexModal = document.getElementById("editRegexModal");
    if (editRegexModal) {
      editRegexModal.addEventListener("click", function (event) {
        if (event.target === editRegexModal) closeEditModal("editRegexModal");
      });
    }
  });
  