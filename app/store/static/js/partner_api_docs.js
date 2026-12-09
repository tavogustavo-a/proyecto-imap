/* Panel admin de /api/partner/v1/docs/ — archivo externo por CSP (sin script inline). */
(function () {
  'use strict';

  var cache = [];

  function getCsrf() {
    var meta = document.querySelector('meta[name="csrf_token"]');
    return (meta && meta.getAttribute('content')) || '';
  }

  function mergeUsers(list) {
    var byId = {};
    cache.forEach(function (u) {
      byId[String(u.id)] = u;
    });
    (list || []).forEach(function (u) {
      if (!u || u.id == null) {
        return;
      }
      byId[String(u.id)] = {
        id: u.id,
        username: u.username || '',
        full_name: u.full_name || u.fullName || ''
      };
    });
    cache = Object.keys(byId).map(function (k) {
      return byId[k];
    });
    cache.sort(function (a, b) {
      return String(a.username).localeCompare(String(b.username), 'es', { sensitivity: 'base' });
    });
    return cache;
  }

  function searchLocal(q) {
    q = String(q || '').trim().toLowerCase();
    if (!q) {
      return cache.slice(0, 100);
    }
    return cache.filter(function (u) {
      var name = String(u.full_name || '').toLowerCase();
      var user = String(u.username || '').toLowerCase();
      return user.indexOf(q) !== -1 || name.indexOf(q) !== -1;
    }).slice(0, 100);
  }

  function fetchUsers(q) {
    if (!document.getElementById('adminPanel')) {
      return Promise.resolve(searchLocal(q));
    }
    var url = '/api/partner/v1/admin/settings/';
    return fetch(url, {
      credentials: 'same-origin',
      headers: { 'X-CSRFToken': getCsrf(), Accept: 'application/json' }
    })
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        var list = data && data.data && Array.isArray(data.data.users) ? data.data.users : [];
        if (list.length) {
          mergeUsers(list);
        }
        return searchLocal(q);
      })
      .catch(function () {
        return searchLocal(q);
      });
  }

  var PLACEHOLDER = 'Buscar usuario dueño…';
  var overlay = null;
  var overlayInput = null;
  var overlayResults = null;
  var overlayClose = null;
  var activeWrap = null;
  var timer = null;

  function triggerBtn(wrap) {
    return wrap && wrap.querySelector('.pd-owner-picker-btn');
  }

  function triggerLabel(wrap) {
    return wrap && wrap.querySelector('.pd-owner-picker-btn-label');
  }

  function placeholderOf(wrap) {
    var btn = triggerBtn(wrap);
    return (btn && btn.getAttribute('data-placeholder')) || PLACEHOLDER;
  }

  function setTriggerText(wrap, username) {
    var label = triggerLabel(wrap);
    var text = String(username || '').trim();
    if (!label) {
      return;
    }
    label.textContent = text || placeholderOf(wrap);
    wrap.classList.toggle('has-value', !!text);
  }

  function getTriggerText(wrap) {
    if (!wrap || !wrap.classList.contains('has-value')) {
      return '';
    }
    var label = triggerLabel(wrap);
    return (label && label.textContent.trim()) || '';
  }

  function ensureOverlay() {
    if (overlay) {
      return overlay;
    }
    overlay = document.createElement('div');
    overlay.className = 'pd-owner-picker-overlay';
    overlay.hidden = true;
    overlay.innerHTML =
      '<div class="pd-owner-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="pdOwnerPickerTitle">' +
        '<div class="pd-owner-picker-dialog-head">' +
          '<h4 id="pdOwnerPickerTitle">Usuario dueño</h4>' +
          '<button type="button" class="pd-owner-picker-dialog-close" aria-label="Cerrar">×</button>' +
        '</div>' +
        '<input type="search" id="pdOwnerPickerSearch" name="pdOwnerPickerSearch" class="pd-owner-picker-input" placeholder="Buscar usuario…" autocomplete="off" aria-label="Buscar usuario">' +
        '<div class="pd-owner-picker-results" role="listbox"></div>' +
      '</div>';
    document.body.appendChild(overlay);
    overlayInput = overlay.querySelector('.pd-owner-picker-input');
    overlayResults = overlay.querySelector('.pd-owner-picker-results');
    overlayClose = overlay.querySelector('.pd-owner-picker-dialog-close');

    overlay.addEventListener('mousedown', function (e) {
      if (e.target === overlay) {
        closeOverlay();
      }
    });
    if (overlayClose) {
      overlayClose.addEventListener('click', closeOverlay);
    }
    overlayInput.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        run(overlayInput.value);
      }, 180);
    });
    overlayInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeOverlay();
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        var first = overlayResults && overlayResults.querySelector('.pd-owner-picker-row');
        if (first) {
          first.click();
        }
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && overlay && !overlay.hidden) {
        closeOverlay();
      }
    });
    return overlay;
  }

  function closeOverlay() {
    if (!overlay) {
      return;
    }
    overlay.hidden = true;
    document.body.classList.remove('pd-owner-picker-open');
    overlayResults.innerHTML = '';
    if (overlayInput) {
      overlayInput.value = '';
    }
    activeWrap = null;
  }

  function hideResultsEmpty() {
    overlayResults.innerHTML = '';
    var empty = document.createElement('p');
    empty.className = 'pd-owner-picker-empty';
    empty.textContent = cache.length ? 'Sin resultados.' : 'Escribe para buscar un usuario.';
    overlayResults.appendChild(empty);
  }

  function render(list) {
    if (!overlayResults) {
      return;
    }
    overlayResults.innerHTML = '';
    if (!list.length) {
      hideResultsEmpty();
      return;
    }
    list.forEach(function (u) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pd-owner-picker-row';
      btn.setAttribute('role', 'option');
      btn.textContent = u.username || '';
      btn.addEventListener('click', function () {
        if (!activeWrap) {
          return;
        }
        var hidden = activeWrap.querySelector('input[type="hidden"]');
        if (hidden) {
          hidden.value = String(u.id);
          hidden.dispatchEvent(new Event('change', { bubbles: true }));
          document.dispatchEvent(new CustomEvent('partner-owner-picked', {
            bubbles: true,
            detail: { id: u.id, username: u.username || '', hidden: hidden }
          }));
        }
        setTriggerText(activeWrap, u.username || '');
        closeOverlay();
      });
      overlayResults.appendChild(btn);
    });
  }

  function run(q) {
    var local = searchLocal(q);
    if (local.length) {
      render(local);
    } else {
      hideResultsEmpty();
    }
    fetchUsers(q).then(function () {
      render(searchLocal(q));
    });
  }

  function openOverlay(wrap) {
    ensureOverlay();
    activeWrap = wrap;
    overlay.hidden = false;
    document.body.classList.add('pd-owner-picker-open');
    overlayInput.value = '';
    run('');
    setTimeout(function () {
      overlayInput.focus();
    }, 30);
  }

  function bindPicker(wrap) {
    if (!wrap || wrap.getAttribute('data-bound') === '1') {
      return;
    }
    var hidden = wrap.querySelector('input[type="hidden"]');
    var btn = triggerBtn(wrap);
    if (!hidden || !btn) {
      return;
    }
    wrap.setAttribute('data-bound', '1');
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openOverlay(wrap);
    });
  }

  function bindAll() {
    var nodes = document.querySelectorAll('[data-owner-picker]');
    nodes.forEach(bindPicker);
    if (document.getElementById('adminPanel')) fetchUsers('');
  }

  window.PartnerOwnerPicker = {
    mergeUsers: mergeUsers,
    bindAll: bindAll,
    setValue: function (hiddenEl, id, username) {
      if (!hiddenEl) {
        return;
      }
      hiddenEl.value = id ? String(id) : '';
      var wrap = hiddenEl.closest('[data-owner-picker]');
      if (wrap) {
        setTriggerText(wrap, username || '');
      }
    },
    clear: function (hiddenEl) {
      this.setValue(hiddenEl, '', '');
    },
    getUsername: function (hiddenEl) {
      if (!hiddenEl) {
        return '';
      }
      return getTriggerText(hiddenEl.closest('[data-owner-picker]'));
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindAll);
  } else {
    bindAll();
  }
})();

