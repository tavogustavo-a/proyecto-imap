(function () {
  var GROUPS = [
    { type: 'tool', title: 'Información añadida' },
    { type: 'html', title: 'HTML añadidos' },
    { type: 'youtube', title: 'Videos de Producción' }
  ];
  var resources = [];
  var loaded = false;
  var loadPromise = null;
  var currentUserId = null;
  var currentType = null;

  function csrfToken() {
    var meta = document.querySelector('meta[name="csrf_token"]');
    if (meta && meta.content) return meta.content;
    var match = document.cookie.match(/(?:^|;\s*)_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  function resourceKey(resource) {
    return String(resource.id) + '-' + resource.type;
  }

  function userIdsOf(resource) {
    return (resource.user_ids || []).map(function (id) { return Number(id); });
  }

  function userHas(resource, userId) {
    return userIdsOf(resource).indexOf(Number(userId)) !== -1;
  }

  function itemsFor(type) {
    if (type === 'all') {
      var ordered = [];
      GROUPS.forEach(function (group) {
        resources.forEach(function (resource) {
          if (resource.type === group.type) ordered.push(resource);
        });
      });
      return ordered;
    }
    return resources.filter(function (resource) { return resource.type === type; });
  }

  function ensureLoaded() {
    if (loaded) return Promise.resolve(resources);
    if (loadPromise) return loadPromise;
    loadPromise = fetch('/admin/get_tools_resources_ajax', {
      method: 'GET',
      headers: { 'X-CSRFToken': csrfToken() }
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.status !== 'ok') {
          throw new Error((data && data.message) || 'No se pudieron cargar las herramientas');
        }
        resources = data.resources || [];
        loaded = true;
        return resources;
      })
      .catch(function (err) {
        loadPromise = null;
        throw err;
      });
    return loadPromise;
  }

  function appendRow(body, resource, userId, stripe) {
    var row = document.createElement('tr');
    row.className = 'videos-prod-item' + (stripe ? ' videos-prod-item--alt' : '');
    var nameCell = document.createElement('td');
    nameCell.textContent = resource.title;
    var checkCell = document.createElement('td');
    var box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset.resourceId = String(resource.id);
    box.dataset.resourceType = resource.type;
    box.checked = userHas(resource, userId);
    checkCell.appendChild(box);
    row.appendChild(nameCell);
    row.appendChild(checkCell);
    body.appendChild(row);
  }

  function paint(user, group) {
    var overlay = document.getElementById('videosProduccionModal');
    var body = document.getElementById('videosProduccionBody');
    var userLabel = document.getElementById('videosProduccionUser');
    var status = document.getElementById('videosProduccionStatus');
    var title = document.getElementById('videosProduccionTitle');
    if (!overlay || !body) return;
    currentUserId = user.id;
    currentType = group.type;
    if (title) title.textContent = group.title + '-' + (user.username || '');
    if (userLabel) userLabel.textContent = '';
    if (status) {
      status.className = 'videos-prod-modal-status m-0';
      status.textContent = '';
    }
    body.replaceChildren();
    if (group.type === 'all') {
      var stripe = 0;
      GROUPS.forEach(function (section) {
        var items = resources.filter(function (resource) { return resource.type === section.type; });
        if (!items.length) return;
        var head = document.createElement('tr');
        head.className = 'videos-prod-section';
        var headCell = document.createElement('td');
        headCell.colSpan = 2;
        headCell.textContent = section.title;
        head.appendChild(headCell);
        body.appendChild(head);
        items.forEach(function (resource) {
          appendRow(body, resource, user.id, stripe % 2 === 1);
          stripe += 1;
        });
      });
    } else {
      itemsFor(group.type).forEach(function (resource, index) {
        appendRow(body, resource, user.id, index % 2 === 1);
      });
    }
    if (!body.children.length) {
      var empty = document.createElement('tr');
      var emptyCell = document.createElement('td');
      emptyCell.colSpan = 2;
      emptyCell.textContent = 'No hay herramientas.';
      empty.appendChild(emptyCell);
      body.appendChild(empty);
    }
    overlay.classList.remove('d-none');
  }

  function open(user, group) {
    var status = document.getElementById('videosProduccionStatus');
    var overlay = document.getElementById('videosProduccionModal');
    if (overlay) overlay.classList.remove('d-none');
    if (status) {
      status.className = 'videos-prod-modal-status m-0 text-secondary';
      status.textContent = 'Cargando...';
    }
    ensureLoaded()
      .then(function () {
        paint(user, group || { type: 'all', title: 'Herramientas admin' });
      })
      .catch(function (err) {
        if (status) {
          status.className = 'videos-prod-modal-status m-0 text-danger';
          status.textContent = err.message || 'No se pudieron cargar las herramientas';
        }
      });
  }

  function close() {
    var overlay = document.getElementById('videosProduccionModal');
    if (overlay) overlay.classList.add('d-none');
    currentUserId = null;
    currentType = null;
  }

  function setChecks(checked) {
    document.querySelectorAll('#videosProduccionBody input[type="checkbox"]').forEach(function (box) {
      box.checked = checked;
    });
  }

  function nextIds(resource, userId, want) {
    var ids = userIdsOf(resource);
    var uid = Number(userId);
    var index = ids.indexOf(uid);
    if (want && index === -1) ids.push(uid);
    if (!want && index !== -1) ids.splice(index, 1);
    return ids;
  }

  function save() {
    var status = document.getElementById('videosProduccionStatus');
    var saveBtn = document.getElementById('videosProduccionSave');
    if (currentUserId == null) return;
    var userId = currentUserId;
    var updates = [];
    itemsFor(currentType).forEach(function (resource) {
      var box = document.querySelector(
        '#videosProduccionBody input[data-resource-id="' + resource.id + '"][data-resource-type="' + resource.type + '"]'
      );
      var want = !!(box && box.checked);
      if (want === userHas(resource, userId)) return;
      updates.push({
        resource: resource,
        resource_id: resource.id,
        resource_type: resource.type,
        user_ids: nextIds(resource, userId, want)
      });
    });
    if (!updates.length) {
      close();
      return;
    }
    if (saveBtn) saveBtn.disabled = true;
    if (status) {
      status.className = 'videos-prod-modal-status m-0 text-secondary';
      status.textContent = 'Guardando...';
    }
    fetch('/admin/update_tools_resources_permissions_ajax', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': csrfToken()
      },
      body: JSON.stringify({
        updates: updates.map(function (item) {
          return {
            resource_id: item.resource_id,
            resource_type: item.resource_type,
            user_ids: item.user_ids
          };
        })
      })
    })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.status !== 'ok') {
          throw new Error((data && data.message) || 'No se pudo guardar');
        }
        updates.forEach(function (item) {
          item.resource.user_ids = item.user_ids.slice();
        });
        close();
      })
      .catch(function (err) {
        if (status) {
          status.className = 'videos-prod-modal-status m-0 text-danger';
          status.textContent = err.message || 'No se pudo guardar';
        }
      })
      .finally(function () {
        if (saveBtn) saveBtn.disabled = false;
      });
  }

  function bind() {
    var markAll = document.getElementById('videosProduccionMarkAll');
    var unmarkAll = document.getElementById('videosProduccionUnmarkAll');
    var saveBtn = document.getElementById('videosProduccionSave');
    var closeBtn = document.getElementById('videosProduccionClose');
    var overlay = document.getElementById('videosProduccionModal');
    if (closeBtn) closeBtn.addEventListener('click', close);
    if (markAll) markAll.addEventListener('click', function () { setChecks(true); });
    if (unmarkAll) unmarkAll.addEventListener('click', function () { setChecks(false); });
    if (saveBtn) saveBtn.addEventListener('click', save);
    if (overlay) {
      overlay.addEventListener('click', function (event) {
        if (event.target === overlay) close();
      });
    }
  }

  window.AdminToolsModal = {
    open: open,
    close: close,
    setResources: function (list) {
      resources = list || [];
      loaded = true;
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
