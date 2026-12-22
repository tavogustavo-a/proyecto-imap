// app/static/js/admin_services_edit.js

document.addEventListener("DOMContentLoaded", function() {
    // ALIAS
    let currentServiceIdForAlias=null;
    const aliasNameInput=document.getElementById("aliasNameInput");
    const aliasCreateBtn=document.getElementById("aliasCreateBtn");
    const editAliasPopup=document.getElementById("editAliasPopup");
    const editAliasId=document.getElementById("editAliasId");
    const editAliasName=document.getElementById("editAliasName");
    const editAliasSaveBtn=document.getElementById("editAliasSaveBtn");
    const editAliasCancelBtn=document.getElementById("editAliasCancelBtn");
  
    // Los colores de servicios ahora se manejan en la plantilla services.html 
  
    // Los colores de alias ahora se manejan centralmente en services.html

    // Las vistas previas de colores de servicios se manejan en services.html

    const editServiceAliasesContainer = document.getElementById("editServiceAliasesContainer");
    const editServiceDescripcionesCard = document.getElementById("editServiceDescripcionesCard");
    const editServiceConfirmOverlay = document.getElementById("editServiceConfirmOverlay");
    const editServiceConfirmPopup = document.getElementById("editServiceConfirmPopup");
    const editServiceConfirmCancelBtn = document.getElementById("editServiceConfirmCancelBtn");
    const editServiceConfirmAcceptBtn = document.getElementById("editServiceConfirmAcceptBtn");
    let pendingConfirmAction = null;
    let lastConfirmTrigger = null;

    function openEditServiceConfirm(onAccept, triggerEl) {
      pendingConfirmAction = typeof onAccept === "function" ? onAccept : null;
      lastConfirmTrigger =
        triggerEl && typeof triggerEl.focus === "function" ? triggerEl : null;
      if (editServiceConfirmOverlay) {
        editServiceConfirmOverlay.classList.remove("modal-hidden");
        editServiceConfirmOverlay.classList.add("modal-visible");
        editServiceConfirmOverlay.setAttribute("aria-hidden", "false");
        editServiceConfirmOverlay.removeAttribute("inert");
      }
      if (editServiceConfirmPopup) {
        editServiceConfirmPopup.classList.remove("modal-hidden");
        editServiceConfirmPopup.classList.add("modal-visible");
      }
      window.requestAnimationFrame(() => {
        if (editServiceConfirmCancelBtn) editServiceConfirmCancelBtn.focus();
      });
    }

    function closeEditServiceConfirm() {
      const action = pendingConfirmAction;
      const restoreFocusEl = lastConfirmTrigger;
      pendingConfirmAction = null;
      lastConfirmTrigger = null;

      const active = document.activeElement;
      if (
        active &&
        editServiceConfirmOverlay &&
        editServiceConfirmOverlay.contains(active)
      ) {
        active.blur();
      }

      if (editServiceConfirmOverlay) {
        editServiceConfirmOverlay.classList.add("modal-hidden");
        editServiceConfirmOverlay.classList.remove("modal-visible");
        editServiceConfirmOverlay.setAttribute("aria-hidden", "true");
        editServiceConfirmOverlay.setAttribute("inert", "");
      }
      if (editServiceConfirmPopup) {
        editServiceConfirmPopup.classList.add("modal-hidden");
        editServiceConfirmPopup.classList.remove("modal-visible");
      }

      if (restoreFocusEl && document.contains(restoreFocusEl)) {
        try {
          restoreFocusEl.focus({ preventScroll: true });
        } catch (err) {
          restoreFocusEl.focus();
        }
      }

      return action;
    }

    function requestEditServiceConfirm(onAccept, triggerEl) {
      openEditServiceConfirm(onAccept, triggerEl);
    }

    if (editServiceConfirmCancelBtn) {
      editServiceConfirmCancelBtn.addEventListener("click", () => {
        closeEditServiceConfirm();
      });
    }
    if (editServiceConfirmAcceptBtn) {
      editServiceConfirmAcceptBtn.addEventListener("click", () => {
        const action = closeEditServiceConfirm();
        if (action) action();
      });
    }
    if (editServiceConfirmOverlay) {
      editServiceConfirmOverlay.addEventListener("mousedown", (e) => {
        if (e.target === editServiceConfirmOverlay) closeEditServiceConfirm();
      });
    }

    function normalizeLinkedSearch(text) {
      return String(text || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    }

    function filterEditServiceLinkedList(list, query) {
      if (!list) return;
      const q = normalizeLinkedSearch(query);
      const items = list.querySelectorAll(".edit-service-linked-item");
      let visible = 0;
      items.forEach(function (li) {
        const label = li.querySelector(".edit-service-linked-label");
        const hay = normalizeLinkedSearch((label && label.textContent) || "");
        const show = !q || hay.indexOf(q) !== -1;
        li.hidden = !show;
        li.classList.toggle("edit-service-linked-item--search-hidden", !show);
        if (show) {
          li.classList.toggle("is-even", visible % 2 === 1);
          visible += 1;
        } else {
          li.classList.remove("is-even");
        }
      });
      let empty = list.querySelector(".edit-service-linked-search-empty");
      if (q && items.length && visible === 0) {
        if (!empty) {
          empty = document.createElement("li");
          empty.className = "edit-service-linked-search-empty";
          list.appendChild(empty);
        }
        empty.textContent = "No hay coincidencias.";
        empty.hidden = false;
      } else if (empty) {
        empty.remove();
      }
    }

    function wireEditServiceLinkedSearch(inputId, listId) {
      const input = document.getElementById(inputId);
      const list = document.getElementById(listId);
      if (!input || !list) return;
      const run = function () {
        filterEditServiceLinkedList(list, input.value);
      };
      input.addEventListener("input", run);
      input.addEventListener("search", run);
      run();
    }

    wireEditServiceLinkedSearch("editServiceRegexSearch", "editServiceRegexList");
    wireEditServiceLinkedSearch("editServiceFilterSearch", "editServiceFilterList");

    function removeLinkedListItem(triggerBtn, listId, emptyMessage) {
      const li = triggerBtn && triggerBtn.closest(".edit-service-linked-item");
      if (li) li.remove();
      const list = document.getElementById(listId);
      if (list && !list.querySelector(".edit-service-linked-item")) {
        list.innerHTML = `<li>${emptyMessage}</li>`;
      }
      const searchId =
        listId === "editServiceRegexList"
          ? "editServiceRegexSearch"
          : listId === "editServiceFilterList"
            ? "editServiceFilterSearch"
            : "";
      const searchInput = searchId ? document.getElementById(searchId) : null;
      if (searchInput && list && list.querySelector(".edit-service-linked-item")) {
        filterEditServiceLinkedList(list, searchInput.value);
      }
    }

    function escapeHtml(text) {
      if (text == null) return "";
      return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function getCurrentEditServiceId() {
      if (editServiceDescripcionesCard && editServiceDescripcionesCard.dataset.serviceId) {
        return parseInt(editServiceDescripcionesCard.dataset.serviceId, 10);
      }
      const openBtn = document.querySelector(".open-alias-popup");
      if (openBtn && openBtn.getAttribute("data-service-id")) {
        return parseInt(openBtn.getAttribute("data-service-id"), 10);
      }
      return null;
    }

    function applyAliasBorders(root) {
      const scope = root || document;
      scope.querySelectorAll(".alias-list-item").forEach((item) => {
        const color = item.dataset.borderColor;
        if (color) {
          try {
            if (/^#[0-9A-Fa-f]{3,6}$/.test(color) || /^(rgb|rgba|hsl|hsla)\(/.test(color)) {
              item.style.setProperty("--alias-border-color", color);
            } else {
              item.style.setProperty("--alias-border-color", "#ccc");
            }
          } catch (e) {
            item.style.setProperty("--alias-border-color", "#ccc");
          }
        } else {
          item.style.setProperty("--alias-border-color", "#ccc");
        }
        item.classList.add("alias-item-border");
      });
    }

    function renderAliasIconsInline(aliasIcons) {
      if (!aliasIcons || !aliasIcons.length) return "";
      return aliasIcons
        .map(
          (ai) => `
                <span class="service-icon-wrapper">
                  <img src="${decideIconPath(ai.icon_name)}" alt="" class="service-icon-img">
                  <button type="button" class="delete-service-icon delete-service-icon-btn delete-alias-icon" data-icon-id="${ai.id}" title="Quitar icono" aria-label="Quitar icono">&times;</button>
                </span>
              `
        )
        .join("");
    }

    function renderDescriptionsList(aliases) {
      if (!editServiceAliasesContainer) return;
      if (!aliases || !aliases.length) {
        editServiceAliasesContainer.innerHTML =
          '<p class="edit-service-descripciones-empty text-center">(No hay descripciones creadas para este servicio)</p>';
        return;
      }
      let html = '<ul class="list-unstyled" id="editServiceAliasesList">';
      aliases.forEach((al) => {
        const borderColor = escapeHtml(al.alias_color || "#000000");
        const name = escapeHtml(al.alias_name || "");
        const iconsInlineHtml = renderAliasIconsInline(al.alias_icons);
        html += `
          <li class="alias-list-item alias-card" data-border-color="${borderColor}">
            <div><strong>${name}</strong></div>
            <div class="mt-075 alias-action-buttons">
              <button type="button" class="edit-alias-btn btn-small btn-edit-alias row-icon-btn btn-orange" data-alias-id="${al.id}" data-alias-name="${name}" data-alias-color="${borderColor}" title="Editar" aria-label="Editar"><i class="fas fa-pen" aria-hidden="true"></i></button>
              <button type="button" class="btn-panel btn-red btn-sm delete-alias-btn" data-alias-id="${al.id}" title="Eliminar">
                <i class="fas fa-trash"></i>
              </button>
              <button type="button" class="add-alias-icon-btn btn-small btn-blue" data-alias-id="${al.id}">+Icon</button>
              ${iconsInlineHtml ? `<span class="alias-attached-icons-inline">${iconsInlineHtml}</span>` : ""}
            </div>
          </li>
        `;
      });
      html += "</ul>";
      editServiceAliasesContainer.innerHTML = html;
      applyAliasBorders(editServiceAliasesContainer);
    }

    function updateDescriptionsFromServicesPayload(data) {
      if (!data || data.status !== "ok" || !Array.isArray(data.services)) return;
      const serviceId = getCurrentEditServiceId();
      if (!serviceId) return;
      const svc = data.services.find((s) => s.id === serviceId);
      renderDescriptionsList(svc ? svc.aliases || [] : []);
    }

    function closeAliasIconGrid() {
      if (aliasIconGridOverlay) aliasIconGridOverlay.classList.remove("popup-visible");
      const container = document.getElementById("aliasIconGridContainer");
      if (container) container.classList.remove("popup-visible");
      currentAliasIdForIcons = null;
    }
  
    if(aliasCreateBtn){
      aliasCreateBtn.addEventListener("click",()=>{
        const serviceId = aliasCreateBtn.getAttribute("data-service-id") || currentServiceIdForAlias;
        if(!serviceId) {
            return;
        }
        const n = aliasNameInput ? aliasNameInput.value.trim() : '';
        if(!n){
          alert("Alias vacío.");
          return;
        }
        const payload={
          service_id:parseInt(serviceId, 10),
          alias_name:n
        };
        fetch("/admin/create_alias_ajax",{
          method:"POST",
          headers:{
            "Content-Type":"application/json",
            "X-CSRFToken":getCsrfToken()
          },
          body:JSON.stringify(payload)
        })
          .then(r=>r.json())
          .then(data=>{
            if(data.status==="ok"){
              if (aliasNameInput) aliasNameInput.value = "";
              updateDescriptionsFromServicesPayload(data);
            } else {
              alert("Error: "+data.message);
            }
          })
          .catch(err=>{});
      });
    }
  
    if(editAliasSaveBtn && editAliasCancelBtn && editAliasPopup){
      editAliasSaveBtn.addEventListener("click",()=>{
        const aId=editAliasId.value.trim();
        const aName=editAliasName.value.trim();
        if(!aId || !aName){
          alert("Faltan datos del alias");
          return;
        }
        const payload={
          alias_id:parseInt(aId),
          alias_name:aName
          // El color se mantiene el que ya tiene el alias
        };
        fetch("/admin/update_alias_ajax",{
          method:"POST",
          headers:{
            "Content-Type":"application/json",
            "X-CSRFToken":getCsrfToken()
          },
          body:JSON.stringify(payload)
        })
          .then(r=>r.json())
          .then(data=>{
            if(data.status==="ok"){
              if (editAliasPopup) {
                editAliasPopup.classList.remove("popup-visible");
                editAliasPopup.classList.add("modal-hidden");
              }
              if (editAliasName) editAliasName.value = "";
              updateDescriptionsFromServicesPayload(data);
            } else {
              alert("Error: "+data.message);
            }
          })
          .catch(err=>{});
      });
      editAliasCancelBtn.addEventListener("click",()=>{
        if (editAliasPopup) {
          editAliasPopup.classList.remove('popup-visible');
          editAliasPopup.classList.add('modal-hidden');
        }
        if (editAliasName) editAliasName.value = ''; // Limpiar el campo 
      });
    }
  
    function deleteAlias(aliasId){
      const payload={ alias_id:parseInt(aliasId) };
      fetch("/admin/delete_alias_ajax",{
        method:"POST",
        headers:{
          "Content-Type":"application/json",
          "X-CSRFToken":getCsrfToken()
        },
        body:JSON.stringify(payload)
      })
        .then(r=>r.json())
        .then(data=>{
          if(data.status==="ok"){
            updateDescriptionsFromServicesPayload(data);
          } else {
            alert("Error: "+data.message);
          }
        })
                  .catch(err=>{});
    }
  
    // ALIAS ICONS
    let currentAliasIdForIcons=null;
    const aliasIconGridOverlay=document.getElementById("aliasIconGridOverlay");
    const aliasIconGrid=document.getElementById("aliasIconGrid");
    const closeAliasIconGridBtn=document.getElementById("closeAliasIconGridBtn");
  
    if(closeAliasIconGridBtn){
      closeAliasIconGridBtn.addEventListener("click",()=>{
        closeAliasIconGrid();
      });
    }
  
    function showAliasIconGrid(aliasId){
      currentAliasIdForIcons = aliasId;
      const overlay = document.getElementById("aliasIconGridOverlay");
      const grid = document.getElementById("aliasIconGrid");
      const container = document.getElementById("aliasIconGridContainer");
  
      if(!overlay || !grid || !container) {
          return;
      } 
      
      overlay.classList.add('popup-visible'); 
      container.classList.add('popup-visible'); 
      grid.innerHTML = "";
      fillStreamIconGrid(grid, (fileName) => addAliasIcon(aliasId, fileName));
    }

    function streamIconNames(files) {
      return files
        .filter((name) => /^stream\d+\.png$/i.test(name))
        .sort((a, b) => parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10));
    }

    function fillStreamIconGrid(grid, onPick) {
      const paint = (files) => {
        grid.innerHTML = "";
        files.forEach((fileName) => {
          const img = document.createElement("img");
          img.src = decideIconPath(fileName);
          img.alt = fileName;
          img.title = fileName;
          img.addEventListener("click", () => onPick(fileName));
          grid.appendChild(img);
        });
      };
      fetch("/admin/list_icons_ajax")
        .then((r) => r.json())
        .then((data) => {
          const files = data && data.status === "ok" && Array.isArray(data.icons)
            ? streamIconNames(data.icons)
            : [];
          paint(files);
        })
        .catch(() => paint([]));
    }
  
    function addAliasIcon(aliasId, iconName){
      const payload={ alias_id: parseInt(aliasId), icon_name: iconName };
      fetch("/admin/create_alias_icon_ajax",{
        method:"POST",
        headers:{
          "Content-Type":"application/json",
          "X-CSRFToken":getCsrfToken()
        },
        body:JSON.stringify(payload)
      })
        .then(r=>r.json())
        .then(data=>{
          if(data.status==="ok"){
            closeAliasIconGrid();
            updateDescriptionsFromServicesPayload(data);
          } else {
            alert("Error: "+data.message);
          }
        })
        .catch(err=>{});
    }
  
    // Eliminar ícono de alias
    function deleteAliasIcon(iconId){
      const payload = { icon_id: parseInt(iconId) };
      fetch("/admin/delete_alias_icon_ajax", {
        method:"POST",
        headers:{
          "Content-Type":"application/json",
          "X-CSRFToken":getCsrfToken()
        },
        body: JSON.stringify(payload)
      })
        .then(r=>r.json())
        .then(data=>{
          if(data.status==="ok"){
            updateDescriptionsFromServicesPayload(data);
          } else {
            alert("Error: " + data.message);
          }
        })
        .catch(err=>{});
    }
  
    // UNLINK FILTER/REGEX
    function unlinkServiceFilter(serviceId, filterId, triggerBtn){
      const payload={ service_id: parseInt(serviceId), filter_id:parseInt(filterId) };
      fetch("/admin/unlink_service_ajax",{
        method:"POST",
        headers:{
          "Content-Type":"application/json",
          "X-CSRFToken":getCsrfToken()
        },
        body: JSON.stringify(payload)
      })
        .then(r=>r.json())
        .then(data=>{
          if(data.status==="ok"){
            removeLinkedListItem(
              triggerBtn,
              "editServiceFilterList",
              "(No hay filtros vinculados a este servicio)"
            );
          } else {
            alert("Error: "+data.message);
          }
        })
        .catch(err=>{});
    }
    function unlinkServiceRegex(serviceId, regexId, triggerBtn){
      const payload={ service_id: parseInt(serviceId), regex_id: parseInt(regexId) };
      fetch("/admin/unlink_service_ajax",{
        method:"POST",
        headers:{
          "Content-Type":"application/json",
          "X-CSRFToken":getCsrfToken()
        },
        body: JSON.stringify(payload)
      })
        .then(r=>r.json())
        .then(data=>{
          if(data.status==="ok"){
            removeLinkedListItem(
              triggerBtn,
              "editServiceRegexList",
              "(No hay regex vinculados a este servicio)"
            );
          } else {
            alert("Error: "+data.message);
          }
        })
        .catch(err=>{});
    }
  
    document.addEventListener("click",(e)=>{
      // Edit alias
      if(e.target.classList.contains("edit-alias-btn") || e.target.closest(".edit-alias-btn")){
        e.preventDefault();
        const button = e.target.classList.contains("edit-alias-btn") ? e.target : e.target.closest(".edit-alias-btn");
        const aId = button.getAttribute("data-alias-id");
        const aName = button.getAttribute("data-alias-name");
        if(editAliasId) editAliasId.value=aId;
        if(editAliasName) editAliasName.value=aName;
        if(editAliasPopup) {
            editAliasPopup.classList.remove("modal-hidden");
            editAliasPopup.classList.add("popup-visible");
        }
      }
  
      // Delete alias
      if(e.target.classList.contains("delete-alias-btn") || e.target.closest(".delete-alias-btn")){
        e.preventDefault();
        const button = e.target.classList.contains("delete-alias-btn") ? e.target : e.target.closest(".delete-alias-btn");
        const aId = button.getAttribute("data-alias-id");
        requestEditServiceConfirm(() => deleteAlias(aId), button);
      }
  
      // +Icon alias => mini-grid
      if(e.target.classList.contains("add-alias-icon-btn")){
        e.preventDefault();
        const aliasId = e.target.getAttribute("data-alias-id");
        showAliasIconGrid(aliasId);
      }
  
      // Eliminar ícono de alias
      if(e.target.classList.contains("delete-alias-icon") || e.target.closest(".delete-alias-icon")){
        e.preventDefault();
        const button = e.target.classList.contains("delete-alias-icon") ? e.target : e.target.closest(".delete-alias-icon");
        const iconId = button.getAttribute("data-icon-id");
        requestEditServiceConfirm(() => deleteAliasIcon(iconId), button);
      }
  
      // Unlink filter
      if(e.target.classList.contains("unlink-filter-btn") || e.target.closest(".unlink-filter-btn")){
        e.preventDefault();
        const button = e.target.classList.contains("unlink-filter-btn") ? e.target : e.target.closest(".unlink-filter-btn");
        const sId=button.getAttribute("data-service-id");
        const fId=button.getAttribute("data-filter-id");
        requestEditServiceConfirm(() => unlinkServiceFilter(sId, fId, button), button);
      }
  
      // Unlink regex
      if(e.target.classList.contains("unlink-regex-btn") || e.target.closest(".unlink-regex-btn")){
        e.preventDefault();
        const button = e.target.classList.contains("unlink-regex-btn") ? e.target : e.target.closest(".unlink-regex-btn");
        const sId=button.getAttribute("data-service-id");
        const rId=button.getAttribute("data-regex-id");
        requestEditServiceConfirm(() => unlinkServiceRegex(sId, rId, button), button);
      }
    });
  
    function decideIconPath(fileName){
      if (!fileName) return ''; // Validación adicional
      const lower = fileName.toLowerCase();
      if (lower.startsWith("gif")) {
        return "/static/images/gifs/" + fileName;
      }
      return "/static/images/" + fileName;
    }
    function getCsrfToken() {
      const csrfMeta = document.querySelector('meta[name="csrf_token"]');
      return csrfMeta ? csrfMeta.getAttribute("content") : "";
    }

    // --- Selectores Botones Navegación --- 
    const btnVolver = document.getElementById("btnVolverEditSrv");

    // --- Helper Navegación --- 
    function navigateToUrl(button) {
        if (button) {
            const url = button.dataset.url;
            if (url) {
                window.location.href = url;
            }
        }
    }

    // --- Listeners Navegación --- 
    if(btnVolver) btnVolver.addEventListener("click", () => navigateToUrl(btnVolver));

    const consultSms2fa = document.getElementById("consultSms2fa");
    const consultSms2faLinks = document.getElementById("consultSms2faLinks");
    const consultSms2faOverlay = document.getElementById("consultSms2faOverlay");
    const consultSms2faPopup = document.getElementById("consultSms2faPopup");
    const consultSms2faSaveBtn = document.getElementById("consultSms2faSaveBtn");
    const consultSms2faTitle = document.getElementById("consultSms2faTitle");
    const consultAll2fa = document.getElementById("consultAll2fa");
    const consultAllSms = document.getElementById("consultAllSms");
    const linkEmails2faBtn = document.getElementById("linkEmails2faBtn");
    const linkEmailsSmsBtn = document.getElementById("linkEmailsSmsBtn");
    let consultSms2faPending = null;
    let consultModalTarget = null;
    function applyConsultAllButtons() {
      if (linkEmails2faBtn) linkEmails2faBtn.disabled = !!(consultAll2fa && consultAll2fa.checked);
      if (linkEmailsSmsBtn) linkEmailsSmsBtn.disabled = !!(consultAllSms && consultAllSms.checked);
    }
    function showConsultSms2faModal() {
      if (!consultSms2faOverlay || !consultSms2faPopup) return;
      consultSms2faOverlay.classList.remove("modal-hidden");
      consultSms2faOverlay.classList.add("modal-visible");
      consultSms2faOverlay.removeAttribute("inert");
      consultSms2faOverlay.setAttribute("aria-hidden", "false");
      consultSms2faPopup.classList.remove("modal-hidden");
      consultSms2faPopup.classList.add("modal-visible");
    }
    function hideConsultSms2faModal() {
      if (!consultSms2faOverlay || !consultSms2faPopup) return;
      const active = document.activeElement;
      if (active && consultSms2faOverlay.contains(active)) {
        active.blur();
      }
      consultSms2faOverlay.classList.add("modal-hidden");
      consultSms2faOverlay.classList.remove("modal-visible");
      consultSms2faOverlay.setAttribute("inert", "");
      consultSms2faOverlay.setAttribute("aria-hidden", "true");
      consultSms2faPopup.classList.add("modal-hidden");
      consultSms2faPopup.classList.remove("modal-visible");
      const back = consultModalTarget && consultModalTarget.box;
      if (back && document.contains(back)) back.focus();
    }
    function saveConsultFlag(box, enabled) {
      const serviceId = (box && box.getAttribute("data-service-id")) || (consultSms2fa && consultSms2fa.getAttribute("data-service-id")) || "";
      const field = (box && box.getAttribute("data-field")) || "consult_sms_2fa";
      return fetch("/admin/edit_service/" + serviceId + "/consult_sms_2fa", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCsrfToken()
        },
        body: JSON.stringify({ enabled: !!enabled, field: field })
      }).then(function (res) { return res.json(); });
    }
    function askConsultFlag(box, enabling, onText, offText) {
      if (!box) return;
      box.checked = !enabling;
      consultSms2faPending = enabling;
      consultModalTarget = { box: box, onText: onText, offText: offText };
      if (consultSms2faTitle) consultSms2faTitle.textContent = enabling ? onText : offText;
      showConsultSms2faModal();
    }
    if (consultSms2fa && consultSms2faLinks) {
      consultSms2fa.setAttribute("data-field", "consult_sms_2fa");
      consultSms2fa.addEventListener("change", function () {
        askConsultFlag(
          consultSms2fa,
          consultSms2fa.checked,
          "¿Quieres activar 2fa y sms en el botón?",
          "¿Quieres apagar la consulta de 2fa y sms?"
        );
      });
    }
    if (consultAll2fa) {
      consultAll2fa.addEventListener("change", function () {
        askConsultFlag(
          consultAll2fa,
          consultAll2fa.checked,
          "¿Quieres activar consultar todos los 2fa?",
          "¿Quieres apagar consultar todos los 2fa?"
        );
      });
    }
    if (consultAllSms) {
      consultAllSms.addEventListener("change", function () {
        askConsultFlag(
          consultAllSms,
          consultAllSms.checked,
          "¿Quieres activar consultar todos los sms?",
          "¿Quieres apagar consultar todos los sms?"
        );
      });
    }
    applyConsultAllButtons();
    initLinkEmailsModal();
    function cancelConsultSms2fa() {
      hideConsultSms2faModal();
      consultSms2faPending = null;
      consultModalTarget = null;
    }
    const consultSms2faCancelBtn = document.getElementById("consultSms2faCancelBtn");
    const consultSms2faCloseBtn = document.getElementById("consultSms2faCloseBtn");
    if (consultSms2faCancelBtn) consultSms2faCancelBtn.addEventListener("click", cancelConsultSms2fa);
    if (consultSms2faCloseBtn) consultSms2faCloseBtn.addEventListener("click", cancelConsultSms2fa);
    if (consultSms2faSaveBtn) {
      consultSms2faSaveBtn.addEventListener("click", function () {
        const enabling = consultSms2faPending !== false;
        const box = (consultModalTarget && consultModalTarget.box) || consultSms2fa;
        consultSms2faSaveBtn.disabled = true;
        saveConsultFlag(box, enabling).then(function (data) {
          consultSms2faSaveBtn.disabled = false;
          if (!data || data.status !== "ok") {
            alert((data && data.message) || "No se pudo guardar.");
            return;
          }
          if (box) box.checked = enabling;
          if (box === consultSms2fa && consultSms2faLinks) consultSms2faLinks.hidden = !enabling;
          applyConsultAllButtons();
          hideConsultSms2faModal();
          consultSms2faPending = null;
          consultModalTarget = null;
        }).catch(function () {
          consultSms2faSaveBtn.disabled = false;
          alert("No se pudo guardar.");
        });
      });
    }

    applyAliasBorders(editServiceAliasesContainer || document);

    // --- Cerrar popups al hacer clic fuera ---
    document.addEventListener('mousedown', function(event) {
      // Alias Icon Grid
      const aliasIconGridContainer = document.getElementById('aliasIconGridContainer');
      if (aliasIconGridOverlay && aliasIconGridOverlay.classList.contains('popup-visible') && aliasIconGridContainer && aliasIconGridContainer.classList.contains('popup-visible') && !aliasIconGridContainer.contains(event.target) && !event.target.classList.contains('add-alias-icon-btn')) {
        aliasIconGridOverlay.classList.remove('popup-visible');
        aliasIconGridContainer.classList.remove('popup-visible');
        currentAliasIdForIcons = null;
      }
      // Edit Alias Popup
      if (editAliasPopup && editAliasPopup.classList.contains('popup-visible') && !editAliasPopup.contains(event.target) && !event.target.classList.contains('edit-alias-btn')) {
        editAliasPopup.classList.remove('popup-visible');
      }
    });

    const hideOnPage = document.getElementById("hideOnPage");
    const hideOnPageRow = document.getElementById("hideOnPageRow");
    const hideOnPageOverlay = document.getElementById("hideOnPageOverlay");
    const hideOnPagePopup = document.getElementById("hideOnPagePopup");
    const hideOnPageTitle = document.getElementById("hideOnPageTitle");
    const hideOnPageBody = document.getElementById("hideOnPageBody");
    const hideOnPageConfirmActions = document.getElementById("hideOnPageConfirmActions");
    const hideOnPageInfoActions = document.getElementById("hideOnPageInfoActions");
    const hideOnPageInfoBtn = document.getElementById("hideOnPageInfoBtn");
    const hideOnPageDefaultTitle = hideOnPageTitle ? hideOnPageTitle.textContent : "Ocultar botón de la página";
    const hideOnPageDefaultBody = hideOnPageBody ? hideOnPageBody.innerHTML : "";
    let hideOnPagePending = null;
    let hideOnPageMode = "info";

    function showHideOnPageModal() {
      if (!hideOnPageOverlay || !hideOnPagePopup) return;
      hideOnPageOverlay.classList.remove("modal-hidden");
      hideOnPageOverlay.classList.add("modal-visible");
      hideOnPageOverlay.removeAttribute("inert");
      hideOnPageOverlay.setAttribute("aria-hidden", "false");
      hideOnPagePopup.classList.remove("modal-hidden");
      hideOnPagePopup.classList.add("modal-visible");
    }
    function hideHideOnPageModal() {
      if (!hideOnPageOverlay || !hideOnPagePopup) return;
      const active = document.activeElement;
      if (active && hideOnPageOverlay.contains(active)) {
        active.blur();
      }
      hideOnPageOverlay.classList.add("modal-hidden");
      hideOnPageOverlay.classList.remove("modal-visible");
      hideOnPageOverlay.setAttribute("inert", "");
      hideOnPageOverlay.setAttribute("aria-hidden", "true");
      hideOnPagePopup.classList.add("modal-hidden");
      hideOnPagePopup.classList.remove("modal-visible");
      hideOnPagePending = null;
      if (hideOnPage && document.contains(hideOnPage)) {
        try { hideOnPage.focus({ preventScroll: true }); } catch (err) { hideOnPage.focus(); }
      }
    }
    function openHideOnPageInfo() {
      hideOnPageMode = "info";
      if (hideOnPageTitle) hideOnPageTitle.textContent = hideOnPageDefaultTitle;
      if (hideOnPageBody) hideOnPageBody.innerHTML = hideOnPageDefaultBody;
      if (hideOnPageConfirmActions) hideOnPageConfirmActions.hidden = true;
      if (hideOnPageInfoActions) hideOnPageInfoActions.hidden = false;
      showHideOnPageModal();
    }
    function isHideOnPageAllowed() {
      const visEl = document.getElementById("visibility_mode_select");
      const vis = visEl ? visEl.value : "";
      const others = hideOnPageRow ? parseInt(hideOnPageRow.getAttribute("data-on-usuarios-others") || "0", 10) : 1;
      return vis === "on-usuarios" && others === 0;
    }
    function syncHideOnPageRow() {
      if (!hideOnPageRow || !hideOnPage) return;
      const allowed = isHideOnPageAllowed();
      hideOnPageRow.hidden = !allowed;
      hideOnPage.disabled = !allowed;
      if (!allowed) {
        hideOnPage.checked = false;
      } else {
        hideOnPage.checked = hideOnPage.getAttribute("data-saved") === "1";
      }
    }
    if (hideOnPage) {
      hideOnPage.addEventListener("change", function () {
        if (!isHideOnPageAllowed()) {
          hideOnPage.checked = false;
          openHideOnPageInfo();
          return;
        }
        const enabling = hideOnPage.checked;
        hideOnPage.checked = !enabling;
        hideOnPagePending = enabling;
        hideOnPageMode = "confirm";
        if (hideOnPageTitle) {
          hideOnPageTitle.textContent = enabling
            ? "Ocultar botón de la página"
            : "Mostrar botón en la página";
        }
        if (hideOnPageBody) {
          hideOnPageBody.innerHTML = enabling
            ? hideOnPageDefaultBody
            : "<p>El botón volverá a verse en Consultar Códigos para los usuarios logueados.</p>";
        }
        if (hideOnPageConfirmActions) hideOnPageConfirmActions.hidden = false;
        if (hideOnPageInfoActions) hideOnPageInfoActions.hidden = true;
        showHideOnPageModal();
      });
    }
    if (hideOnPageInfoBtn) {
      hideOnPageInfoBtn.addEventListener("click", function (e) {
        e.preventDefault();
        openHideOnPageInfo();
      });
    }
    function cancelHideOnPage() {
      hideHideOnPageModal();
    }
    const hideOnPageCancelBtn = document.getElementById("hideOnPageCancelBtn");
    const hideOnPageCloseBtn = document.getElementById("hideOnPageCloseBtn");
    const hideOnPageOkBtn = document.getElementById("hideOnPageOkBtn");
    const hideOnPageSaveBtn = document.getElementById("hideOnPageSaveBtn");
    if (hideOnPageCancelBtn) hideOnPageCancelBtn.addEventListener("click", cancelHideOnPage);
    if (hideOnPageCloseBtn) hideOnPageCloseBtn.addEventListener("click", cancelHideOnPage);
    if (hideOnPageOkBtn) hideOnPageOkBtn.addEventListener("click", cancelHideOnPage);
    if (hideOnPageOverlay) {
      hideOnPageOverlay.addEventListener("mousedown", function (e) {
        if (e.target === hideOnPageOverlay) cancelHideOnPage();
      });
    }
    if (hideOnPageSaveBtn) {
      hideOnPageSaveBtn.addEventListener("click", function () {
        const enabling = hideOnPagePending !== false;
        hideOnPageSaveBtn.disabled = true;
        saveConsultFlag(hideOnPage, enabling).then(function (data) {
          hideOnPageSaveBtn.disabled = false;
          if (!data || data.status !== "ok") {
            alert((data && data.message) || "No se pudo guardar.");
            return;
          }
          if (hideOnPage) {
            hideOnPage.checked = enabling;
            hideOnPage.setAttribute("data-saved", enabling ? "1" : "0");
          }
          hideHideOnPageModal();
        }).catch(function () {
          hideOnPageSaveBtn.disabled = false;
          alert("No se pudo guardar.");
        });
      });
    }

    // Validación de conflictos de visibilidad
    const visibilitySelect = document.getElementById("visibility_mode_select");
    if (visibilitySelect) {
        visibilitySelect.addEventListener("change", function() {
            const selectedValue = this.value;
            syncHideOnPageRow();

            if (selectedValue === "on-no-usuarios-no-visible") {
                // Verificar conflictos: no puede coexistir con on-no-usuarios
                checkVisibilityConflict("on-no-usuarios", "on-no-usuarios-no-visible");
                // Verificar unicidad: solo puede haber uno con on-no-usuarios-no-visible
                checkVisibilityUniqueness("on-no-usuarios-no-visible");
            } else if (selectedValue === "on-no-usuarios") {
                // Verificar si hay servicios con on-no-usuarios-no-visible activos
                checkVisibilityConflict("on-no-usuarios-no-visible", "on-no-usuarios");
            } else if (selectedValue === "sms") {
                // Verificar unicidad: solo puede haber uno con sms
                checkVisibilityUniqueness("sms");
            }
        });
    }
    
    function checkVisibilityConflict(conflictMode, currentMode) {
        fetch("/admin/check_visibility_conflict_ajax", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-CSRFToken": getCsrfToken()
            },
            body: JSON.stringify({ 
                conflict_mode: conflictMode,
                current_service_id: window.location.pathname.split('/').pop() // Obtener ID del servicio actual
            })
        })
        .then(r => r.json())
        .then(data => {
            if (data.status === "conflict") {
                alert(`❌ Error: No puedes activar '${currentMode}' porque hay servicios con '${conflictMode}' activos.\n\nServicios en conflicto: ${data.conflicting_services.join(', ')}\n\nCambia primero esos servicios a 'off' antes de continuar.`);
                
                // Revertir la selección
                visibilitySelect.value = visibilitySelect.dataset.originalValue || "off";
                syncHideOnPageRow();
            } else {
                // Guardar el valor actual como válido
                visibilitySelect.dataset.originalValue = visibilitySelect.value;
            }
        })
        .catch(err => {
            console.error("Error verificando conflicto de visibilidad:", err);
            alert("Error verificando conflicto de visibilidad. Inténtalo de nuevo.");
            visibilitySelect.value = visibilitySelect.dataset.originalValue || "off";
            syncHideOnPageRow();
        });
    }
    
    function checkVisibilityUniqueness(mode) {
        fetch("/admin/check_visibility_uniqueness_ajax", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-CSRFToken": getCsrfToken()
            },
            body: JSON.stringify({ 
                mode: mode,
                current_service_id: window.location.pathname.split('/').pop()
            })
        })
        .then(r => r.json())
        .then(data => {
            if (data.status === "duplicate") {
                alert(`❌ Error: Solo puede haber un servicio con modo '${mode}' activo.\n\nServicio existente: ${data.existing_service}\n\nCambia primero ese servicio a otro modo antes de continuar.`);
                
                // Revertir la selección
                visibilitySelect.value = visibilitySelect.dataset.originalValue || "off";
                syncHideOnPageRow();
            } else {
                // Guardar el valor actual como válido
                visibilitySelect.dataset.originalValue = visibilitySelect.value;
            }
        })
        .catch(err => {
            console.error("Error verificando unicidad de visibilidad:", err);
            alert("Error verificando unicidad de visibilidad. Inténtalo de nuevo.");
            visibilitySelect.value = visibilitySelect.dataset.originalValue || "off";
            syncHideOnPageRow();
        });
    }
    
    // Guardar valor inicial
    if (visibilitySelect) {
        visibilitySelect.dataset.originalValue = visibilitySelect.value;
    }
    syncHideOnPageRow();

    function initLinkEmailsModal() {
      const linkEmailsOverlay = document.getElementById("linkEmailsOverlay");
      const linkEmailsTitle = document.getElementById("linkEmailsTitle");
      const linkEmailsBody = document.getElementById("linkEmailsBody");
      const linkEmailsPhoneWrap = document.getElementById("linkEmailsPhoneWrap");
      const linkEmailsPhone = document.getElementById("linkEmailsPhone");
      const linkEmailsPagination = document.getElementById("linkEmailsPagination");
      const linkEmailsStatus = document.getElementById("linkEmailsStatus");
      const linkEmailsSave = document.getElementById("linkEmailsSave");
      const linkEmailsSearch = document.getElementById("linkEmailsSearch");
      const linkEmailsPageSize = document.getElementById("linkEmailsPageSize");
      let linkKind = "";
      let linkEmails = [];
      let linkSelected = {};
      let linkPage = 1;

      function currentPageSize(total) {
        const raw = linkEmailsPageSize ? linkEmailsPageSize.value : "10";
        if (raw === "all") return Math.max(total, 1);
        const size = parseInt(raw, 10);
        return size > 0 ? size : 10;
      }
      function visibleEmails() {
        const query = ((linkEmailsSearch && linkEmailsSearch.value) || "").trim().toLowerCase();
        if (!query) return linkEmails.slice();
        return linkEmails.filter(function (mail) { return mail.indexOf(query) !== -1; });
      }
      function pageSlice() {
        const list = visibleEmails();
        const size = currentPageSize(list.length);
        const pages = Math.max(1, Math.ceil(list.length / size));
        if (linkPage > pages) linkPage = pages;
        const start = (linkPage - 1) * size;
        return { list: list, size: size, pages: pages, rows: list.slice(start, start + size) };
      }

      function serviceId() {
        return (consultSms2fa && consultSms2fa.getAttribute("data-service-id")) || "";
      }
      function setStatus(text, danger) {
        if (!linkEmailsStatus) return;
        linkEmailsStatus.textContent = text || "";
        linkEmailsStatus.className = "videos-prod-modal-status m-0" + (danger ? " text-danger" : "");
      }
      function closeModal() {
        if (!linkEmailsOverlay) return;
        const active = document.activeElement;
        if (active && linkEmailsOverlay.contains(active)) active.blur();
        const bulkInput = document.getElementById("linkEmailsBulkInput");
        if (bulkInput) bulkInput.value = "";
        linkEmailsOverlay.classList.add("d-none");
        linkEmailsOverlay.setAttribute("aria-hidden", "true");
      }
      function pastedEmails() {
        const input = document.getElementById("linkEmailsBulkInput");
        const raw = input ? input.value : "";
        const seen = {};
        const wanted = [];
        raw.split(/[,\n\r\s]+/).forEach(function (item) {
          const mail = item.trim().toLowerCase();
          if (mail.indexOf("@") === -1 || seen[mail]) return;
          seen[mail] = true;
          wanted.push(mail);
        });
        return wanted;
      }
      function saveLinks() {
        const chosen = linkEmails.filter(function (mail) { return linkSelected[mail]; });
        const body = { kind: linkKind, emails: chosen };
        if (linkKind === "sms" && linkEmailsPhone) body.sms_config_id = Number(linkEmailsPhone.value);
        setStatus("Guardando...");
        return fetch("/admin/edit_service/" + serviceId() + "/link_emails", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRFToken": getCsrfToken() },
          body: JSON.stringify(body)
        }).then(function (res) { return res.json(); }).then(function (data) {
          if (!data || data.status !== "ok") {
            setStatus((data && data.message) || "No se pudo guardar.", true);
            return false;
          }
          return true;
        }).catch(function () {
          setStatus("No se pudo guardar.", true);
          return false;
        });
      }
      function applyBulk(select) {
        const wanted = pastedEmails();
        const input = document.getElementById("linkEmailsBulkInput");
        if (!wanted.length) {
          setStatus("Escribe al menos un correo.", true);
          return;
        }
        const known = {};
        linkEmails.forEach(function (mail) { known[String(mail).trim().toLowerCase()] = mail; });
        const next = {};
        Object.keys(linkSelected).forEach(function (mail) { if (linkSelected[mail]) next[mail] = true; });
        let changed = 0;
        let missing = 0;
        let untouched = 0;
        wanted.forEach(function (mail) {
          if (!known[mail]) {
            missing += 1;
            return;
          }
          const key = known[mail];
          if (select) {
            if (!next[key]) changed += 1;
            else untouched += 1;
            next[key] = true;
          } else if (next[key]) {
            delete next[key];
            changed += 1;
          } else {
            untouched += 1;
          }
        });
        if (!changed) {
          setStatus(missing && !untouched
            ? "Ninguno de esos correos está en esta lista."
            : (select ? "Esos correos ya están vinculados." : "Esos correos no están vinculados."), true);
          return;
        }
        const previous = linkSelected;
        linkSelected = next;
        paintPage();
        saveLinks().then(function (ok) {
          if (!ok) {
            linkSelected = previous;
            paintPage();
            return;
          }
          const verb = select ? "Se vincularon " : "Se desvincularon ";
          let text = verb + changed + " correo" + (changed === 1 ? "" : "s") + ".";
          if (missing) text += " " + missing + " no están en la lista.";
          text += select
            ? " Solo se vinculan correos que ya existen."
            : " Solo se desvinculan de este botón.";
          setStatus(text, false);
          if (input) input.value = "";
        });
      }
      function paintPage() {
        if (!linkEmailsBody) return;
        while (linkEmailsBody.firstChild) linkEmailsBody.removeChild(linkEmailsBody.firstChild);
        const view = pageSlice();
        const pages = view.pages;
        const start = (linkPage - 1) * view.size;
        if (!view.list.length) {
          const tr = document.createElement("tr");
          const td = document.createElement("td");
          td.colSpan = 2;
          td.textContent = "No hay correos.";
          tr.appendChild(td);
          linkEmailsBody.appendChild(tr);
        }
        view.rows.forEach(function (mail, index) {
          const tr = document.createElement("tr");
          tr.className = index % 2 ? "videos-prod-item videos-prod-item--alt" : "videos-prod-item";
          const name = document.createElement("td");
          name.textContent = mail;
          const cell = document.createElement("td");
          const box = document.createElement("input");
          const boxKey = "link-email-" + String(start + index);
          box.type = "checkbox";
          box.id = boxKey;
          box.name = boxKey;
          box.setAttribute("aria-label", mail);
          box.checked = !!linkSelected[mail];
          box.addEventListener("change", function () { linkSelected[mail] = box.checked; });
          cell.appendChild(box);
          tr.appendChild(name);
          tr.appendChild(cell);
          linkEmailsBody.appendChild(tr);
        });
        if (!linkEmailsPagination) return;
        while (linkEmailsPagination.firstChild) linkEmailsPagination.removeChild(linkEmailsPagination.firstChild);
        if (view.list.length <= view.size) return;
        const prev = document.createElement("button");
        prev.type = "button";
        prev.className = "btn-panel btn-blue";
        prev.textContent = "< Anterior";
        prev.disabled = linkPage <= 1;
        prev.addEventListener("click", function () {
          if (linkPage > 1) { linkPage -= 1; paintPage(); }
        });
        const info = document.createElement("span");
        info.textContent = "Página " + linkPage + " de " + pages;
        const next = document.createElement("button");
        next.type = "button";
        next.className = "btn-panel btn-blue";
        next.textContent = "Siguiente >";
        next.disabled = linkPage >= pages;
        next.addEventListener("click", function () {
          if (linkPage < pages) { linkPage += 1; paintPage(); }
        });
        linkEmailsPagination.appendChild(prev);
        linkEmailsPagination.appendChild(info);
        linkEmailsPagination.appendChild(next);
      }
      function applyPayload(data) {
        linkEmails = (data && data.emails) || [];
        linkSelected = {};
        ((data && data.selected) || []).forEach(function (mail) { linkSelected[mail] = true; });
        linkPage = 1;
        if (linkEmailsSearch) linkEmailsSearch.value = "";
        syncLinkSearchClear();
        if (linkKind === "sms" && linkEmailsPhone) {
          const current = String((data && data.sms_config_id) || "");
          if (!linkEmailsPhone.options.length && data.phones) {
            data.phones.forEach(function (phone) {
              const opt = document.createElement("option");
              opt.value = String(phone.id);
              opt.textContent = phone.label || String(phone.id);
              linkEmailsPhone.appendChild(opt);
            });
          }
          if (current) linkEmailsPhone.value = current;
        }
        paintPage();
      }
      function loadEmails(smsConfigId) {
        setStatus("Cargando...");
        let url = "/admin/edit_service/" + serviceId() + "/link_emails?kind=" + encodeURIComponent(linkKind);
        if (linkKind === "sms" && smsConfigId) url += "&sms_config_id=" + encodeURIComponent(smsConfigId);
        fetch(url, { headers: { "X-CSRFToken": getCsrfToken() } })
          .then(function (res) { return res.json(); })
          .then(function (data) {
            if (!data || data.status !== "ok") {
              setStatus((data && data.message) || "No se pudo cargar.", true);
              return;
            }
            setStatus("");
            applyPayload(data);
          })
          .catch(function () { setStatus("No se pudo cargar.", true); });
      }
      function openModal(kind) {
        if (!linkEmailsOverlay) return;
        linkKind = kind;
        const linkEmailsTitleText = document.getElementById("linkEmailsTitleText");
        if (linkEmailsTitleText) linkEmailsTitleText.textContent = kind === "sms" ? "Vincular correos sms" : "Vincular correos 2fa";
        if (linkEmailsPhoneWrap) linkEmailsPhoneWrap.hidden = kind !== "sms";
        if (linkEmailsPhone && kind === "2fa") {
          while (linkEmailsPhone.firstChild) linkEmailsPhone.removeChild(linkEmailsPhone.firstChild);
        }
        linkEmailsOverlay.classList.remove("d-none");
        linkEmailsOverlay.setAttribute("aria-hidden", "false");
        loadEmails(kind === "sms" && linkEmailsPhone ? linkEmailsPhone.value : "");
      }
      if (linkEmails2faBtn) {
        linkEmails2faBtn.addEventListener("click", function () {
          if (!linkEmails2faBtn.disabled) openModal("2fa");
        });
      }
      if (linkEmailsSmsBtn) {
        linkEmailsSmsBtn.addEventListener("click", function () {
          if (!linkEmailsSmsBtn.disabled) openModal("sms");
        });
      }
      const closeBtn = document.getElementById("linkEmailsClose");
      if (closeBtn) closeBtn.addEventListener("click", closeModal);
      if (linkEmailsOverlay) {
        linkEmailsOverlay.addEventListener("click", function (event) {
          if (event.target === linkEmailsOverlay) closeModal();
        });
      }
      const bulkShow = document.getElementById("linkEmailsBulkShow");
      const bulkRemove = document.getElementById("linkEmailsBulkRemove");
      if (bulkShow) bulkShow.addEventListener("click", function () { applyBulk(true); });
      if (bulkRemove) bulkRemove.addEventListener("click", function () { applyBulk(false); });
      const linkInfoOverlay = document.getElementById("linkEmailsInfoOverlay");
      const linkInfoPopup = document.getElementById("linkEmailsInfoPopup");
      const linkInfoText = document.getElementById("linkEmailsInfoText");
      const linkInfoClose = document.getElementById("linkEmailsInfoClose");
      function openLinkInfo(kind) {
        if (!linkInfoOverlay || !linkInfoText) return;
        linkInfoText.textContent = kind === "sms"
          ? "Añadir masivamente vincula y guarda los correos que ya están en el número SMS. Sacar masivamente solo los desvincula de este botón. No borra el correo del número."
          : "Añadir masivamente vincula y guarda los correos que ya existen en 2FA. Sacar masivamente solo los desvincula de este botón. No borra el correo de 2FA.";
        linkInfoOverlay.classList.remove("modal-hidden");
        linkInfoOverlay.setAttribute("aria-hidden", "false");
        linkInfoOverlay.removeAttribute("inert");
        if (linkInfoPopup) linkInfoPopup.classList.remove("modal-hidden");
      }
      function closeLinkInfo() {
        if (!linkInfoOverlay) return;
        const active = document.activeElement;
        if (active && linkInfoOverlay.contains(active)) active.blur();
        linkInfoOverlay.classList.add("modal-hidden");
        linkInfoOverlay.setAttribute("aria-hidden", "true");
        linkInfoOverlay.setAttribute("inert", "");
        if (linkInfoPopup) linkInfoPopup.classList.add("modal-hidden");
      }
      const linkInfoBtn = document.getElementById("linkEmailsInfo");
      if (linkInfoBtn) linkInfoBtn.addEventListener("click", function () { openLinkInfo(linkKind); });
      if (linkInfoClose) linkInfoClose.addEventListener("click", closeLinkInfo);
      if (linkInfoOverlay) {
        linkInfoOverlay.addEventListener("click", function (event) {
          if (event.target === linkInfoOverlay) closeLinkInfo();
        });
      }
      const markAll = document.getElementById("linkEmailsMarkAll");
      const unmarkAll = document.getElementById("linkEmailsUnmarkAll");
      if (markAll) markAll.addEventListener("click", function () {
        pageSlice().rows.forEach(function (mail) { linkSelected[mail] = true; });
        paintPage();
      });
      if (unmarkAll) unmarkAll.addEventListener("click", function () {
        pageSlice().rows.forEach(function (mail) { linkSelected[mail] = false; });
        paintPage();
      });
      const linkEmailsSearchClear = document.getElementById("linkEmailsSearchClear");
      function syncLinkSearchClear() {
        if (!linkEmailsSearchClear || !linkEmailsSearch) return;
        linkEmailsSearchClear.hidden = !linkEmailsSearch.value;
      }
      if (linkEmailsSearch) {
        linkEmailsSearch.addEventListener("input", function () {
          linkPage = 1;
          syncLinkSearchClear();
          paintPage();
        });
      }
      if (linkEmailsSearchClear && linkEmailsSearch) {
        linkEmailsSearchClear.addEventListener("click", function () {
          linkEmailsSearch.value = "";
          linkEmailsSearch.focus();
          linkPage = 1;
          syncLinkSearchClear();
          paintPage();
        });
      }
      if (linkEmailsPageSize) {
        linkEmailsPageSize.addEventListener("change", function () {
          linkPage = 1;
          paintPage();
        });
      }
      if (linkEmailsPhone) {
        linkEmailsPhone.addEventListener("change", function () { loadEmails(linkEmailsPhone.value); });
      }
      if (linkEmailsSave) {
        linkEmailsSave.addEventListener("click", function () {
          linkEmailsSave.disabled = true;
          saveLinks().then(function (ok) {
            linkEmailsSave.disabled = false;
            if (ok) closeModal();
          });
        });
      }
    }

});
  