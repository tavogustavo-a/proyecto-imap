// Modal de consulta 2FA (lista SMS y sub-usuarios), mismo código + copiar + timer que en buscar.
(function () {
    'use strict';

    var timerId = null;
    var activeEmail = '';
    var activeImapServerId = null;
    var bound = false;

    function firstEmail(raw) {
        var parts = String(raw || '').split(/[\s,;]+/);
        var i;
        for (i = 0; i < parts.length; i++) {
            var item = parts[i].trim().toLowerCase();
            if (item.indexOf('@') !== -1) {
                return item;
            }
        }
        return '';
    }

    function copyText(text) {
        if (navigator.clipboard && window.isSecureContext) {
            return navigator.clipboard.writeText(text);
        }
        return new Promise(function (resolve, reject) {
            var area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.className = 'hidden-textarea';
            document.body.appendChild(area);
            area.focus();
            area.select();
            var ok = false;
            try {
                ok = document.execCommand('copy');
            } catch (err) {
                ok = false;
            }
            document.body.removeChild(area);
            if (ok) {
                resolve();
            } else {
                reject(new Error('No se pudo copiar'));
            }
        });
    }

    function els() {
        return {
            modal: document.getElementById('twofa-lookup-modal'),
            email: document.getElementById('twofa-lookup-email'),
            body: document.getElementById('twofa-lookup-body'),
            close: document.getElementById('close-twofa-lookup-modal')
        };
    }

    function stopTimer() {
        if (timerId) {
            clearInterval(timerId);
            timerId = null;
        }
    }

    function closeModal() {
        stopTimer();
        activeEmail = '';
        activeImapServerId = null;
        var node = els().modal;
        if (node) {
            node.classList.add('d-none');
        }
    }

    function setBodyMessage(text, isError) {
        var body = els().body;
        if (!body) {
            return;
        }
        body.innerHTML = '';
        var p = document.createElement('p');
        p.className = isError ? 'text-center text-danger mb-0' : 'text-center text-secondary mb-0';
        p.textContent = text;
        body.appendChild(p);
    }

    function codeUrl(email) {
        if (activeImapServerId) {
            return '/api/imap2/' + encodeURIComponent(activeImapServerId) + '/2fa/code/' + encodeURIComponent(email);
        }
        return '/api/2fa/code/' + encodeURIComponent(email);
    }

    function fetchCode(email) {
        return fetch(codeUrl(email), {
            credentials: 'same-origin',
            headers: { Accept: 'application/json' }
        }).then(function (res) {
            if (res.status === 204) {
                return { ok: false, error: 'No hay código 2FA para este correo.' };
            }
            return res.json().then(function (data) {
                if (!res.ok) {
                    return { ok: false, error: (data && data.error) || 'No se pudo obtener el código 2FA.' };
                }
                return {
                    ok: true,
                    code: data.code,
                    time_remaining: data.time_remaining,
                    email: data.email
                };
            }).catch(function () {
                return { ok: false, error: 'No se pudo obtener el código 2FA.' };
            });
        }).catch(function () {
            return { ok: false, error: 'Error de red al consultar el código 2FA.' };
        });
    }

    function flashCopyBtn(btn, ok) {
        if (!btn) {
            return;
        }
        var original = btn.textContent;
        btn.textContent = ok ? 'COPIADO' : 'ERROR';
        btn.classList.toggle('copied-state', ok);
        btn.classList.toggle('error-state', !ok);
        setTimeout(function () {
            btn.textContent = original || 'Copiar';
            btn.classList.remove('copied-state', 'error-state');
        }, 1800);
    }

    function startTimer(seconds, email) {
        stopTimer();
        var timerEl = document.getElementById('twofa-lookup-timer');
        var remaining = parseInt(seconds, 10);
        if (isNaN(remaining) || remaining < 0) {
            remaining = 30;
        }
        timerId = setInterval(function () {
            remaining -= 1;
            if (remaining <= 0) {
                remaining = 30;
                if (activeEmail === email) {
                    stopTimer();
                    loadIntoModal(email);
                }
            }
            if (!timerEl) {
                timerEl = document.getElementById('twofa-lookup-timer');
            }
            if (timerEl) {
                timerEl.textContent = remaining + 's';
                if (remaining <= 5) {
                    timerEl.classList.add('twofa-timer-warning');
                    timerEl.classList.remove('twofa-timer');
                } else {
                    timerEl.classList.add('twofa-timer', 'twofa-timer-centered');
                    timerEl.classList.remove('twofa-timer-warning');
                }
            }
        }, 1000);
    }

    function renderCode(payload) {
        var body = els().body;
        if (!body) {
            return;
        }
        body.innerHTML = '';

        var wrap = document.createElement('div');
        wrap.className = 'twofa-code-display twofa-code-display-block';

        var inner = document.createElement('div');
        inner.className = 'twofa-code-wrapper twofa-code-wrapper-flex';

        var top = document.createElement('div');
        top.className = 'twofa-code-top-row twofa-code-top-row-flex';

        var codeValue = document.createElement('div');
        codeValue.className = 'twofa-code-value twofa-code-value-no-margin';
        codeValue.id = 'twofa-lookup-code-value';
        codeValue.textContent = payload.code || '';

        var copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.id = 'twofa-lookup-copy-btn';
        copyBtn.className = 'btn btn-search btn-rounded twofa-copy-btn';
        copyBtn.textContent = 'Copiar';
        copyBtn.addEventListener('click', function () {
            var current = document.getElementById('twofa-lookup-code-value');
            var value = current ? current.textContent : payload.code;
            copyText(value || '').then(function () {
                flashCopyBtn(copyBtn, true);
            }).catch(function () {
                flashCopyBtn(copyBtn, false);
            });
        });

        top.appendChild(codeValue);
        top.appendChild(copyBtn);

        var timer = document.createElement('div');
        timer.id = 'twofa-lookup-timer';
        timer.className = 'twofa-timer twofa-timer-centered';
        timer.textContent = (payload.time_remaining != null ? payload.time_remaining : 30) + 's';

        inner.appendChild(top);
        inner.appendChild(timer);
        wrap.appendChild(inner);
        body.appendChild(wrap);

        startTimer(payload.time_remaining, activeEmail);
    }

    function loadIntoModal(email) {
        return fetchCode(email).then(function (payload) {
            if (activeEmail !== email) {
                return payload;
            }
            if (!payload.ok) {
                stopTimer();
                setBodyMessage(payload.error, true);
                return payload;
            }
            renderCode(payload);
            return payload;
        });
    }

    function openModal(emailsDisplay, imapServerId) {
        var email = firstEmail(emailsDisplay);
        var nodes = els();
        if (!nodes.modal || !nodes.body) {
            return;
        }
        if (imapServerId && typeof imapServerId === 'object') {
            imapServerId = imapServerId.imapServerId;
        }
        activeImapServerId = imapServerId || null;
        activeEmail = email;
        if (nodes.email) {
            nodes.email.textContent = emailsDisplay || email || '';
        }
        stopTimer();
        nodes.modal.classList.remove('d-none');
        if (!email) {
            setBodyMessage('No hay un correo válido en esta fila.', true);
            return;
        }
        setBodyMessage('Cargando código 2FA...', false);
        loadIntoModal(email);
    }

    function bindOnce() {
        if (bound) {
            return;
        }
        bound = true;
        var nodes = els();
        if (nodes.close) {
            nodes.close.addEventListener('click', closeModal);
        }
        if (nodes.modal) {
            nodes.modal.addEventListener('click', function (e) {
                if (e.target === nodes.modal) {
                    closeModal();
                }
            });
        }
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                var modal = els().modal;
                if (modal && !modal.classList.contains('d-none')) {
                    closeModal();
                }
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindOnce);
    } else {
        bindOnce();
    }

    window.TwoFALookup = {
        open: openModal,
        close: closeModal
    };
})();
