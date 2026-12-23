(function () {
  var currentKind = null;
  var currentScope = null;
  var currentId = null;
  var HINTS = {
    users: {
      regex: "Si desmarcas a un usuario, no usará este regex. En su plantilla email quedará gris y no se podrá activar.",
      filter: "Si desmarcas a un usuario, no usará este filtro. En su plantilla email quedará gris y no se podrá activar."
    },
    subusers: {
      regex: "Si desmarcas a un usuario, ninguno de sus sub-usuarios usará este regex. En su plantilla email quedará gris y no se podrá activar, y no aparecerá en Códigos.",
      filter: "Si desmarcas a un usuario, ninguno de sus sub-usuarios usará este filtro. En su plantilla email quedará gris y no se podrá activar, y no aparecerá en Códigos."
    }
  };

  function csrfToken() {
    var meta = document.querySelector('meta[name="csrf_token"]');
    if (meta && meta.content) return meta.content;
    var match = document.cookie.match(/(?:^|;\s*)_csrf=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function overlay() {
    return document.getElementById("regexFilterAccessModal");
  }

  function statusNode() {
    return document.getElementById("regexFilterAccessStatus");
  }

  function setStatus(message, isError) {
    var status = statusNode();
    if (!status) return;
    status.className = "videos-prod-modal-status m-0" + (isError ? " text-danger" : "");
    status.textContent = message || "";
  }

  function searchInput() {
    return document.getElementById("regexFilterAccessSearch");
  }

  function clearSearch() {
    var input = searchInput();
    if (!input) return;
    if (input.value) {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function applySearch() {
    var input = searchInput();
    var query = ((input && input.value) || "").trim().toLowerCase();
    var body = document.getElementById("regexFilterAccessBody");
    if (!body) return;
    var rows = body.querySelectorAll("tr.videos-prod-item");
    var visible = 0;
    rows.forEach(function (row) {
      var name = (row.getAttribute("data-username") || "").toLowerCase();
      var show = !query || name.indexOf(query) !== -1;
      row.hidden = !show;
      if (show) {
        row.classList.toggle("videos-prod-item--alt", visible % 2 === 1);
        visible += 1;
      }
    });
    var empty = document.getElementById("regexFilterAccessEmpty");
    if (empty) empty.hidden = !rows.length || visible > 0;
  }

  function close() {
    var node = overlay();
    if (node) node.classList.add("d-none");
    currentKind = null;
    currentScope = null;
    currentId = null;
    clearSearch();
  }

  function setChecks(checked) {
    document.querySelectorAll("#regexFilterAccessBody tr.videos-prod-item").forEach(function (row) {
      if (row.hidden) return;
      var box = row.querySelector("input[type='checkbox']");
      if (box) box.checked = checked;
    });
  }

  function setHead(scope, kind, itemTitle) {
    var title = document.getElementById("regexFilterAccessTitle");
    var item = document.getElementById("regexFilterAccessItem");
    var hint = document.getElementById("regexFilterAccessHint");
    var scopeKey = scope === "subusers" ? "subusers" : "users";
    var kindKey = kind === "filter" ? "filter" : "regex";
    if (title) title.textContent = scopeKey === "subusers" ? "Sub-usuarios" : "Usuarios";
    if (item) item.textContent = itemTitle || "";
    if (hint) hint.textContent = (HINTS[scopeKey] && HINTS[scopeKey][kindKey]) || HINTS.users.regex;
  }

  function paint(data) {
    var body = document.getElementById("regexFilterAccessBody");
    if (!body) return;
    setHead(currentScope, currentKind, data.item_title || "");
    body.replaceChildren();
    var users = data.users || [];
    if (!users.length) {
      var empty = document.createElement("tr");
      var cell = document.createElement("td");
      cell.colSpan = 2;
      cell.textContent = "No hay usuarios principales.";
      empty.appendChild(cell);
      body.appendChild(empty);
      return;
    }
    users.forEach(function (user, index) {
      var row = document.createElement("tr");
      var username = user.username || "";
      row.className = "videos-prod-item" + (index % 2 === 1 ? " videos-prod-item--alt" : "");
      row.setAttribute("data-username", username);
      var nameCell = document.createElement("td");
      nameCell.textContent = username;
      var checkCell = document.createElement("td");
      var box = document.createElement("input");
      box.type = "checkbox";
      box.dataset.userId = String(user.id);
      box.checked = !!user.checked;
      checkCell.appendChild(box);
      row.appendChild(nameCell);
      row.appendChild(checkCell);
      body.appendChild(row);
    });
    var emptyFilter = document.createElement("tr");
    emptyFilter.id = "regexFilterAccessEmpty";
    emptyFilter.hidden = true;
    var emptyFilterCell = document.createElement("td");
    emptyFilterCell.colSpan = 2;
    emptyFilterCell.textContent = "No hay coincidencias.";
    emptyFilter.appendChild(emptyFilterCell);
    body.appendChild(emptyFilter);
    applySearch();
  }

  function openFromButton(button) {
    currentKind = button.getAttribute("data-kind") || "";
    currentScope = button.getAttribute("data-scope") || "";
    currentId = button.getAttribute("data-id") || "";
    var node = overlay();
    if (node) node.classList.remove("d-none");
    clearSearch();
    setStatus("Cargando...", false);
    var body = document.getElementById("regexFilterAccessBody");
    if (body) body.replaceChildren();
    setHead(currentScope, currentKind, button.getAttribute("data-title") || "");
    var url = "/admin/item_access_ajax?type=" + encodeURIComponent(currentKind)
      + "&scope=" + encodeURIComponent(currentScope)
      + "&id=" + encodeURIComponent(currentId);
    fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json", "X-CSRFToken": csrfToken() }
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

  function save() {
    if (!currentKind || !currentScope || !currentId) return;
    var saveBtn = document.getElementById("regexFilterAccessSave");
    var userIds = [];
    document.querySelectorAll("#regexFilterAccessBody input[type='checkbox']").forEach(function (box) {
      if (box.checked) userIds.push(parseInt(box.dataset.userId, 10));
    });
    if (saveBtn) saveBtn.disabled = true;
    setStatus("Guardando...", false);
    fetch("/admin/item_access_ajax", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-CSRFToken": csrfToken()
      },
      body: JSON.stringify({
        type: currentKind,
        scope: currentScope,
        id: parseInt(currentId, 10),
        user_ids: userIds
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

  function bind() {
    document.addEventListener("click", function (event) {
      var button = event.target.closest(".regex-filter-access-btn");
      if (button) {
        event.preventDefault();
        openFromButton(button);
      }
    });
    var markAll = document.getElementById("regexFilterAccessMarkAll");
    var unmarkAll = document.getElementById("regexFilterAccessUnmarkAll");
    var saveBtn = document.getElementById("regexFilterAccessSave");
    var closeBtn = document.getElementById("regexFilterAccessClose");
    var searchForm = document.getElementById("regexFilterAccessSearchForm");
    var search = searchInput();
    var node = overlay();
    if (closeBtn) closeBtn.addEventListener("click", close);
    if (markAll) markAll.addEventListener("click", function () { setChecks(true); });
    if (unmarkAll) unmarkAll.addEventListener("click", function () { setChecks(false); });
    if (saveBtn) saveBtn.addEventListener("click", save);
    if (searchForm) {
      searchForm.addEventListener("submit", function (event) {
        event.preventDefault();
      });
    }
    if (search) search.addEventListener("input", applySearch);
    if (node) {
      node.addEventListener("click", function (event) {
        if (event.target === node) close();
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();
