document.addEventListener('DOMContentLoaded', function () {
    const csrfToken = document.querySelector('meta[name="csrf_token"]')?.getAttribute('content');
    const logListContainer = document.getElementById('log-list');
    const searchInput = document.getElementById('logSearchInput');
    const paginationContainer = document.getElementById('pagination-controls');
    const showLogCount = document.getElementById('showLogCount');

    let currentQuery = searchInput ? searchInput.value : "";
    let currentPage = 1;

    function renderLogs(logs) {
        if (!logListContainer) return;
        if (!logs || logs.length === 0) {
            logListContainer.innerHTML = '<p class="text-center">No hay entradas en el log que coincidan.</p>';
            return;
        }

        let html = '';
        logs.forEach(log => {
            const searchedEmailText = log.searched_email || '(No guardado)';
            
            html += `
            <div class="regex-item mb-1">
                <div>
                    <strong>Fecha y Hora:</strong> ${log.timestamp}
                </div>
                <div>
                    <strong>Usuario:</strong>
                    ${escapeHTML(log.username)}
                    ${log.parent_username ? ` (Sub-usuario de: ${escapeHTML(log.parent_username)})` : ''}
                </div>
                <div>
                    <strong>Correo:</strong>
                    <span class="log-email-truncate" title="${searchedEmailText}">${escapeHTML(searchedEmailText)}</span>
                </div>
            </div>
            `;
        });
        
        logListContainer.innerHTML = html;
    }

    function clearPagination() {
        if (!paginationContainer) return;
        paginationContainer.textContent = '';
    }

    function renderPagination(pagination) {
        clearPagination();
        if (!paginationContainer || !pagination) return;
        const perPage = showLogCount ? showLogCount.value : 'all';
        if (perPage === 'all') return;

        const prevButton = document.createElement('button');
        prevButton.type = 'button';
        prevButton.className = 'btn-panel btn-blue';
        prevButton.textContent = '< Anterior';
        prevButton.disabled = !pagination.has_prev;
        prevButton.addEventListener('click', function () {
            if (pagination.has_prev) fetchLogs(currentQuery, pagination.prev_num);
        });
        paginationContainer.appendChild(prevButton);

        const pageInfo = document.createElement('span');
        pageInfo.className = 'mx-2';
        pageInfo.textContent = 'Página ' + pagination.page + ' de ' + (pagination.pages || pagination.total_pages || 1);
        paginationContainer.appendChild(pageInfo);

        const nextButton = document.createElement('button');
        nextButton.type = 'button';
        nextButton.className = 'btn-panel btn-blue';
        nextButton.textContent = 'Siguiente >';
        nextButton.disabled = !pagination.has_next;
        nextButton.addEventListener('click', function () {
            if (pagination.has_next) fetchLogs(currentQuery, pagination.next_num);
        });
        paginationContainer.appendChild(nextButton);
    }

    function fetchLogs(query = "", page = 1) {
        if (!logListContainer) return;
        logListContainer.innerHTML = '<p class="text-center">Cargando logs...</p>';
        clearPagination();

        currentQuery = query;
        currentPage = page;
        const perPage = showLogCount ? showLogCount.value : 'all';

        let url = `/admin/view_trigger_logs?search_query=${encodeURIComponent(query)}&per_page=${encodeURIComponent(perPage)}`;
        if (perPage !== 'all') {
            url += `&page=${page}`;
        }

        fetch(url, {
            method: 'GET',
            headers: {
                'X-Requested-With': 'XMLHttpRequest',
                'X-CSRFToken': csrfToken
            }
        })
        .then(response => response.json())
        .then(data => {
            if (data.status === 'ok') {
                renderLogs(data.logs);
                renderPagination(data.pagination);
            } else {
                logListContainer.innerHTML = `<p class="log-error-text">Error: ${data.message || 'No se pudieron cargar los logs.'}</p>`;
            }
        })
        .catch(error => {
            logListContainer.innerHTML = `<p class="log-error-text">Error de red al cargar los logs.</p>`;
        });
    }

    fetchLogs(currentQuery, currentPage);

    // Búsqueda automática al escribir (con debounce)
    let searchTimeout;
    if (searchInput) {
        searchInput.addEventListener('input', function() {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                const query = searchInput.value.trim();
                fetchLogs(query, 1);
            }, 500); // Esperar 500ms después de que el usuario deje de escribir
        });
    }

    if (showLogCount) {
        showLogCount.addEventListener('change', function () {
            fetchLogs(searchInput ? searchInput.value.trim() : '', 1);
        });
    }

    const capaModal = document.getElementById('capaSeguridadModal');
    const capaBtn = document.getElementById('btnCapaSeguridad');
    const capaNotice = document.getElementById('capaSeguridadNotice');
    let capaNoticeTimer = null;
    function showCapaNotice(message, ok) {
        if (!capaNotice) return;
        capaNotice.textContent = message;
        capaNotice.classList.toggle('is-error', !ok);
        capaNotice.hidden = false;
        if (capaNoticeTimer) clearTimeout(capaNoticeTimer);
        capaNoticeTimer = setTimeout(function () {
            capaNotice.hidden = true;
        }, 2800);
    }
    function closeCapaModal() {
        if (capaNotice) capaNotice.hidden = true;
        if (capaModal) capaModal.classList.add('d-none');
    }
    if (capaBtn) capaBtn.addEventListener('click', function () {
        if (capaModal) capaModal.classList.remove('d-none');
    });
    if (capaModal) {
        capaModal.addEventListener('click', function (event) {
            if (event.target === capaModal) closeCapaModal();
        });
        capaModal.querySelectorAll('[data-close-modal="capaSeguridadModal"]').forEach(function (button) {
            button.addEventListener('click', closeCapaModal);
        });
    }

    const observerSwitch = document.getElementById('observerEnabledSwitch');
    const observerEnabledHidden = document.getElementById('observerEnabledHidden');
    if (observerSwitch && observerEnabledHidden) {
        observerSwitch.addEventListener('click', function () {
            const currentlyOn = this.getAttribute('data-enabled') === 'true';
            const on = !currentlyOn;
            this.setAttribute('data-enabled', on ? 'true' : 'false');
            if (window.paintStateSwitch) window.paintStateSwitch(this, on);
            observerEnabledHidden.value = on ? '1' : '0';
        });
    }

    const securitySettingsForm = document.getElementById('securitySettingsForm');
    if (securitySettingsForm) {
        securitySettingsForm.addEventListener('submit', function (event) {
            event.preventDefault();
            const submitBtn = securitySettingsForm.querySelector('button[type="submit"]');
            if (submitBtn) submitBtn.disabled = true;
            fetch(securitySettingsForm.action, {
                method: 'POST',
                headers: {
                    'X-Requested-With': 'XMLHttpRequest',
                    'X-CSRFToken': csrfToken || ''
                },
                body: new FormData(securitySettingsForm),
                credentials: 'same-origin'
            })
                .then(function (response) {
                    return response.json().then(function (data) {
                        return { ok: response.ok, data: data };
                    });
                })
                .then(function (result) {
                    const data = result.data || {};
                    if (result.ok && data.success) {
                        showCapaNotice(data.message || 'Tiempos de seguridad guardados.', true);
                    } else {
                        showCapaNotice(data.message || 'Error al guardar los tiempos.', false);
                    }
                })
                .catch(function () {
                    showCapaNotice('Error de red al guardar los tiempos.', false);
                })
                .finally(function () {
                    if (submitBtn) submitBtn.disabled = false;
                });
        });
    }

    function escapeHTML(str) {
        if (typeof str !== 'string') return '';
        return str.replace(/[&<>"\']/g, function (match) {
            return {
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;'
            }[match];
        });
    }
});