(function () {
  'use strict';

  function initPartnerApiDocsAdmin() {
    var csrfMeta = document.querySelector('meta[name="csrf_token"]');
    var csrf = (csrfMeta && csrfMeta.getAttribute('content')) || '';
    var baseEl = document.getElementById('baseUrl');
    var base = baseEl ? baseEl.textContent.trim() : '';
    var chk = document.getElementById('apiEnabledChk');
    var listEl = document.getElementById('ipList');
    var input = document.getElementById('ipInput');
    var userSel = document.getElementById('ipUserSelect');
    var addBtn = document.getElementById('ipAddBtn');
    var msg = document.getElementById('saveMsg');
    var ips = [];
    var users = [];
    var saving = false;
    if (!chk || !listEl || !input || !addBtn || !userSel) {
      return;
    }

    function asEntry(item) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        return {
          ip: String(item.ip || '').trim(),
          user_id: item.user_id || null,
          username: String(item.username || '').trim(),
          owner_enabled: item.owner_enabled !== false,
          allow_codes: item.allow_codes !== false,
          allow_licenses: item.allow_licenses !== false,
          token: String(item.token || '')
        };
      }
      return {
        ip: String(item || '').trim(),
        user_id: null,
        username: '',
        allow_codes: true,
        allow_licenses: true,
        token: ''
      };
    }

    function maskToken(token) {
      var value = String(token || '');
      if (!value) {
        return 'sin token';
      }
      if (value.length <= 12) {
        return value;
      }
      return value.slice(0, 6) + '…' + value.slice(-4);
    }

    function scopeLabel(entry) {
      var parts = [];
      if (entry.allow_codes) parts.push('Códigos');
      if (entry.allow_licenses) parts.push('Licencias');
      return parts.length ? parts.join(' · ') : 'sin permiso';
    }

    function fillUsers(list) {
      users = Array.isArray(list) ? list : [];
      if (window.PartnerOwnerPicker) {
        window.PartnerOwnerPicker.mergeUsers(users);
      }
    }

    function ownerLabel(entry) {
      if (entry.username) {
        return entry.username;
      }
      if (entry.user_id) {
        var found = users.filter(function (u) {
          return String(u.id) === String(entry.user_id);
        })[0];
        if (found) {
          return found.username;
        }
        return 'id ' + entry.user_id;
      }
      return '';
    }

    function renderIps() {
      listEl.innerHTML = '';
      if (!ips.length) {
        var empty = document.createElement('span');
        empty.className = 'mut';
        empty.textContent = 'No hay IPs vinculadas. La API no acepta conexiones hasta que añadas una.';
        listEl.appendChild(empty);
        return;
      }
      ips.forEach(function (raw, i) {
        var entry = asEntry(raw);
        var row = document.createElement('div');
        row.className = 'ip-item' + (entry.owner_enabled === false ? ' is-off' : '');
        var main = document.createElement('div');
        main.className = 'ip-item-main';
        var ownerName = ownerLabel(entry) || 'sin usuario';
        if (entry.owner_enabled === false && ownerLabel(entry)) {
          ownerName += ' (off)';
        }
        main.innerHTML =
          '<strong class="ip-owner"></strong>' +
          '<span class="ip-line"></span>';
        main.querySelector('.ip-owner').textContent = ownerName;
        main.querySelector('.ip-line').textContent = entry.ip + ' · ' + scopeLabel(entry);
        var actions = document.createElement('div');
        actions.className = 'ip-item-actions d-flex gap-05';
        function iconBtn(cls, title, icon) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ip-act ' + cls;
          btn.title = title;
          btn.setAttribute('aria-label', title);
          btn.innerHTML = '<i class="fas ' + icon + '" aria-hidden="true"></i>';
          return btn;
        }
        var testBtn = iconBtn('ip-act-test', 'Probar', 'fa-plug');
        var editBtn = iconBtn('ip-act-edit', 'Editar', 'fa-pen');
        var delBtn = iconBtn('ip-act-del', 'Eliminar', 'fa-trash');
        testBtn.addEventListener('click', function () {
          testIpEntry(entry, testBtn);
        });
        editBtn.addEventListener('click', function () {
          openScopeModal('edit', entry, i);
        });
        delBtn.addEventListener('click', function () {
          openDeleteModal(entry, i);
        });
        actions.appendChild(testBtn);
        actions.appendChild(editBtn);
        actions.appendChild(delBtn);
        row.appendChild(main);
        row.appendChild(actions);
        listEl.appendChild(row);
      });
    }

    function showPartnerApiNotice(text, ok) {
      var notice = document.getElementById('apiConnectNotice');
      if (!notice) {
        if (msg) msg.textContent = text || '';
        return;
      }
      if (typeof ok !== 'boolean') {
        ok = /listos|correcta|conectad|guardad|copiad/i.test(text || '');
      }
      notice.textContent = text || '';
      notice.classList.toggle('is-bad', !!text && !ok);
      notice.hidden = !text;
    }
    window.showPartnerApiNotice = showPartnerApiNotice;

    function setMsg(text, ok) {
      showPartnerApiNotice(text, ok);
    }

    function selectedUser() {
      var id = userSel.value;
      if (!id) {
        return null;
      }
      var found = users.filter(function (u) {
        return String(u.id) === String(id);
      })[0];
      if (found) {
        return found;
      }
      var wrap = userSel.closest('[data-owner-picker]');
      var username = '';
      if (window.PartnerOwnerPicker && typeof window.PartnerOwnerPicker.getUsername === 'function') {
        username = window.PartnerOwnerPicker.getUsername(userSel);
      } else if (wrap && wrap.classList.contains('has-value')) {
        var lab = wrap.querySelector('.pd-owner-picker-btn-label');
        username = (lab && lab.textContent.trim()) || '';
      }
      return { id: parseInt(id, 10), username: username };
    }

    function persist(okText) {
      var missing = ips.filter(function (item) {
        var e = asEntry(item);
        return !e.ip || !e.user_id;
      });
      if (missing.length) {
        setMsg('Todas las IPs deben tener usuario dueño.', false);
        return Promise.resolve(false);
      }
      if (saving) {
        return Promise.resolve(false);
      }
      saving = true;
      addBtn.disabled = true;
      return fetch(base + '/admin/settings/', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf },
        body: JSON.stringify({ enabled: chk.checked, ip_whitelist: ips }),
      })
        .then(function (r) {
          return r.json().then(function (j) {
            return { ok: r.ok, j: j };
          });
        })
        .then(function (res) {
          if (res.ok && res.j.data) {
            fillUsers(res.j.data.users || users);
            ips = (res.j.data.ip_whitelist || []).map(asEntry);
            renderIps();
            setMsg(okText || 'Guardado', true);
            return true;
          }
          setMsg((res.j.error && res.j.error.message) || 'Error al guardar', false);
          return false;
        })
        .catch(function () {
          setMsg('Error de conexión', false);
          return false;
        })
        .then(function (ok) {
          saving = false;
          addBtn.disabled = false;
          return ok;
        });
    }

    var deleteModal = document.getElementById('ipDeleteModal');
    var deleteText = document.getElementById('ipDeleteText');
    var deleteOk = document.getElementById('ipDeleteOk');
    var deleteCancel = document.getElementById('ipDeleteCancel');
    var deletePending = null;

    function closeDeleteModal() {
      deletePending = null;
      if (deleteModal) deleteModal.hidden = true;
    }

    function openDeleteModal(entry, index) {
      if (!deleteModal || !deleteText) return;
      deletePending = { ip: entry.ip, index: index };
      deleteText.textContent = 'Se quita ' + entry.ip + ' y, con ella, el acceso de códigos y licencias de esa IP. Las otras IPs del usuario no se tocan.';
      deleteModal.hidden = false;
      if (deleteOk) deleteOk.focus();
    }

    function confirmDeleteIp() {
      if (!deletePending) return;
      var removedIp = deletePending.ip;
      var index = deletePending.index;
      var prev = ips.slice();
      closeDeleteModal();
      if (index < 0 || index >= ips.length || asEntry(ips[index]).ip !== removedIp) {
        ips = ips.filter(function (item) {
          return asEntry(item).ip !== removedIp;
        });
      } else {
        ips.splice(index, 1);
      }
      persist('IP quitada.').then(function (ok) {
        var still = ips.some(function (item) {
          return asEntry(item).ip === removedIp;
        });
        if (!ok || still) {
          ips = prev;
          renderIps();
          if (still) setMsg('La IP sigue guardada. No se pudo quitar.', false);
        }
      });
    }

    if (deleteOk) deleteOk.addEventListener('click', confirmDeleteIp);
    if (deleteCancel) deleteCancel.addEventListener('click', closeDeleteModal);
    if (deleteModal) {
      deleteModal.addEventListener('click', function (event) {
        if (event.target === deleteModal) closeDeleteModal();
      });
    }

    function load() {
      fetch(base + '/admin/settings/', { credentials: 'same-origin' })
        .then(function (r) {
          return r.json();
        })
        .then(function (j) {
          var d = (j && j.data) || {};
          fillUsers(d.users || []);
          ips = (d.ip_whitelist || []).map(asEntry);
          chk.checked = !!d.enabled;
          var ipEl = document.getElementById('clientIp');
          if (ipEl) {
            ipEl.textContent = d.client_ip || '?';
          }
          renderIps();
          fillMissingTokens();
        })
        .catch(function () {
          setMsg('No se pudo cargar la configuración', false);
        });
    }

    function fillMissingTokens() {
      var ids = [];
      ips.forEach(function (item) {
        if (item.user_id && !item.token && ids.indexOf(String(item.user_id)) === -1) {
          ids.push(String(item.user_id));
        }
      });
      if (!ids.length) return;
      Promise.all(ids.map(function (id) {
        return ensureUserToken(id).then(function (token) {
          ips.forEach(function (item) {
            if (String(item.user_id) === id) item.token = token;
          });
        });
      })).then(function () {
        renderIps();
      }).catch(function () {});
    }

    var scopeModal = document.getElementById('ipScopeModal');
    var scopeSummary = document.getElementById('ipScopeSummary');
    var allowCodesEl = document.getElementById('ipAllowCodes');
    var allowLicensesEl = document.getElementById('ipAllowLicenses');
    var scopeEditFields = document.getElementById('ipScopeEditFields');
    var editOwnerEl = document.getElementById('ipEditOwner');
    var editIpEl = document.getElementById('ipEditIp');
    var editTokenEl = document.getElementById('ipEditToken');
    var scopeDraft = null;

    function closeScopeModal() {
      scopeDraft = null;
      if (!scopeModal) return;
      scopeModal.classList.remove('popup-show');
      scopeModal.classList.add('popup-hide');
      scopeModal.hidden = true;
    }

    function openScopeModal(mode, entry, index) {
      if (!scopeModal || !allowCodesEl || !allowLicensesEl) return;
      scopeDraft = { mode: mode, index: index, entry: entry };
      allowCodesEl.checked = entry.allow_codes !== false;
      allowLicensesEl.checked = mode === 'add' ? entry.allow_licenses !== false : !!entry.allow_licenses;
      if (mode === 'add') {
        allowLicensesEl.checked = true;
        allowCodesEl.checked = true;
        if (editTokenEl) editTokenEl.value = '';
        ensureUserToken(entry.user_id).then(function (token) {
          if (!scopeDraft || scopeDraft.mode !== 'add') return;
          if (editTokenEl) editTokenEl.value = token;
          scopeDraft.entry.token = token;
        }).catch(function (err) {
          setMsg(err.message || 'No se pudo leer el token.', false);
        });
      }
      if (scopeSummary) {
        if (mode === 'edit') {
          scopeSummary.textContent = '';
          scopeSummary.hidden = true;
        } else {
          scopeSummary.hidden = false;
          scopeSummary.textContent = (entry.username || 'usuario') + ' · ' + entry.ip;
        }
      }
      if (scopeEditFields) {
        scopeEditFields.hidden = mode !== 'edit';
      }
      if (mode === 'edit') {
        if (editIpEl) editIpEl.value = entry.ip || '';
        if (editTokenEl) editTokenEl.value = entry.token || '';
        if (window.PartnerOwnerPicker && editOwnerEl) {
          window.PartnerOwnerPicker.setValue(editOwnerEl, entry.user_id || '', entry.username || '');
        }
        ensureUserToken(entry.user_id).then(function (token) {
          if (!scopeDraft || scopeDraft.mode !== 'edit') return;
          if (editTokenEl) editTokenEl.value = token;
          if (ips[index]) ips[index].token = token;
          renderIps();
        }).catch(function () {});
      }
      scopeModal.hidden = false;
      scopeModal.classList.remove('popup-hide');
      scopeModal.classList.add('popup-show');
    }

    function readScopes() {
      return {
        allow_codes: !!(allowCodesEl && allowCodesEl.checked),
        allow_licenses: !!(allowLicensesEl && allowLicensesEl.checked)
      };
    }

    function ensureUserToken(userId) {
      return fetch(base + '/admin/codes-token/?user_id=' + encodeURIComponent(userId), {
        credentials: 'same-origin',
        headers: { 'X-CSRFToken': csrf, Accept: 'application/json' }
      }).then(function (r) {
        return r.json().then(function (data) {
          return { ok: r.ok, data: data };
        });
      }).then(function (res) {
        var payload = (res.data && res.data.data) || {};
        if (!res.ok || !payload.token) {
          var err = res.data && res.data.error && res.data.error.message;
          throw new Error(err || 'No se pudo preparar el token.');
        }
        return payload.token;
      });
    }

    function saveUserToken(userId, token) {
      return fetch(base + '/admin/codes-token/', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': csrf,
          Accept: 'application/json'
        },
        body: JSON.stringify({ user_id: parseInt(userId, 10), token: token })
      }).then(function (r) {
        return r.json().then(function (data) {
          return { ok: r.ok, data: data };
        });
      }).then(function (res) {
        var payload = (res.data && res.data.data) || {};
        if (!res.ok || !payload.token) {
          var err = res.data && res.data.error && res.data.error.message;
          throw new Error(err || 'No se pudo guardar el token.');
        }
        return payload.token;
      });
    }

    function testIpEntry(entry, btn) {
      if (!entry.user_id) {
        showPartnerApiNotice('Esa IP no tiene usuario.');
        return;
      }
      if (btn) btn.disabled = true;
      fetch(base + '/admin/users/' + encodeURIComponent(entry.user_id) + '/project-link-test', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf },
        body: '{}'
      }).then(function (r) {
        return r.json().then(function (data) { return { ok: r.ok, data: data }; });
      }).then(function (res) {
        if (!res.ok) {
          showPartnerApiNotice((res.data.error && res.data.error.message) || 'No está vinculado a ningún proyecto.');
          return;
        }
        var payload = (res.data && res.data.data) || {};
        showPartnerApiNotice(payload.message || 'Conectado.');
      }).catch(function () {
        showPartnerApiNotice('No se pudo probar.');
      }).then(function () {
        if (btn) btn.disabled = false;
      });
    }

    function saveScopeModal() {
      if (!scopeDraft) return;
      var scopes = readScopes();
      if (!scopes.allow_codes && !scopes.allow_licenses) {
        setMsg('Marca códigos, licencias o los dos.', false);
        return;
      }
      if (scopeDraft.mode === 'add') {
        var entry = scopeDraft.entry;
        var prev = ips.slice();
        ensureUserToken(entry.user_id).then(function (token) {
          entry.token = token;
          entry.allow_codes = scopes.allow_codes;
          entry.allow_licenses = scopes.allow_licenses;
          var idx = -1;
          ips.forEach(function (item, i) {
            if (asEntry(item).ip === entry.ip) idx = i;
          });
          if (idx === -1) ips.push(entry);
          else ips[idx] = entry;
          return persist('IP añadida. Token para pasar: ' + token);
        }).then(function (ok) {
          if (ok) {
            input.value = '';
            userSel.value = '';
            if (window.PartnerOwnerPicker) window.PartnerOwnerPicker.clear(userSel);
            closeScopeModal();
          } else {
            ips = prev;
            renderIps();
          }
        }).catch(function (err) {
          ips = prev;
          renderIps();
          setMsg(err.message || 'No se pudo añadir la IP.', false);
        });
        return;
      }
      var current = asEntry(ips[scopeDraft.index] || scopeDraft.entry);
      var ownerId = (editOwnerEl && editOwnerEl.value) || current.user_id;
      var ownerName = current.username;
      if (window.PartnerOwnerPicker && editOwnerEl) {
        ownerName = window.PartnerOwnerPicker.getUsername(editOwnerEl) || ownerName;
      }
      var nextIp = ((editIpEl && editIpEl.value) || current.ip).trim();
      var nextToken = ((editTokenEl && editTokenEl.value) || '').trim();
      if (!ownerId || !nextIp || !nextToken) {
        setMsg('Faltan usuario, IP o token.', false);
        return;
      }
      var prevEdit = ips.slice();
      var tokenJob = nextToken === current.token
        ? Promise.resolve(nextToken)
        : saveUserToken(ownerId, nextToken);
      tokenJob.then(function (token) {
        ips[scopeDraft.index] = {
          ip: nextIp,
          user_id: parseInt(ownerId, 10),
          username: ownerName,
          allow_codes: scopes.allow_codes,
          allow_licenses: scopes.allow_licenses,
          token: token,
          owner_enabled: true
        };
        return persist('IP actualizada. Token: ' + token);
      }).then(function (ok) {
        if (ok) closeScopeModal();
        else {
          ips = prevEdit;
          renderIps();
        }
      }).catch(function (err) {
        ips = prevEdit;
        renderIps();
        setMsg(err.message || 'No se pudo guardar.', false);
      });
    }

    addBtn.addEventListener('click', function () {
      var v = (input.value || '').trim();
      var owner = selectedUser();
      if (!v) {
        setMsg('Escribe la IP o el rango CIDR.', false);
        return;
      }
      if (!owner) {
        setMsg('Elige el usuario dueño de esa IP.', false);
        return;
      }
      openScopeModal('add', {
        ip: v,
        user_id: owner.id,
        username: owner.username,
        allow_codes: true,
        allow_licenses: true,
        token: ''
      }, -1);
    });
    var scopeSave = document.getElementById('ipScopeSave');
    var scopeCancel = document.getElementById('ipScopeCancel');
    var scopeClose = document.getElementById('ipScopeClose');
    function scopeOwnerId() {
      if (scopeDraft && scopeDraft.mode === 'edit' && editOwnerEl && editOwnerEl.value) {
        return editOwnerEl.value;
      }
      return scopeDraft && scopeDraft.entry ? scopeDraft.entry.user_id : '';
    }

    function applyTokenToRows(userId, token) {
      ips.forEach(function (item) {
        if (String(item.user_id) === String(userId)) item.token = token;
      });
      if (scopeDraft && scopeDraft.entry && String(scopeDraft.entry.user_id) === String(userId)) {
        scopeDraft.entry.token = token;
      }
      if (editTokenEl) editTokenEl.value = token;
      renderIps();
    }

    var copyTokenBtn = document.getElementById('ipTokenCopyBtn');
    var regenTokenBtn = document.getElementById('ipTokenRegenBtn');
    if (copyTokenBtn) {
      copyTokenBtn.addEventListener('click', function () {
        var token = (editTokenEl && editTokenEl.value || '').trim();
        if (!token) {
          setMsg('Ese usuario todavía no tiene token.', false);
          return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(token).then(function () {
            var previous = copyTokenBtn.textContent;
            copyTokenBtn.textContent = 'Copiado';
            copyTokenBtn.classList.add('is-copied');
            setTimeout(function () {
              copyTokenBtn.textContent = previous;
              copyTokenBtn.classList.remove('is-copied');
            }, 1600);
          }).catch(function () {
            editTokenEl.select();
            setMsg('Selecciona el token y cópialo (Ctrl+C).', false);
          });
        } else if (editTokenEl) {
          editTokenEl.select();
          setMsg('Selecciona el token y cópialo (Ctrl+C).', false);
        }
      });
    }
    if (regenTokenBtn) {
      regenTokenBtn.addEventListener('click', function () {
        var userId = scopeOwnerId();
        if (!userId) {
          setMsg('Elige el usuario dueño.', false);
          return;
        }
        if (!confirm('¿Cambiar el token de este usuario? El anterior dejará de servir en códigos, licencias y proyectos propios.')) {
          return;
        }
        regenTokenBtn.disabled = true;
        fetch(base + '/admin/codes-token/', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': csrf,
            Accept: 'application/json'
          },
          body: JSON.stringify({ user_id: parseInt(userId, 10) })
        }).then(function (r) {
          return r.json().then(function (data) {
            return { ok: r.ok, data: data };
          });
        }).then(function (res) {
          var payload = (res.data && res.data.data) || {};
          if (!res.ok || !payload.token) {
            var err = res.data && res.data.error && res.data.error.message;
            setMsg(err || 'No se pudo cambiar el token.', false);
            return;
          }
          applyTokenToRows(userId, payload.token);
          setMsg('Token nuevo. El anterior ya no sirve. Cópialo para pasarlo.', true);
        }).catch(function () {
          setMsg('Error de red al cambiar el token.', false);
        }).then(function () {
          regenTokenBtn.disabled = false;
        });
      });
    }
    document.addEventListener('partner-owner-picked', function (e) {
      var hidden = e.detail && e.detail.hidden;
      if (!hidden || hidden.id !== 'ipEditOwner' || !scopeDraft) return;
      ensureUserToken(hidden.value).then(function (token) {
        applyTokenToRows(hidden.value, token);
      }).catch(function (err) {
        setMsg(err.message || 'No se pudo leer el token.', false);
      });
    });
    if (scopeSave) scopeSave.addEventListener('click', saveScopeModal);
    if (scopeCancel) scopeCancel.addEventListener('click', closeScopeModal);
    if (scopeClose) scopeClose.addEventListener('click', closeScopeModal);
    if (scopeModal) {
      scopeModal.addEventListener('click', function (event) {
        if (event.target === scopeModal) closeScopeModal();
      });
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        addBtn.click();
      }
    });
    var apiModal = document.getElementById('apiEnabledModal');
    var apiModalTitle = document.getElementById('apiEnabledModalTitle');
    var apiModalText = document.getElementById('apiEnabledModalText');
    var apiModalOk = document.getElementById('apiEnabledOk');
    var apiModalCancel = document.getElementById('apiEnabledCancel');
    var apiPending = null;

    function closeApiModal() {
      apiPending = null;
      if (apiModal) apiModal.hidden = true;
    }

    function openApiModal(turningOn) {
      if (!apiModal || !apiModalTitle || !apiModalText || !apiModalOk) {
        chk.checked = turningOn;
        persist(turningOn ? 'API activa.' : 'API desactivada.');
        return;
      }
      apiPending = turningOn;
      apiModalTitle.textContent = turningOn ? 'Activar la API' : 'Desactivar la API';
      apiModalText.textContent = turningOn
        ? 'Los endpoints vuelven a responder para las IPs permitidas.'
        : 'Todos los endpoints responderán 503 hasta que la vuelvas a activar.';
      apiModalOk.textContent = turningOn ? 'Activar' : 'Desactivar';
      apiModalOk.classList.toggle('is-off', !turningOn);
      apiModal.hidden = false;
      apiModalOk.focus();
    }

    chk.addEventListener('change', function () {
      var turningOn = chk.checked;
      chk.checked = !turningOn;
      openApiModal(turningOn);
    });
    if (apiModalOk) {
      apiModalOk.addEventListener('click', function () {
        if (apiPending === null || saving) return;
        var turningOn = apiPending;
        chk.checked = turningOn;
        closeApiModal();
        persist(turningOn ? 'API activa.' : 'API desactivada.').then(function (ok) {
          if (!ok) chk.checked = !turningOn;
        });
      });
    }
    if (apiModalCancel) {
      apiModalCancel.addEventListener('click', closeApiModal);
    }
    if (apiModal) {
      apiModal.addEventListener('click', function (event) {
        if (event.target === apiModal) closeApiModal();
      });
    }
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && apiModal && !apiModal.hidden) closeApiModal();
    });

    renderIps();
    load();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPartnerApiDocsAdmin);
  } else {
    initPartnerApiDocsAdmin();
  }
})();

