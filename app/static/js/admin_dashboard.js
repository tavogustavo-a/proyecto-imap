// app/static/js/admin_dashboard.js
// Lógica del botón "Cerrar sesión y limpiar cookies": static/js/logout_all_cookies_btn.js

document.addEventListener('DOMContentLoaded', function() {
    // ON/OFF global del buzón de mensajes (no afecta al observador IMAP de seguridad)
    const toggleBuzonBtn = document.getElementById('toggleEmailBuzonBtn');
    
    if (toggleBuzonBtn) {
        const buzonOffModal = document.getElementById('buzonOffModal');
        const buzonOffCancel = document.getElementById('buzonOffCancel');
        const buzonOffConfirm = document.getElementById('buzonOffConfirm');

        function closeBuzonOffModal() {
            if (buzonOffModal) buzonOffModal.classList.add('d-none');
        }

        function sendBuzonToggle(btn) {
            btn.disabled = true;
            fetch('/admin/toggle_email_buzon_ajax', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-CSRFToken': getCsrfToken() },
                body: JSON.stringify({}),
                credentials: 'same-origin'
            })
            .then(function(r) { return r.json(); })
            .then(function(data) {
                if (data.success) {
                    const active = data.enabled;
                    btn.setAttribute('data-enabled', active ? 'true' : 'false');
                    paintStateSwitch(btn, !!active);
                }
            })
            .catch(function() { })
            .finally(function() { btn.disabled = false; });
        }

        toggleBuzonBtn.addEventListener('click', function() {
            const btn = this;
            if (btn.disabled) return;
            const isOn = btn.getAttribute('data-enabled') === 'true';
            if (isOn && buzonOffModal) {
                buzonOffModal.classList.remove('d-none');
                return;
            }
            sendBuzonToggle(btn);
        });

        if (buzonOffCancel) {
            buzonOffCancel.addEventListener('click', closeBuzonOffModal);
        }
        if (buzonOffModal) {
            buzonOffModal.addEventListener('click', function(e) {
                if (e.target === buzonOffModal) closeBuzonOffModal();
            });
        }
        if (buzonOffConfirm) {
            buzonOffConfirm.addEventListener('click', function() {
                closeBuzonOffModal();
                sendBuzonToggle(toggleBuzonBtn);
            });
        }
    }

    const observerSwitch = document.getElementById('observerEnabledSwitch');
    const observerEnabledHidden = document.getElementById('observerEnabledHidden');
    if (observerSwitch && observerEnabledHidden) {
        observerSwitch.addEventListener('click', function () {
            const currentlyOn = this.getAttribute('data-enabled') === 'true';
            const on = !currentlyOn;
            this.setAttribute('data-enabled', on ? 'true' : 'false');
            paintStateSwitch(this, on);
            observerEnabledHidden.value = on ? '1' : '0';
        });
    }

    const configFileInput = document.getElementById('configFile');
    const configFileTrigger = document.getElementById('configFileTrigger');
    const configFileTriggerText = document.getElementById('configFileTriggerText');
    if (configFileInput && configFileTrigger && configFileTriggerText) {
        const configFileTriggerIcon = configFileTrigger.querySelector('.import-export-file-trigger-icon');
        function setConfigFileTriggerReady(ready) {
            if (ready) {
                configFileTriggerText.textContent = 'Subido listo';
                configFileTrigger.classList.add('import-export-file-trigger--ready');
                configFileTrigger.setAttribute('title', 'Archivo JSON seleccionado');
                configFileTrigger.setAttribute('aria-label', 'Archivo JSON seleccionado');
                if (configFileTriggerIcon) {
                    configFileTriggerIcon.classList.remove('fa-upload');
                    configFileTriggerIcon.classList.add('fa-check');
                }
            } else {
                configFileTriggerText.textContent = 'Subir archivo';
                configFileTrigger.classList.remove('import-export-file-trigger--ready');
                configFileTrigger.setAttribute('title', 'Subir archivo JSON');
                configFileTrigger.setAttribute('aria-label', 'Subir archivo JSON');
                if (configFileTriggerIcon) {
                    configFileTriggerIcon.classList.remove('fa-check');
                    configFileTriggerIcon.classList.add('fa-upload');
                }
            }
        }
        configFileInput.addEventListener('change', function () {
            setConfigFileTriggerReady(configFileInput.files && configFileInput.files.length > 0);
        });
    }

    const securitySettingsForm = document.getElementById('securitySettingsForm');
    if (securitySettingsForm) {
        securitySettingsForm.addEventListener('submit', function (e) {
            e.preventDefault();
            const submitBtn = securitySettingsForm.querySelector('button[type="submit"]');
            if (submitBtn) submitBtn.disabled = true;

            fetch(securitySettingsForm.action, {
                method: 'POST',
                headers: {
                    'X-Requested-With': 'XMLHttpRequest',
                    'X-CSRFToken': getCsrfToken()
                },
                body: new FormData(securitySettingsForm),
                credentials: 'same-origin'
            })
                .then(function (r) {
                    return r.json().then(function (data) {
                        return { ok: r.ok, data: data };
                    });
                })
                .then(function (result) {
                    const data = result.data || {};
                    if (result.ok && data.success) {
                        alert(data.message || 'Tiempos de seguridad guardados.');
                    } else {
                        alert(data.message || 'Error al guardar los tiempos.');
                    }
                })
                .catch(function () {
                    alert('Error de red al guardar los tiempos.');
                })
                .finally(function () {
                    if (submitBtn) submitBtn.disabled = false;
                });
        });
    }

    // ======= LÓGICA PARA APIs GLOBALES (ADMIN) =======
    (function wireProyectosPropiosCollapse() {
        const toggle = document.getElementById("proyectosPropiosToggle");
        const body = document.getElementById("proyectos-propios-body");
        if (!toggle || !body) return;

        function applyState(collapsed) {
            body.hidden = collapsed;
            toggle.classList.toggle("is-collapsed", collapsed);
            toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
        }

        function saveState(collapsed) {
            fetch("/tienda/admin/proyectos-propios-state", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-CSRFToken": getCsrfToken()
                },
                body: JSON.stringify({ collapsed: collapsed })
            }).catch(function () {});
        }

        fetch("/tienda/admin/proyectos-propios-state", { method: "GET" })
            .then(function (response) { return response.json(); })
            .then(function (data) {
                applyState(!!(data && data.collapsed));
            })
            .catch(function () {});

        function toggleState() {
            const collapsed = toggle.getAttribute("aria-expanded") !== "false";
            applyState(collapsed);
            saveState(collapsed);
        }

        toggle.addEventListener("click", toggleState);
        toggle.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter" || ev.key === " ") {
                ev.preventDefault();
                toggleState();
            }
        });
    })();

    const globalLinkedApisList = document.getElementById("globalLinkedApisList");
    const addGlobalApiBtn = document.getElementById("addGlobalApiBtn");
    const newGlobalApiProduct = document.getElementById("newGlobalApiProduct");
    const newGlobalApiIp = document.getElementById("newGlobalApiIp");
    const newGlobalApiToken = document.getElementById("newGlobalApiToken");
    const globalApiMsg = document.getElementById("globalApiMsg");

    const editGlobalApiModal = document.getElementById("editGlobalApiModal");
    const closeEditGlobalApiModalBtn = document.getElementById("closeEditGlobalApiModalBtn");
    const editGlobalApiId = document.getElementById("editGlobalApiId");
    const editGlobalApiProduct = document.getElementById("editGlobalApiProduct");
    const editGlobalApiIp = document.getElementById("editGlobalApiIp");
    const editGlobalApiToken = document.getElementById("editGlobalApiToken");
    const saveEditGlobalApiBtn = document.getElementById("saveEditGlobalApiBtn");

    const globalLinkedApisInfoBtn = document.getElementById("globalLinkedApisInfoBtn");
    const globalLinkedApisInfoModal = document.getElementById("globalLinkedApisInfoModal");
    const closeGlobalLinkedApisInfoBtn = document.getElementById("closeGlobalLinkedApisInfoBtn");
    const okGlobalLinkedApisInfoBtn = document.getElementById("okGlobalLinkedApisInfoBtn");

    function openGlobalLinkedApisInfo() {
        if (!globalLinkedApisInfoModal) return;
        globalLinkedApisInfoModal.removeAttribute("hidden");
        globalLinkedApisInfoModal.classList.remove("popup-hide");
        globalLinkedApisInfoModal.classList.add("popup-show");
    }

    function closeGlobalLinkedApisInfo() {
        if (!globalLinkedApisInfoModal) return;
        globalLinkedApisInfoModal.classList.remove("popup-show");
        globalLinkedApisInfoModal.classList.add("popup-hide");
        globalLinkedApisInfoModal.setAttribute("hidden", "");
    }

    if (globalLinkedApisInfoBtn) {
        globalLinkedApisInfoBtn.addEventListener("click", function (e) {
            e.preventDefault();
            openGlobalLinkedApisInfo();
        });
    }
    if (closeGlobalLinkedApisInfoBtn) {
        closeGlobalLinkedApisInfoBtn.addEventListener("click", closeGlobalLinkedApisInfo);
    }
    if (okGlobalLinkedApisInfoBtn) {
        okGlobalLinkedApisInfoBtn.addEventListener("click", closeGlobalLinkedApisInfo);
    }

    function getCsrfToken() {
        const metaTag = document.querySelector('meta[name="csrf_token"]');
        return metaTag ? metaTag.getAttribute('content') : '';
    }

    function escapeHtml(unsafe) {
        if (!unsafe) return '';
        return unsafe
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    let partnerBindUsers = [];

    function fillOwnerSelect(selectEl, users, selectedId, usernameHint) {
        if (!selectEl) return;
        const owner = (users || []).find(function (u) {
            return String(u.id) === String(selectedId || "");
        });
        const name = (owner && owner.username) || usernameHint || "";
        if (window.PartnerOwnerPicker) {
            window.PartnerOwnerPicker.setValue(selectEl, selectedId || "", name);
            return;
        }
        selectEl.value = selectedId ? String(selectedId) : "";
    }

    function fillAllOwnerSelects(users) {
        partnerBindUsers = Array.isArray(users) ? users : [];
        if (window.PartnerOwnerPicker) {
            window.PartnerOwnerPicker.mergeUsers(partnerBindUsers);
            window.PartnerOwnerPicker.bindAll();
        }
    }

    function fetchPartnerBindUsers() {
        return fetch("/api/partner/v1/admin/settings/", {
            method: "GET",
            headers: { "X-CSRFToken": getCsrfToken() },
            credentials: "same-origin",
        })
            .then(function (res) {
                return res.json();
            })
            .then(function (data) {
                const users = (data && data.data && data.data.users) || [];
                fillAllOwnerSelects(users);
                return users;
            })
            .catch(function () {
                return [];
            });
    }

    function ownerLabelFromProject(p) {
        return (p && (p.owner_username || p.name)) || "";
    }

    function maskToken(t) {
        const s = String(t || "");
        if (!s) return "";
        if (s.length <= 10) return "••••••••";
        return s.slice(0, 6) + "…" + s.slice(-4);
    }

    function fetchGlobalApis() {
        if (!globalLinkedApisList) return;
        fetch("/admin/global_linked_projects", {
            method: "GET",
            headers: { "X-CSRFToken": getCsrfToken() }
        })
        .then(res => res.json())
        .then(data => {
            if (data.status === "ok") {
                renderGlobalApis(data.projects);
            } else {
                globalLinkedApisList.innerHTML = `<p class="text-danger text-center">Error: ${data.message}</p>`;
            }
        })
        .catch(err => {
            console.error("Error fetching global APIs:", err);
            globalLinkedApisList.innerHTML = `<p class="text-danger text-center">Error de red.</p>`;
        });
    }

    function renderGlobalApis(projects) {
        if (!globalLinkedApisList) return;
        globalLinkedApisList.innerHTML = "";
        if (!projects || projects.length === 0) {
            globalLinkedApisList.innerHTML = '<p class="mut text-center">No hay APIs vinculadas.</p>';
            return;
        }

        projects.forEach(p => {
            const div = document.createElement("div");
            div.className = "linked-api-item d-flex justify-content-between align-items-center mb-05 p-05 text-left";
            div.innerHTML = `
                <div class="flex-grow-1 ml-05">
                    <strong>${escapeHtml((p.product_label || "Notas Tupremiumm") + (p.ip ? " - " + p.ip : ""))}</strong>
                </div>
                <div class="d-flex gap-05 mr-05 align-items-center flex-wrap">
                    <button type="button" class="btn-blue row-test-btn test-global-project-btn" data-id="${p.id}" title="Probar" aria-label="Probar">
                        <i class="fas fa-plug" aria-hidden="true"></i>
                    </button>
                    <button type="button" class="btn-orange edit-global-project-btn row-icon-btn" 
                            data-id="${p.id}" data-owner-id="${p.owner_user_id || ""}" 
                            data-owner-username="${escapeHtml(ownerLabelFromProject(p))}"
                            data-name="${escapeHtml(p.name || "")}"
                            data-product="${escapeHtml(p.product_code || "bloc_notas")}"
                            data-ip="${escapeHtml(p.ip || "")}"
                            data-url="${escapeHtml(p.url || "")}"
                            data-token="${escapeHtml(p.token)}"
                            title="Editar" aria-label="Editar">
                        <i class="fas fa-pen" aria-hidden="true"></i>
                    </button>
                    <button type="button" class="btn-panel btn-red btn-sm delete-global-project-btn" data-id="${p.id}">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            `;
            globalLinkedApisList.appendChild(div);
        });

        // Event listeners para editar y borrar
        globalLinkedApisList.querySelectorAll(".edit-global-project-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                editGlobalApiId.value = btn.dataset.id;
                if (editGlobalApiProduct) editGlobalApiProduct.value = btn.dataset.product || "bloc_notas";
                if (editGlobalApiIp) editGlobalApiIp.value = btn.dataset.ip || "";
                var editGlobalApiUrl = document.getElementById("editGlobalApiUrl");
                if (editGlobalApiUrl) editGlobalApiUrl.value = btn.dataset.url || "";
                editGlobalApiToken.value = btn.dataset.token;
                editGlobalApiModal.classList.remove("popup-hide");
                editGlobalApiModal.classList.add("popup-show");
            });
        });

        globalLinkedApisList.querySelectorAll(".test-global-project-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const projectId = btn.dataset.id;
                if (!projectId) return;
                paintTestButtonBusy(btn, true, "Probando conexión...");
                fetch(`/admin/global_linked_projects/${projectId}/test`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": getCsrfToken()
                    },
                    body: JSON.stringify({})
                })
                .then(res => res.json())
                .then(data => {
                    if (data.status === "ok") {
                        if (window.showPartnerApiNotice) window.showPartnerApiNotice(data.message || "Conexión correcta.");
                        else alertImapTestResult(true, data.message || "Conexión correcta.");
                    } else if (window.showPartnerApiNotice) {
                        window.showPartnerApiNotice(data.message || "No se pudo probar la conexión.");
                    } else {
                        alertImapTestResult(false, data.message || "No se pudo probar la conexión.");
                    }
                })
                .catch(() => {
                    alertImapTestOffline();
                })
                .finally(() => {
                    paintTestButtonBusy(btn, false);
                });
            });
        });

        globalLinkedApisList.querySelectorAll(".delete-global-project-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const modal = document.getElementById("linkedDeleteModal");
                const okBtn = document.getElementById("linkedDeleteOk");
                const cancelBtn = document.getElementById("linkedDeleteCancel");
                if (!modal || !okBtn) return;
                modal.hidden = false;
                function closeDelete() {
                    modal.hidden = true;
                    okBtn.removeEventListener("click", onOk);
                    if (cancelBtn) cancelBtn.removeEventListener("click", closeDelete);
                }
                function onOk() {
                    closeDelete();
                    fetch(`/admin/global_linked_projects/${btn.dataset.id}`, {
                        method: "DELETE",
                        headers: { "X-CSRFToken": getCsrfToken() }
                    })
                    .then(res => res.json())
                    .then(data => {
                        if (data.status === "ok") fetchGlobalApis();
                        else if (window.showPartnerApiNotice) window.showPartnerApiNotice("Error: " + data.message);
                    });
                }
                okBtn.addEventListener("click", onOk);
                if (cancelBtn) cancelBtn.addEventListener("click", closeDelete);
            });
        });
    }

    if (addGlobalApiBtn) {
        addGlobalApiBtn.addEventListener("click", () => {
            const productCode = newGlobalApiProduct ? newGlobalApiProduct.value : "";
            const ip = newGlobalApiIp ? newGlobalApiIp.value.trim() : "";
            const urlEl = document.getElementById("newGlobalApiUrl");
            const url = urlEl ? urlEl.value.trim() : "";
            const token = newGlobalApiToken.value.trim();

            if (!productCode || !url || !ip || !token) {
                globalApiMsg.textContent = "Faltan datos obligatorios.";
                globalApiMsg.className = "text-italic text-danger";
                return;
            }

            addGlobalApiBtn.disabled = true;
            globalApiMsg.textContent = "Agregando...";
            globalApiMsg.className = "text-italic text-orange";

            fetch("/admin/global_linked_projects", {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-CSRFToken": getCsrfToken() },
                body: JSON.stringify({
                    product_code: productCode,
                    url,
                    ip,
                    token
                })
            })
            .then(res => res.json())
            .then(data => {
                if (data.status === "ok") {
                    globalApiMsg.textContent = "API agregada correctamente.";
                    globalApiMsg.className = "text-italic text-success";
                    if (newGlobalApiProduct) newGlobalApiProduct.value = "";
                    if (newGlobalApiIp) newGlobalApiIp.value = "";
                    if (urlEl) urlEl.value = "";
                    newGlobalApiToken.value = "";
                    fetchGlobalApis();
                } else {
                    globalApiMsg.textContent = "Error: " + data.message;
                    globalApiMsg.className = "text-italic text-danger";
                }
            })
            .catch(function () {
                globalApiMsg.textContent = "Error de red.";
                globalApiMsg.className = "text-italic text-danger";
            })
            .finally(function () {
                addGlobalApiBtn.disabled = false;
            });
        });
    }

    if (closeEditGlobalApiModalBtn) {
        closeEditGlobalApiModalBtn.addEventListener("click", () => {
            editGlobalApiModal.classList.remove("popup-show");
            editGlobalApiModal.classList.add("popup-hide");
        });
    }

    if (saveEditGlobalApiBtn) {
        saveEditGlobalApiBtn.addEventListener("click", () => {
            const editUrlEl = document.getElementById("editGlobalApiUrl");
            const payload = {
                product_code: editGlobalApiProduct ? editGlobalApiProduct.value : "",
                url: editUrlEl ? editUrlEl.value.trim() : "",
                ip: editGlobalApiIp ? editGlobalApiIp.value.trim() : "",
                token: editGlobalApiToken.value.trim()
            };
            if (!payload.product_code || !payload.url || !payload.ip || !payload.token) {
                alert("Faltan datos obligatorios.");
                return;
            }
            fetch(`/admin/global_linked_projects/${editGlobalApiId.value}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json", "X-CSRFToken": getCsrfToken() },
                body: JSON.stringify(payload)
            })
            .then(res => res.json())
            .then(data => {
                if (data.status === "ok") {
                    editGlobalApiModal.classList.remove("popup-show");
                    editGlobalApiModal.classList.add("popup-hide");
                    fetchGlobalApis();
                } else alert("Error: " + data.message);
            });
        });
    }

    // Cerrar modal al hacer clic fuera
    document.addEventListener('mousedown', function(e) {
        if (e.target.closest('.pd-owner-picker-overlay')) return;
        if (editGlobalApiModal && (editGlobalApiModal.classList.contains('popup-show'))) {
            if (!editGlobalApiModal.contains(e.target) && !e.target.closest('.edit-global-project-btn')) {
                editGlobalApiModal.classList.remove("popup-show");
                editGlobalApiModal.classList.add("popup-hide");
            }
        }
        if (globalLinkedApisInfoModal && globalLinkedApisInfoModal.classList.contains('popup-show')) {
            if (!globalLinkedApisInfoModal.contains(e.target) && !e.target.closest('#globalLinkedApisInfoBtn')) {
                closeGlobalLinkedApisInfo();
            }
        }
    });

    fetchPartnerBindUsers().then(function () {
        fetchGlobalApis();
    });
    // ======= FIN LÓGICA APIs GLOBALES =======

    // ======= UI secciones API licencias (diseño; sin backend aún) =======
    function setupUiOnlyLinkedApiSection(cfg) {
        const listEl = document.getElementById(cfg.listId);
        if (!listEl) return;
        const addBtn = document.getElementById(cfg.addBtnId);
        const ownerSelect = document.getElementById(cfg.ownerSelectId);
        const tokenInput = document.getElementById(cfg.tokenInputId);
        const msgEl = document.getElementById(cfg.msgId);

        const editModal = document.getElementById(cfg.editModalId);
        const closeEditBtn = document.getElementById(cfg.closeEditBtnId);
        const editId = document.getElementById(cfg.editIdFieldId);
        const editOwnerSelect = document.getElementById(cfg.editOwnerSelectId);
        const editToken = document.getElementById(cfg.editTokenId);
        const saveEditBtn = document.getElementById(cfg.saveEditBtnId);

        const infoBtn = document.getElementById(cfg.infoBtnId);
        const infoModal = document.getElementById(cfg.infoModalId);
        const closeInfoBtn = document.getElementById(cfg.closeInfoBtnId);
        const okInfoBtn = document.getElementById(cfg.okInfoBtnId);

        let items = [];
        let nextId = 1;
        const editBtnClass = cfg.editBtnClass;
        const deleteBtnClass = cfg.deleteBtnClass;
        const testBtnClass = cfg.testBtnClass || "test-linked-api-btn";
        const enableTest = !!cfg.enableTest;
        const testUrl = cfg.testUrl || "";

        function openInfo() {
            if (!infoModal) return;
            infoModal.removeAttribute("hidden");
            infoModal.classList.remove("popup-hide");
            infoModal.classList.add("popup-show");
        }

        function closeInfo() {
            if (!infoModal) return;
            infoModal.classList.remove("popup-show");
            infoModal.classList.add("popup-hide");
            infoModal.setAttribute("hidden", "");
        }

        function closeEdit() {
            if (!editModal) return;
            editModal.classList.remove("popup-show");
            editModal.classList.add("popup-hide");
        }

        function setMsg(text, isError) {
            if (!msgEl) return;
            msgEl.textContent = text || "";
            msgEl.className = isError ? "text-italic text-danger" : "text-italic";
        }

        function render() {
            if (!listEl) return;
            listEl.innerHTML = "";
            if (!items.length) return;

            items.forEach(function (p) {
                const div = document.createElement("div");
                div.className = "linked-api-item d-flex justify-content-between align-items-center mb-05 p-05 text-left";
                const testBtnHtml = enableTest
                    ? '<button type="button" class="btn-blue row-test-btn ' +
                      testBtnClass +
                      '" data-id="' +
                      String(p.id) +
                      '" title="Probar" aria-label="Probar"><i class="fas fa-plug" aria-hidden="true"></i></button>'
                    : "";
                div.innerHTML =
                    '<div class="flex-grow-1 ml-05">' +
                    "<strong>" +
                    escapeHtml(ownerLabelFromProject(p)) +
                    "</strong><br>" +
                    '<small class="text-muted">Token ' +
                    escapeHtml(maskToken(p.token)) +
                    "</small>" +
                    "</div>" +
                    '<div class="d-flex gap-05 mr-05 align-items-center flex-wrap">' +
                    testBtnHtml +
                    '<button type="button" class="btn-orange row-icon-btn ' +
                    editBtnClass +
                    '" data-id="' +
                    String(p.id) +
                    '"><i class="fas fa-pen" aria-hidden="true"></i></button>' +
                    '<button type="button" class="btn-panel btn-red btn-sm ' +
                    deleteBtnClass +
                    '" data-id="' +
                    String(p.id) +
                    '"><i class="fas fa-trash"></i></button>' +
                    "</div>";
                listEl.appendChild(div);
            });

            listEl.querySelectorAll("." + editBtnClass).forEach(function (btn) {
                btn.addEventListener("click", function () {
                    const id = parseInt(btn.dataset.id, 10);
                    const item = items.find(function (x) {
                        return x.id === id;
                    });
                    if (!item || !editModal) return;
                    editId.value = String(item.id);
                    fillOwnerSelect(editOwnerSelect, partnerBindUsers, item.owner_user_id || "", item.owner_username || item.name || "");
                    editToken.value = item.token;
                    editModal.classList.remove("popup-hide");
                    editModal.classList.add("popup-show");
                });
            });

            if (enableTest && testUrl) {
                listEl.querySelectorAll("." + testBtnClass).forEach(function (btn) {
                    btn.addEventListener("click", function () {
                        const id = parseInt(btn.dataset.id, 10);
                        const item = items.find(function (x) {
                            return x.id === id;
                        });
                        if (!item) return;
                        paintTestButtonBusy(btn, true, "Probando conexión...");
                        fetch(testUrl, {
                            method: "POST",
                            headers: {
                                "Content-Type": "application/json",
                                "X-CSRFToken": getCsrfToken(),
                            },
                            body: JSON.stringify({
                                name: ownerLabelFromProject(item),
                                owner_user_id: item.owner_user_id,
                                token: item.token,
                            }),
                        })
                            .then(function (res) {
                                return res.json();
                            })
                            .then(function (data) {
                                if (data.status === "ok") {
                                    alertImapTestResult(true, data.message || "Conexión correcta.");
                                } else {
                                    alertImapTestResult(false, data.message || "No se pudo probar la conexión.");
                                }
                            })
                            .catch(function () {
                                alertImapTestOffline();
                            })
                            .finally(function () {
                                paintTestButtonBusy(btn, false);
                            });
                    });
                });
            }

            listEl.querySelectorAll("." + deleteBtnClass).forEach(function (btn) {
                btn.addEventListener("click", function () {
                    if (!confirm(cfg.deleteConfirm || "¿Seguro que quieres eliminar este registro?")) return;
                    const id = parseInt(btn.dataset.id, 10);
                    items = items.filter(function (x) {
                        return x.id !== id;
                    });
                    setMsg("");
                    render();
                });
            });
        }

        if (infoBtn) {
            infoBtn.addEventListener("click", function (e) {
                e.preventDefault();
                openInfo();
            });
        }
        if (closeInfoBtn) closeInfoBtn.addEventListener("click", closeInfo);
        if (okInfoBtn) okInfoBtn.addEventListener("click", closeInfo);

        function bindOwnerToken(ownerUserId, token) {
            const bindUrl = cfg.bindUrl || "";
            if (!bindUrl) {
                return Promise.resolve({ status: "ok" });
            }
            return fetch(bindUrl, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-CSRFToken": getCsrfToken(),
                },
                body: JSON.stringify({
                    owner_user_id: parseInt(ownerUserId, 10),
                    token: token,
                }),
            }).then(function (res) {
                return res.json();
            });
        }

        if (addBtn) {
            addBtn.addEventListener("click", function () {
                const ownerUserId = (ownerSelect && ownerSelect.value) || "";
                const token = (tokenInput && tokenInput.value.trim()) || "";
                if (!ownerUserId || !token) {
                    setMsg("Faltan datos obligatorios.", true);
                    return;
                }
                const owner = partnerBindUsers.find(function (u) {
                    return String(u.id) === String(ownerUserId);
                });
                const wrap = ownerSelect && ownerSelect.closest("[data-owner-picker]");
                const pickerLabel = wrap && wrap.querySelector(".pd-owner-picker-btn-label");
                const ownerName = (owner && owner.username) || (wrap && wrap.classList.contains("has-value") && pickerLabel && pickerLabel.textContent.trim()) || "";
                bindOwnerToken(ownerUserId, token).then(function (data) {
                    if (data && data.status && data.status !== "ok") {
                        setMsg("Error: " + (data.message || "No se pudo vincular el token."), true);
                        return;
                    }
                    items.push({
                        id: nextId++,
                        owner_user_id: parseInt(ownerUserId, 10),
                        owner_username: ownerName,
                        name: ownerName,
                        token: token,
                    });
                    if (window.PartnerOwnerPicker) {
                        window.PartnerOwnerPicker.clear(ownerSelect);
                    } else if (ownerSelect) {
                        ownerSelect.value = "";
                    }
                    if (tokenInput) tokenInput.value = "";
                    setMsg("");
                    render();
                }).catch(function () {
                    setMsg("Error de red al vincular el token.", true);
                });
            });
        }

        if (closeEditBtn) closeEditBtn.addEventListener("click", closeEdit);

        if (saveEditBtn) {
            saveEditBtn.addEventListener("click", function () {
                const id = parseInt(editId && editId.value, 10);
                const item = items.find(function (x) {
                    return x.id === id;
                });
                if (!item) return;
                const ownerUserId = (editOwnerSelect && editOwnerSelect.value) || "";
                const token = (editToken && editToken.value.trim()) || "";
                if (!ownerUserId || !token) {
                    alert("Faltan datos obligatorios.");
                    return;
                }
                const owner = partnerBindUsers.find(function (u) {
                    return String(u.id) === String(ownerUserId);
                });
                const wrap = editOwnerSelect && editOwnerSelect.closest("[data-owner-picker]");
                const pickerLabel = wrap && wrap.querySelector(".pd-owner-picker-btn-label");
                const ownerName = (owner && owner.username) || (wrap && wrap.classList.contains("has-value") && pickerLabel && pickerLabel.textContent.trim()) || "";
                bindOwnerToken(ownerUserId, token).then(function (data) {
                    if (data && data.status && data.status !== "ok") {
                        alert("Error: " + (data.message || "No se pudo vincular el token."));
                        return;
                    }
                    item.owner_user_id = parseInt(ownerUserId, 10);
                    item.owner_username = ownerName;
                    item.name = ownerName;
                    item.token = token;
                    closeEdit();
                    render();
                }).catch(function () {
                    alert("Error de red al vincular el token.");
                });
            });
        }

        document.addEventListener("mousedown", function (e) {
            if (e.target.closest(".pd-owner-picker-overlay")) return;
            if (editModal && editModal.classList.contains("popup-show")) {
                if (!editModal.contains(e.target) && !e.target.closest("." + editBtnClass)) {
                    closeEdit();
                }
            }
            if (infoModal && infoModal.classList.contains("popup-show")) {
                if (!infoModal.contains(e.target) && !(infoBtn && infoBtn.contains(e.target))) {
                    closeInfo();
                }
            }
        });

        render();
    }

    function wireMyApiModal(cfg) {
        const btn = document.getElementById(cfg.btnId);
        const modal = document.getElementById(cfg.modalId);
        const closeBtn = document.getElementById(cfg.closeBtnId);
        const tokenDisplay = document.getElementById(cfg.tokenDisplayId);
        const regenBtn = document.getElementById(cfg.regenBtnId);

        function openModal() {
            if (!modal) return;
            modal.classList.remove("popup-hide");
            modal.classList.add("popup-show");
        }

        function closeModal() {
            if (!modal) return;
            modal.classList.remove("popup-show");
            modal.classList.add("popup-hide");
        }

        if (btn) {
            btn.addEventListener("click", function () {
                fetch(cfg.getUrl, {
                    method: "GET",
                    headers: { "X-CSRFToken": getCsrfToken() },
                    credentials: "same-origin",
                })
                    .then(function (res) {
                        return res.json();
                    })
                    .then(function (data) {
                        if (data.status === "ok") {
                            if (tokenDisplay) tokenDisplay.value = data.token || "";
                            openModal();
                        } else {
                            alert("Error al obtener token: " + (data.message || "desconocido"));
                        }
                    })
                    .catch(function (err) {
                        alert("Error de red: " + (err && err.message ? err.message : "desconocido"));
                    });
            });
        }

        if (closeBtn) closeBtn.addEventListener("click", closeModal);

        if (regenBtn) {
            regenBtn.addEventListener("click", function () {
                if (!confirm(cfg.regenConfirm)) return;
                fetch(cfg.regenUrl, {
                    method: "POST",
                    headers: { "X-CSRFToken": getCsrfToken() },
                    credentials: "same-origin",
                })
                    .then(function (res) {
                        return res.json();
                    })
                    .then(function (data) {
                        if (data.status === "ok") {
                            if (tokenDisplay) tokenDisplay.value = data.token || "";
                            alert("Nuevo token generado.");
                        } else {
                            alert("Error: " + (data.message || "desconocido"));
                        }
                    })
                    .catch(function (err) {
                        alert("Error de red: " + (err && err.message ? err.message : "desconocido"));
                    });
            });
        }

        document.addEventListener("mousedown", function (e) {
            if (e.target.closest(".pd-owner-picker-overlay")) return;
            if (modal && modal.classList.contains("popup-show")) {
                if (!modal.contains(e.target) && !(btn && btn.contains(e.target))) {
                    closeModal();
                }
            }
        });
    }

    document.querySelectorAll(".copy-licencias-api-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
            const targetId = btn.dataset.target;
            const input = document.getElementById(targetId);
            if (!input) return;
            input.select();
            try {
                document.execCommand("copy");
            } catch (_e) {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(input.value || "");
                }
            }
            const originalIcon = btn.innerHTML;
            btn.innerHTML = '<i class="fas fa-check"></i>';
            setTimeout(function () {
                btn.innerHTML = originalIcon;
            }, 2000);
        });
    });

    wireMyApiModal({
        btnId: "showCodesMyApiBtn",
        modalId: "codesMyApiModal",
        closeBtnId: "closeCodesMyApiModalBtn",
        tokenDisplayId: "codesMyApiTokenDisplay",
        regenBtnId: "regenCodesMasterTokenBtn",
        getUrl: "/admin/global_codes_api",
        regenUrl: "/admin/global_codes_api/regen_token",
        regenConfirm:
            "¿Seguro que quieres regenerar el token de este proyecto? Los demás proyectos dejarán de poder consultar esta API hasta que actualices el token.",
    });

    // ======= FIN UI secciones API licencias =======

});
