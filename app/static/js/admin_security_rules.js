document.addEventListener('DOMContentLoaded', function () {
    const csrfToken = document.querySelector('meta[name="csrf_token"]')?.getAttribute('content');
    const rulesListContainer = document.getElementById('security-rules-list');
    const searchForm = document.getElementById('securityRuleSearchForm');
    const searchInput = document.getElementById('securityRuleSearchInput');
    const clearBtn = document.getElementById('clearSecurityRuleSearchBtn');
    
    const rulesById = new Map();
    const createRuleForm = document.getElementById('createSecurityRuleForm');
    const createRuleError = document.getElementById('createSecurityRuleError');

    function showCreateRuleError(message) {
        if (!createRuleError) return;
        if (!message) {
            createRuleError.textContent = '';
            createRuleError.hidden = true;
            return;
        }
        createRuleError.textContent = message;
        createRuleError.hidden = false;
    }

    if (createRuleForm) {
        createRuleForm.addEventListener('submit', function (event) {
            event.preventDefault();
            showCreateRuleError('');
            const submitBtn = createRuleForm.querySelector('button[type="submit"]');
            if (submitBtn) submitBtn.disabled = true;
            fetch('/admin/create_security_rule_ajax', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-CSRFToken': csrfToken
                },
                body: JSON.stringify({
                    sender: document.getElementById('newRuleSender').value,
                    description: document.getElementById('newRuleDescription').value,
                    trigger_pattern: document.getElementById('newRuleTriggerPattern').value,
                    observer_pattern: document.getElementById('newRuleObserverPattern').value
                })
            })
            .then(function (res) {
                return res.json().then(function (data) { return { ok: res.ok, data: data }; });
            })
            .then(function (result) {
                if (!result.ok || !result.data || result.data.status !== 'ok') {
                    showCreateRuleError((result.data && result.data.message) || 'No se pudo crear la regla.');
                    return;
                }
                renderSecurityRules(result.data.rules || []);
                document.getElementById('newRuleSender').value = '';
                document.getElementById('newRuleDescription').value = '';
                document.getElementById('newRuleTriggerPattern').value = '';
                document.getElementById('newRuleObserverPattern').value = '';
            })
            .catch(function () {
                showCreateRuleError('No se pudo crear la regla.');
            })
            .finally(function () {
                if (submitBtn) submitBtn.disabled = false;
            });
        });
    }

    function renderSecurityRules(rules) {
        if (!rulesListContainer) return;
        rulesById.clear();
        (rules || []).forEach(function (rule) { rulesById.set(String(rule.id), rule); });
        if (!rules || rules.length === 0) {
            rulesListContainer.innerHTML = '<p>No hay reglas de seguridad creadas.</p>';
            return;
        }

        let html = '';
        rules.forEach(rule => {
            html += `
            <div class="regex-item mb-1">
                <div><strong>Remitente:</strong> ${escapeHTML(rule.sender) || '(Cualquiera)'}</div>
                <div><strong>Descripción:</strong> ${escapeHTML(rule.description) || '(Sin descripción)'}</div>
                <div><strong>Patrón Activador:</strong> <code>${escapeHTML(rule.trigger_pattern)}</code></div>
                <div><strong>Patrón Observador:</strong> <code>${escapeHTML(rule.observer_pattern)}</code></div>
                <div class="security-rule-actions d-flex flex-wrap justify-content-center align-items-center gap-05 mt-05">
                    ${stateSwitchHtml(!!rule.enabled, 'toggle-security-rule', `data-id="${rule.id}" data-enabled="${rule.enabled ? 'true' : 'false'}"`)}
                    <button type="button" class="btn-panel btn-orange btn-sm edit-security-rule row-icon-btn" data-id="${rule.id}" title="Editar" aria-label="Editar"><i class="fas fa-pen" aria-hidden="true"></i></button>
                    <button class="btn-panel btn-red btn-sm delete-security-rule" data-id="${rule.id}" title="Eliminar">
                      <i class="fas fa-trash"></i>
                    </button>
                </div>
            </div>
            `;
        });
        rulesListContainer.innerHTML = html;
    }

    function fetchRules(query = "") {
        if (!rulesListContainer) return;
        rulesListContainer.innerHTML = '<p>Cargando reglas...</p>';

        fetch(`/admin/security_rules?search_query=${encodeURIComponent(query)}`, {
            method: 'GET',
            headers: {
                'X-Requested-With': 'XMLHttpRequest',
                'X-CSRFToken': csrfToken 
            }
        })
        .then(response => response.json())
        .then(data => {
            if (data.status === 'ok') {
                renderSecurityRules(data.rules);
            } else {
                rulesListContainer.innerHTML = `<p class="log-error-text">Error: ${data.message || 'No se pudieron cargar las reglas.'}</p>`;
            }
        })
        .catch(error => {
            rulesListContainer.innerHTML = `<p class="log-error-text">Error de red al cargar las reglas.</p>`;
        });
    }

    fetchRules(); // Carga inicial

    if (searchForm) {
        searchForm.addEventListener('submit', function(event) {
            event.preventDefault();
            const query = searchInput ? searchInput.value.trim() : "";
            fetchRules(query);
        });
    }

    if (searchInput) {
        searchInput.addEventListener('input', function() {
            const query = searchInput.value.trim();
            fetchRules(query);
        });
    }

    if (rulesListContainer && !rulesListContainer.hasAttribute('data-listener-attached')) {
        // Marcar como que ya tiene listener para evitar duplicados
        rulesListContainer.setAttribute('data-listener-attached', 'true');
        
        let isProcessing = false;
        
        rulesListContainer.addEventListener('click', function(event) {
            const target = event.target;
            
            if (isProcessing) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }

            const editRuleBtn = target.closest('.edit-security-rule');
            if (editRuleBtn) {
                event.preventDefault();
                openSecurityRuleModal(rulesById.get(String(editRuleBtn.dataset.id)));
                return;
            }

            if (target.classList.contains('delete-security-rule') || target.closest('.delete-security-rule')) {
                event.preventDefault();
                event.stopPropagation();
                
                const button = target.classList.contains('delete-security-rule') ? target : target.closest('.delete-security-rule');
                
                if (!confirm('¿Deseas eliminar esta regla de seguridad?')) {
                    return;
                }
                
                isProcessing = true;
                button.disabled = true;
                
                const originalText = button.innerHTML;
                button.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                
                const ruleId = button.dataset.id;
                fetch('/admin/delete_security_rule_ajax', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json', 'X-CSRFToken': csrfToken},
                    body: JSON.stringify({ rule_id: ruleId })
                })
                .then(res => {
                    if (!res.ok) {
                        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
                    }
                    return res.json();
                })
                .then(data => {
                    if (data.status === 'ok') {
                        // Actualizar inmediatamente sin requestAnimationFrame
                        renderSecurityRules(data.rules);
                    } else {
                        alert('Error al eliminar: ' + (data.message || 'Error desconocido'));
                    }
                })
                .catch(err => {
                    alert('Error al eliminar: ' + err.message);
                })
                .finally(() => {
                    // Resetear estado más rápido
                    setTimeout(() => {
                        button.disabled = false;
                        button.innerHTML = originalText;
                        isProcessing = false;
                    }, 100); // Solo 100ms de delay
                });
            }

            const ruleToggle = event.target.closest('.toggle-security-rule');
            if (ruleToggle) {
                event.preventDefault();
                event.stopPropagation();
                
                isProcessing = true;
                ruleToggle.disabled = true;
                
                const ruleId = ruleToggle.dataset.id;
                fetch('/admin/toggle_security_rule_ajax', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json', 'X-CSRFToken': csrfToken},
                    body: JSON.stringify({ rule_id: ruleId })
                })
                .then(res => {
                    if (!res.ok) {
                        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
                    }
                    return res.json();
                })
                .then(data => {
                    if (data.status === 'ok') {
                        // Actualizar inmediatamente sin requestAnimationFrame
                        renderSecurityRules(data.rules);
                    } else {
                        alert('❌ Error al cambiar estado: ' + (data.message || 'Error desconocido'));
                    }
                })
                .catch(err => {
                    alert('Error al cambiar estado: ' + err.message);
                })
                .finally(() => {
                    setTimeout(() => {
                        ruleToggle.disabled = false;
                        isProcessing = false;
                    }, 100); // Solo 100ms de delay
                });
            }
        });
    }
    
    if (clearBtn && searchInput) {
        clearBtn.addEventListener('click', function() {
            searchInput.value = '';
            fetchRules('');
        });
    }

    function escapeHTML(str) {
        if (typeof str !== 'string') return '';
        return str.replace(/[&<>"']/g, function (match) {
            return {
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;'
            }[match];
        });
    }

    // ===============================================
    // MANEJO DE SERVIDORES IMAP
    // ===============================================
    
    // Botones Editar
    const editButtons = document.querySelectorAll('.edit-observer-imap');
    editButtons.forEach(button => {
        button.addEventListener('click', function() {
            const url = this.getAttribute('data-url');
            if (url) {
                window.location.href = url;
            }
        });
    });

    // Botones Eliminar
    const deleteButtons = document.querySelectorAll('.delete-observer-imap');
    deleteButtons.forEach(button => {
        button.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            
            // Prevenir múltiples clicks rápidos
            if (this.disabled) return;
            this.disabled = true;
            
            const id = this.getAttribute('data-id');
            if (id && confirm('¿Estás seguro de que quieres eliminar este servidor IMAP?')) {
                fetch('/admin/observer_delete_imap_ajax', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-CSRFToken': document.querySelector('meta[name="csrf_token"]').getAttribute('content')
                    },
                    body: JSON.stringify({ server_id: parseInt(id) })
                })
                .then(response => {
                    if (!response.ok) {
                        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                    }
                    return response.json();
                })
                .then(data => {
                    if (data.status === "ok") {
                        // Mostrar mensaje de éxito antes de recargar
                        alert('✅ ' + (data.message || 'Servidor eliminado correctamente'));
                        location.reload();
                    } else {
                        alert('❌ Error al eliminar: ' + (data.message || 'Error desconocido'));
                    }
                })
                .catch(error => {
                    console.error('Error:', error);
                    if (error.message.includes("Unexpected token")) {
                        alert('Error: El servidor devolvió una respuesta inesperada. Recarga la página e intenta nuevamente.');
                    } else {
                        alert('Error al eliminar: ' + error.message);
                    }
                })
                .finally(() => {
                    this.disabled = false;
                });
            } else {
                this.disabled = false;
            }
        });
    });

    function showRuleEditError(message) {
        const node = document.getElementById('editSecurityRuleError');
        if (!node) return;
        if (!message) {
            node.textContent = '';
            node.hidden = true;
            return;
        }
        node.textContent = message;
        node.hidden = false;
    }

    function closeSecurityRuleModal() {
        const modal = document.getElementById('editSecurityRuleModal');
        if (modal) modal.classList.add('d-none');
    }

    function openSecurityRuleModal(rule) {
        const modal = document.getElementById('editSecurityRuleModal');
        if (!modal || !rule) return;
        document.getElementById('editSecurityRuleId').value = rule.id;
        document.getElementById('editSecurityRuleSender').value = rule.sender || '';
        document.getElementById('editSecurityRuleDescription').value = rule.description || '';
        document.getElementById('editSecurityRuleTrigger').value = rule.trigger_pattern || '';
        document.getElementById('editSecurityRuleObserver').value = rule.observer_pattern || '';
        document.getElementById('editSecurityRuleEnabled').checked = !!rule.enabled;
        showRuleEditError('');
        modal.classList.remove('d-none');
    }

    const editSecurityRuleForm = document.getElementById('editSecurityRuleForm');
    if (editSecurityRuleForm) {
        editSecurityRuleForm.addEventListener('submit', function (event) {
            event.preventDefault();
            showRuleEditError('');
            fetch('/admin/update_security_rule_ajax', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken },
                body: JSON.stringify({
                    id: parseInt(document.getElementById('editSecurityRuleId').value, 10),
                    sender: document.getElementById('editSecurityRuleSender').value,
                    description: document.getElementById('editSecurityRuleDescription').value,
                    trigger_pattern: document.getElementById('editSecurityRuleTrigger').value,
                    observer_pattern: document.getElementById('editSecurityRuleObserver').value,
                    enabled: document.getElementById('editSecurityRuleEnabled').checked
                })
            })
            .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
            .then(function (result) {
                if (!result.ok || result.data.status !== 'ok') {
                    throw new Error((result.data && result.data.message) || 'No se pudo guardar');
                }
                renderSecurityRules(result.data.rules || []);
                closeSecurityRuleModal();
            })
            .catch(function (err) {
                showRuleEditError(err.message || 'No se pudo guardar');
            });
        });
    }
    document.querySelectorAll('[data-close-modal="editSecurityRuleModal"]').forEach(function (button) {
        button.addEventListener('click', closeSecurityRuleModal);
    });
    const editSecurityRuleModal = document.getElementById('editSecurityRuleModal');
    if (editSecurityRuleModal) {
        editSecurityRuleModal.addEventListener('click', function (event) {
            if (event.target === editSecurityRuleModal) closeSecurityRuleModal();
        });
    }
}); 