(function () {
  'use strict';

  function getCsrf() {
    var meta = document.querySelector('meta[name="csrf_token"]');
    return (meta && meta.getAttribute('content')) || '';
  }

  function setTokenMsg(text, ok) {
    var el = document.getElementById('codesTokenMsg');
    if (!el) {
      return;
    }
    el.textContent = text || '';
    el.style.color = ok ? '#86efac' : '#fca5a5';
  }

  function fillTokenFields(token, sourceId) {
    var valueEl = document.getElementById('codesTokenValue');
    if (valueEl && (sourceId === 'codesTokenUserId' || !sourceId)) {
      valueEl.value = token || '';
    }
    if (sourceId === 'newGlobalApiOwner') {
      var g = document.getElementById('newGlobalApiToken');
      if (g) {
        g.value = token || '';
      }
    }
  }

  function loadOwnerToken(userId, sourceId) {
    if (!userId) {
      fillTokenFields('', sourceId);
      return;
    }
    setTokenMsg('Cargando token…', true);
    fetch('/api/partner/v1/admin/codes-token/?user_id=' + encodeURIComponent(userId), {
      credentials: 'same-origin',
      headers: { 'X-CSRFToken': getCsrf(), Accept: 'application/json' }
    })
      .then(function (r) {
        return r.json().then(function (data) {
          return { ok: r.ok, data: data };
        });
      })
      .then(function (res) {
        var payload = (res.data && res.data.data) || {};
        var token = payload.token || '';
        if (!res.ok || !token) {
          var err = res.data && res.data.error && res.data.error.message;
          setTokenMsg(err || 'No se pudo leer el token de ese usuario.', false);
          fillTokenFields('', sourceId);
          return;
        }
        fillTokenFields(token, sourceId);
        if (sourceId === 'codesTokenUserId') {
          setTokenMsg('Token de «' + (payload.username || '') + '». Válido solo para ese usuario.', true);
        } else {
          setTokenMsg('', true);
        }
      })
      .catch(function () {
        setTokenMsg('Error de red al leer el token.', false);
      });
  }

  function regenOwnerToken() {
    var hidden = document.getElementById('codesTokenUserId');
    var userId = hidden && hidden.value;
    if (!userId) {
      setTokenMsg('Elige un usuario primero.', false);
      return;
    }
    if (!confirm('¿Cambiar el token de este usuario? El anterior dejará de servir en los demás proyectos.')) {
      return;
    }
    setTokenMsg('Cambiando token…', true);
    fetch('/api/partner/v1/admin/codes-token/', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': getCsrf(),
        Accept: 'application/json'
      },
      body: JSON.stringify({ user_id: parseInt(userId, 10) })
    })
      .then(function (r) {
        return r.json().then(function (data) {
          return { ok: r.ok, data: data };
        });
      })
      .then(function (res) {
        var payload = (res.data && res.data.data) || {};
        var token = payload.token || '';
        if (!res.ok || !token) {
          var err = res.data && res.data.error && res.data.error.message;
          setTokenMsg(err || 'No se pudo cambiar el token.', false);
          return;
        }
        fillTokenFields(token, 'codesTokenUserId');
        setTokenMsg('Token nuevo de «' + (payload.username || '') + '». El anterior ya no sirve.', true);
      })
      .catch(function () {
        setTokenMsg('Error de red al cambiar el token.', false);
      });
  }

  function initCodesTokenBox() {
    var copyBtn = document.getElementById('codesTokenCopyBtn');
    var regenBtn = document.getElementById('codesTokenRegenBtn');
    var valueEl = document.getElementById('codesTokenValue');
    if (regenBtn) {
      regenBtn.addEventListener('click', regenOwnerToken);
    }
    if (copyBtn && valueEl) {
      copyBtn.addEventListener('click', function () {
        var token = (valueEl.value || '').trim();
        if (!token) {
          setTokenMsg('Elige un usuario primero.', false);
          return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(token).then(function () {
            setTokenMsg('Token copiado.', true);
          }).catch(function () {
            valueEl.select();
            setTokenMsg('Selecciona el token y cópialo (Ctrl+C).', false);
          });
        } else {
          valueEl.select();
          setTokenMsg('Selecciona el token y cópialo (Ctrl+C).', false);
        }
      });
    }
    document.addEventListener('partner-owner-picked', function (e) {
      var hidden = e.detail && e.detail.hidden;
      if (!hidden || !hidden.id) {
        return;
      }
      if (
        hidden.id === 'codesTokenUserId' ||
        hidden.id === 'newGlobalApiOwner' ||
        hidden.id === 'editGlobalApiOwner'
      ) {
        loadOwnerToken(hidden.value, hidden.id);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCodesTokenBox);
  } else {
    initCodesTokenBox();
  }
})();

(function () {
  'use strict';

  function csrf() {
    var meta = document.querySelector('meta[name="csrf_token"]');
    return (meta && meta.getAttribute('content')) || '';
  }

  function accessText(row) {
    return (row && row.access_label) || 'Sin permiso';
  }

  function wireUserLinks() {
    var nameInput = document.getElementById('userLinkName');
    var urlInput = document.getElementById('userLinkUrl');
    var input = document.getElementById('userLinkToken');
    var add = document.getElementById('userLinkAdd');
    var list = document.getElementById('userLinkList');
    var msg = document.getElementById('userLinkMsg');
    if (!input || !add || !list) return;
    var rows = [];

    function say(text, ok) {
      if (!msg) return;
      msg.textContent = text || '';
      msg.style.color = ok ? '#86efac' : '#fca5a5';
    }

    function render() {
      list.innerHTML = '';
      rows.forEach(function (row, index) {
        var item = document.createElement('div');
        item.className = 'ip-item';
        item.innerHTML = '<div class="ip-item-main"><strong class="ip-owner"></strong></div><div class="d-flex gap-05"></div>';
        item.querySelector('.ip-owner').textContent = row.name || 'Proyecto';
        var actions = item.querySelector('.d-flex');
        function icon(cls, title, fa) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ip-act ' + cls;
          btn.title = title;
          btn.setAttribute('aria-label', title);
          btn.innerHTML = '<i class="fas ' + fa + '" aria-hidden="true"></i>';
          return btn;
        }
        var edit = icon('ip-act-edit', 'Editar', 'fa-pen');
        var del = icon('ip-act-del', 'Quitar', 'fa-trash');
        edit.addEventListener('click', function () { openEdit(index); });
        del.addEventListener('click', function () { confirmDelete(row.id); });
        actions.appendChild(edit);
        actions.appendChild(del);
        list.appendChild(item);
      });
    }

    function openEdit(index) {
      var row = rows[index];
      var modal = document.getElementById('userLinkEditModal');
      if (!row || !modal) return;
      document.getElementById('userLinkEditId').value = row.id;
      document.getElementById('userLinkEditName').value = row.name || '';
      document.getElementById('userLinkEditUrl').value = row.url || '';
      document.getElementById('userLinkEditToken').value = row.token || '';
      modal.classList.remove('popup-hide');
      modal.classList.add('popup-show');
      modal.hidden = false;
      var backdrop = document.getElementById('userLinkEditBackdrop');
      if (backdrop) backdrop.hidden = false;
    }

    function closeEdit() {
      var modal = document.getElementById('userLinkEditModal');
      if (!modal) return;
      modal.classList.remove('popup-show');
      modal.classList.add('popup-hide');
      modal.hidden = true;
      var backdrop = document.getElementById('userLinkEditBackdrop');
      if (backdrop) backdrop.hidden = true;
    }

    function load() {
      fetch('/api/partner/v1/me/project-links/', { credentials: 'same-origin', headers: { 'X-CSRFToken': csrf() } })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          rows = (data.data && data.data.projects) || [];
          render();
        })
        .catch(function () { say('No se pudo cargar.', false); });
    }

    function confirmDelete(id) {
      var modal = document.getElementById('userLinkDeleteModal');
      var ok = document.getElementById('userLinkDeleteOk');
      var cancel = document.getElementById('userLinkDeleteCancel');
      if (!modal || !ok) return;
      modal.hidden = false;
      function close() {
        modal.hidden = true;
        ok.removeEventListener('click', onOk);
        if (cancel) cancel.removeEventListener('click', close);
      }
      function onOk() {
        close();
        fetch('/api/partner/v1/me/project-links/' + id, { method: 'DELETE', credentials: 'same-origin', headers: { 'X-CSRFToken': csrf() } })
          .then(function (r) { return r.json(); })
          .then(function () { load(); });
      }
      ok.addEventListener('click', onOk);
      if (cancel) cancel.addEventListener('click', close);
    }

    add.addEventListener('click', function () {
      var name = nameInput ? nameInput.value.trim() : '';
      var url = urlInput ? urlInput.value.trim() : '';
      var token = input.value.trim();
      if (!name) {
        say('Falta el nombre.', false);
        return;
      }
      if (!url) {
        say('Falta la URL.', false);
        return;
      }
      if (!token) {
        say('Falta el token.', false);
        return;
      }
      fetch('/api/partner/v1/me/project-links/', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
        body: JSON.stringify({ name: name, url: url, token: token })
      }).then(function (r) { return r.json().then(function (data) { return { ok: r.ok, data: data }; }); })
        .then(function (res) {
          if (!res.ok) {
            say((res.data.error && res.data.error.message) || 'No se pudo añadir.', false);
            return;
          }
          if (nameInput) nameInput.value = '';
          if (urlInput) urlInput.value = '';
          input.value = '';
          say('Token vinculado.', true);
          load();
        }).catch(function () { say('Error de red.', false); });
    });
    var editSave = document.getElementById('userLinkEditSave');
    if (editSave) editSave.addEventListener('click', function () {
      var id = (document.getElementById('userLinkEditId') || {}).value;
      var name = (document.getElementById('userLinkEditName').value || '').trim();
      var url = (document.getElementById('userLinkEditUrl').value || '').trim();
      var token = (document.getElementById('userLinkEditToken').value || '').trim();
      if (!name) { say('Falta el nombre.', false); return; }
      if (!url) { say('Falta la URL.', false); return; }
      if (!token) { say('Falta el token.', false); return; }
      fetch('/api/partner/v1/me/project-links/' + encodeURIComponent(id), {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
        body: JSON.stringify({ name: name, url: url, token: token })
      }).then(function (r) { return r.json().then(function (data) { return { ok: r.ok, data: data }; }); })
        .then(function (res) {
          if (!res.ok) {
            say((res.data.error && res.data.error.message) || 'No se pudo guardar.', false);
            return;
          }
          closeEdit();
          say('Proyecto actualizado.', true);
          load();
        }).catch(function () { say('Error de red.', false); });
    });
    ['userLinkEditClose', 'userLinkEditCancel'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', closeEdit);
    });
    var editBackdrop = document.getElementById('userLinkEditBackdrop');
    if (editBackdrop) editBackdrop.addEventListener('click', closeEdit);
    load();
  }

  function wireAdminLinks() {
    var list = document.getElementById('vinculoList');
    var nameEl = document.getElementById('vinculoName');
    var urlEl = document.getElementById('vinculoUrl');
    var tokenEl = document.getElementById('vinculoToken');
    var add = document.getElementById('vinculoAdd');
    var msg = document.getElementById('vinculoMsg');
    if (!list || !add) return;
    var rows = [];

    function say(text, ok) {
      if (!msg) return;
      msg.textContent = text || '';
      msg.className = 'status-msg ' + (ok ? 'text-success' : 'text-danger');
    }

    function render() {
      list.innerHTML = '';
      if (!rows.length) {
        list.innerHTML = '<p class="mut text-center">No hay proyectos vinculados.</p>';
        return;
      }
      rows.forEach(function (row, index) {
        var item = document.createElement('div');
        item.className = 'ip-item';
        item.innerHTML = '<div class="ip-item-main"><strong class="ip-owner"></strong><span class="ip-line"></span></div><div class="d-flex gap-05"></div>';
        item.querySelector('.ip-owner').textContent = row.name || 'Proyecto';
        item.querySelector('.ip-line').textContent = accessText(row);
        var actions = item.querySelector('.d-flex');
        function icon(cls, title, fa) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ip-act ' + cls;
          btn.title = title;
          btn.setAttribute('aria-label', title);
          btn.innerHTML = '<i class="fas ' + fa + '" aria-hidden="true"></i>';
          return btn;
        }
        var test = icon('ip-act-test', 'Probar', 'fa-plug');
        var edit = icon('ip-act-edit', 'Editar', 'fa-pen');
        var del = icon('ip-act-del', 'Eliminar', 'fa-trash');
        test.addEventListener('click', function () { probar(row, test); });
        edit.addEventListener('click', function () { openEdit(index); });
        del.addEventListener('click', function () { openDelete(index); });
        actions.appendChild(test);
        actions.appendChild(edit);
        actions.appendChild(del);
        list.appendChild(item);
      });
    }

    function load() {
      fetch('/api/partner/v1/admin/project-links/', { credentials: 'same-origin', headers: { 'X-CSRFToken': csrf() } })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          rows = (data.data && data.data.projects) || [];
          render();
        }).catch(function () { say('No se pudo cargar.', false); });
    }

    function probar(row, btn) {
      if (btn) btn.disabled = true;
      fetch('/api/partner/v1/admin/project-links/' + encodeURIComponent(row.id) + '/test', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
        body: '{}'
      }).then(function (r) { return r.json().then(function (data) { return { ok: r.ok, data: data }; }); })
        .then(function (res) {
          var text = res.ok
            ? ((res.data.data && res.data.data.message) || 'Conexión correcta.')
            : ((res.data.error && res.data.error.message) || 'incorrecto');
          if (window.showPartnerApiNotice) window.showPartnerApiNotice(text);
          else say(text, res.ok);
        }).catch(function () {
          if (window.showPartnerApiNotice) window.showPartnerApiNotice('incorrecto');
        }).then(function () { if (btn) btn.disabled = false; });
    }

    function openEdit(index) {
      var row = rows[index];
      var modal = document.getElementById('vinculoEditModal');
      if (!row || !modal) return;
      document.getElementById('vinculoEditId').value = row.id;
      document.getElementById('vinculoEditName').value = row.name || '';
      document.getElementById('vinculoEditUrl').value = row.url || '';
      document.getElementById('vinculoEditToken').value = row.token || '';
      document.getElementById('vinculoEditAccess').textContent = accessText(row);
      modal.classList.remove('popup-hide');
      modal.classList.add('popup-show');
      modal.hidden = false;
    }

    function closeEdit() {
      var modal = document.getElementById('vinculoEditModal');
      if (!modal) return;
      modal.classList.remove('popup-show');
      modal.classList.add('popup-hide');
      modal.hidden = true;
    }

    function openDelete(index) {
      var row = rows[index];
      var modal = document.getElementById('vinculoDeleteModal');
      var ok = document.getElementById('vinculoDeleteOk');
      var cancel = document.getElementById('vinculoDeleteCancel');
      if (!row || !modal || !ok) return;
      modal.hidden = false;
      function close() {
        modal.hidden = true;
        ok.removeEventListener('click', onOk);
        if (cancel) cancel.removeEventListener('click', close);
      }
      function onOk() {
        close();
        fetch('/api/partner/v1/admin/project-links/' + row.id, { method: 'DELETE', credentials: 'same-origin', headers: { 'X-CSRFToken': csrf() } })
          .then(function () { load(); });
      }
      ok.addEventListener('click', onOk);
      if (cancel) cancel.addEventListener('click', close);
    }

    add.addEventListener('click', function () {
      var name = nameEl.value.trim();
      var url = urlEl ? urlEl.value.trim() : '';
      var token = tokenEl.value.trim();
      if (!name || !url || !token) {
        say('Faltan el nombre, la URL o el token.', false);
        return;
      }
      fetch('/api/partner/v1/admin/project-links/', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
        body: JSON.stringify({ name: name, url: url, token: token })
      }).then(function (r) { return r.json().then(function (data) { return { ok: r.ok, data: data }; }); })
        .then(function (res) {
          if (!res.ok) {
            say((res.data.error && res.data.error.message) || 'No se pudo vincular.', false);
            return;
          }
          nameEl.value = '';
          if (urlEl) urlEl.value = '';
          tokenEl.value = '';
          say('Proyecto vinculado.', true);
          load();
        });
    });

    var save = document.getElementById('vinculoEditSave');
    if (save) {
      save.addEventListener('click', function () {
        var id = document.getElementById('vinculoEditId').value;
        fetch('/api/partner/v1/admin/project-links/' + id, {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
          body: JSON.stringify({
            name: document.getElementById('vinculoEditName').value.trim(),
            url: document.getElementById('vinculoEditUrl').value.trim(),
            token: document.getElementById('vinculoEditToken').value.trim()
          })
        }).then(function (r) { return r.json().then(function (data) { return { ok: r.ok, data: data }; }); })
          .then(function (res) {
            if (!res.ok) {
              say((res.data.error && res.data.error.message) || 'No se pudo guardar.', false);
              return;
            }
            closeEdit();
            load();
          });
      });
    }
    ['vinculoEditCancel', 'vinculoEditClose'].forEach(function (id) {
      var btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', closeEdit);
    });
    load();
  }

  function boot() {
    wireUserLinks();
    wireAdminLinks();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
