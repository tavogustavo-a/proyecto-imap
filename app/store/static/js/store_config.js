/**
 * Configuración tienda pública.
 * Con sesión: fuente de verdad en BD (`users.store_front_ui_prefs`).
 * localStorage se usa como caché local y para migrar una vez a BD.
 */
(function () {
  const STORAGE_PREFIX = 'storeFrontPrefs_';
  const VIEW_GRID = 'grid';
  const VIEW_LIST = 'list';
  const VIEW_COMPACT = 'compact';
  const VIEW_TEXT = 'text';
  const VIEW_6 = 'view6';
  const SECTION_TIENDA = 'tienda';
  const SECTION_SERVICIOS = 'servicios';
  const SECTION_PRODUCTOS = 'productos';
  const API_URL = '/tienda/api/store-front-ui-prefs';

  var __storePrefsSaveTimer = null;
  var __storePrefsLegacyMigrated = false;
  var __storePrefsMemory = null;

  function prefsStorageKey() {
    const el = document.getElementById('storeFrontPrefsScope');
    const uid = el && el.getAttribute('data-user-id');
    return STORAGE_PREFIX + (uid ? String(uid) : 'anon');
  }

  function canPersistServer() {
    const el = document.getElementById('storeFrontPrefsScope');
    return !!(el && el.getAttribute('data-persist-server') === '1' && document.getElementById('storeFrontUiPrefsJson'));
  }

  function readLocalPrefs() {
    try {
      const raw = localStorage.getItem(prefsStorageKey());
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function writeLocalPrefs(prefs) {
    try {
      localStorage.setItem(prefsStorageKey(), JSON.stringify(prefs || {}));
    } catch (e) {}
  }

  function bootstrapFromDom() {
    if (__storePrefsMemory) return __storePrefsMemory;
    var merged = {};
    var el = document.getElementById('storeFrontUiPrefsJson');
    if (el) {
      try {
        var parsed = JSON.parse(String(el.textContent || '').trim() || '{}');
        if (parsed && typeof parsed === 'object') {
          merged = Object.assign({}, parsed);
        }
      } catch (_e) {}
    }
    if (!Object.keys(merged).length) {
      merged = Object.assign({}, readLocalPrefs());
    }
    __storePrefsMemory = merged;
    return __storePrefsMemory;
  }

  function readPrefs() {
    if (canPersistServer()) {
      return Object.assign({}, bootstrapFromDom());
    }
    return readLocalPrefs();
  }

  function scheduleServerSave() {
    if (!canPersistServer()) return;
    if (__storePrefsSaveTimer) window.clearTimeout(__storePrefsSaveTimer);
    __storePrefsSaveTimer = window.setTimeout(function () {
      __storePrefsSaveTimer = null;
      void flushServerSave();
    }, 420);
  }

  function getCsrfToken() {
    var meta = document.querySelector('meta[name="csrf_token"]');
    if (meta && meta.getAttribute('content') && meta.getAttribute('content') !== 'None') {
      return meta.getAttribute('content');
    }
    var match = document.cookie
      ? document.cookie.match(/(?:^|;\s*)_csrf_token=([^;]+)/)
      : null;
    if (match) return decodeURIComponent(match[1]);
    match = document.cookie ? document.cookie.match(/(?:^|;\s*)_csrf=([^;]+)/) : null;
    return match ? decodeURIComponent(match[1]) : '';
  }

  async function flushServerSave() {
    if (!canPersistServer() || !__storePrefsMemory) return;
    var payload = JSON.stringify({ prefs: __storePrefsMemory });
    for (var attempt = 0; attempt < 3; attempt++) {
      try {
        var headers = { 'Content-Type': 'application/json' };
        var csrf = getCsrfToken();
        if (csrf) headers['X-CSRFToken'] = csrf;
        var resp = await fetch(API_URL, {
          method: 'PUT',
          headers: headers,
          credentials: 'same-origin',
          body: payload,
        });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        var el = document.getElementById('storeFrontUiPrefsJson');
        if (el) {
          try {
            el.textContent = JSON.stringify(__storePrefsMemory);
          } catch (_sync) {}
        }
        return;
      } catch (_err) {
        if (attempt >= 2) return;
        await new Promise(function (resolve) {
          window.setTimeout(resolve, 800 * (attempt + 1));
        });
      }
    }
  }

  function writePrefs(partial) {
    var next;
    if (canPersistServer()) {
      next = Object.assign({}, bootstrapFromDom(), partial || {});
      __storePrefsMemory = next;
      writeLocalPrefs(next);
      scheduleServerSave();
      return next;
    }
    next = Object.assign({}, readLocalPrefs(), partial || {});
    writeLocalPrefs(next);
    return next;
  }

  function migrateLegacyPrefs() {
    const prefs = readPrefs();
    let changed = false;
    const patch = {};
    if (prefs.storeView === 'table') {
      patch.storeView = VIEW_LIST;
      changed = true;
    }
    if (changed) {
      writePrefs(patch);
    }
  }

  function migrateLocalStorageToServerOnce() {
    if (__storePrefsLegacyMigrated) return;
    __storePrefsLegacyMigrated = true;
    if (!canPersistServer()) return;
    bootstrapFromDom();
    var local = readLocalPrefs();
    if (!local || typeof local !== 'object') return;
    var dirty = false;
    var patch = {};
    if (
      (__storePrefsMemory.hideZeroStock !== true && __storePrefsMemory.hideZeroStock !== false) &&
      (local.hideZeroStock === true || local.hideZeroStock === false)
    ) {
      patch.hideZeroStock = local.hideZeroStock;
      dirty = true;
    }
    if (
      (__storePrefsMemory.showPriceTable !== true && __storePrefsMemory.showPriceTable !== false) &&
      (local.showPriceTable === true || local.showPriceTable === false)
    ) {
      patch.showPriceTable = local.showPriceTable;
      dirty = true;
    }
    if (
      (__storePrefsMemory.priceTableCollapsed !== true &&
        __storePrefsMemory.priceTableCollapsed !== false) &&
      (local.priceTableCollapsed === true || local.priceTableCollapsed === false)
    ) {
      patch.priceTableCollapsed = local.priceTableCollapsed;
      dirty = true;
    }
    if (!__storePrefsMemory.storeView && local.storeView) {
      patch.storeView = local.storeView === 'table' ? VIEW_LIST : local.storeView;
      dirty = true;
    }
    if (!__storePrefsMemory.storeSection && local.storeSection) {
      patch.storeSection = local.storeSection;
      dirty = true;
    }
    if (dirty) {
      writePrefs(patch);
    }
  }

  function normalizeStoreSection(section) {
    if (section === SECTION_SERVICIOS || section === SECTION_PRODUCTOS) return section;
    return SECTION_TIENDA;
  }

  function normalizeStoreView(view) {
    if (view === VIEW_LIST) return VIEW_LIST;
    if (view === VIEW_COMPACT) return VIEW_COMPACT;
    if (view === 'table') return VIEW_LIST;
    if (view === VIEW_TEXT) return VIEW_TEXT;
    if (view === VIEW_6) return VIEW_6;
    return VIEW_GRID;
  }

  function applyProductFiltersDeferred() {
    window.requestAnimationFrame(function () {
      if (typeof window.storeFrontApplyProductFilters === 'function') {
        window.storeFrontApplyProductFilters();
      }
    });
  }

  window.storeFrontReadPrefs = readPrefs;
  window.storeFrontWritePrefs = writePrefs;
  window.storeFrontGetHideZeroStock = function () {
    return !!readPrefs().hideZeroStock;
  };
  window.storeFrontGetShowPriceTable = function () {
    return !!readPrefs().showPriceTable;
  };
  window.storeFrontGetPriceTableCollapsed = function () {
    return !!readPrefs().priceTableCollapsed;
  };
  window.storeFrontGetStoreView = function () {
    return normalizeStoreView(readPrefs().storeView);
  };
  window.storeFrontGetSection = function () {
    return normalizeStoreSection(readPrefs().storeSection);
  };

  window.storeFrontApplySection = function () {
    const section = window.storeFrontGetSection();
    if (document.body) document.body.setAttribute('data-store-section', section);
    document.querySelectorAll('.store-section-tab').forEach(function (btn) {
      const on = btn.getAttribute('data-store-section') === section;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  };

  function bindStoreSectionTabs() {
    document.querySelectorAll('.store-section-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const next = normalizeStoreSection(btn.getAttribute('data-store-section'));
        writePrefs({ storeSection: next });
        window.storeFrontApplySection();
      });
    });
  }

  window.storeFrontApplyStoreView = function () {
    const wrap = document.getElementById('storeProductsWrap');
    if (!wrap) return;
    const view = window.storeFrontGetStoreView();
    wrap.classList.remove(
      'store-products-wrap--view-grid',
      'store-products-wrap--view-list',
      'store-products-wrap--view-compact',
      'store-products-wrap--view-text',
      'store-products-wrap--view-view6'
    );
    wrap.classList.add('store-products-wrap--view-' + view);

    const fullTableWrap = document.getElementById('storeCatalogFullTableWrap');
    if (fullTableWrap) {
      const isView6 = view === VIEW_6;
      fullTableWrap.hidden = !isView6;
      fullTableWrap.setAttribute('aria-hidden', isView6 ? 'false' : 'true');
    }

    document.body.classList.toggle('store-front-active-view-text', view === VIEW_TEXT);
    document.body.classList.toggle('store-front-active-view-view6', view === VIEW_6);

    if (typeof window.storeFrontApplyPriceTablePanel === 'function') {
      window.storeFrontApplyPriceTablePanel();
    }

    applyProductFiltersDeferred();
  };

  window.storeFrontApplyPriceTablePanel = function () {
    const panel = document.getElementById('storePriceTablePanel');
    if (!panel) return;
    const show =
      typeof window.storeFrontGetShowPriceTable === 'function' &&
      window.storeFrontGetShowPriceTable();
    const collapsed =
      typeof window.storeFrontGetPriceTableCollapsed === 'function' &&
      window.storeFrontGetPriceTableCollapsed();
    panel.classList.toggle('is-visible', show);
    panel.hidden = !show;
    panel.setAttribute('aria-hidden', show ? 'false' : 'true');
    panel.classList.toggle('is-collapsed', show && collapsed);
    const body = document.getElementById('storePriceTableBody');
    const toggleBtn = document.getElementById('storePriceTableToggleBtn');
    if (body) {
      body.hidden = show && collapsed;
    }
    if (toggleBtn) {
      const expanded = show && !collapsed;
      toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      toggleBtn.title = expanded ? 'Contraer tabla' : 'Expandir tabla';
      toggleBtn.setAttribute(
        'aria-label',
        expanded ? 'Contraer tabla de precios' : 'Expandir tabla de precios'
      );
      const icon = toggleBtn.querySelector('i');
      if (icon) {
        icon.className = expanded ? 'fas fa-chevron-up' : 'fas fa-chevron-down';
      }
    }
  };

  function bindPriceTableCollapseToggle() {
    const toggleBtn = document.getElementById('storePriceTableToggleBtn');
    if (!toggleBtn || toggleBtn.dataset.storePriceTableToggleBound === '1') return;
    toggleBtn.dataset.storePriceTableToggleBound = '1';
    toggleBtn.addEventListener('click', function () {
      const collapsed = !window.storeFrontGetPriceTableCollapsed();
      writePrefs({ priceTableCollapsed: collapsed });
      window.storeFrontApplyPriceTablePanel();
    });
  }

  function syncConfigControlsFromPrefs() {
    const hideZeroCheckbox = document.getElementById('storeConfigHideZeroStock');
    const showPriceTableCheckbox = document.getElementById('storeConfigShowPriceTable');
    const view = window.storeFrontGetStoreView();

    if (hideZeroCheckbox) {
      hideZeroCheckbox.checked = window.storeFrontGetHideZeroStock();
    }
    if (showPriceTableCheckbox) {
      showPriceTableCheckbox.disabled = false;
      showPriceTableCheckbox.checked = window.storeFrontGetShowPriceTable();
    }

    document.querySelectorAll('input[name="storeConfigView"]').forEach(function (radio) {
      radio.checked = radio.value === view;
    });
  }

  function bindStoreConfigModal() {
    const btnOpen = document.getElementById('btnStoreConfiguracion');
    const modal = document.getElementById('storeConfigModal');
    if (!btnOpen || !modal) return;

    const closeBtn = document.getElementById('closeStoreConfigModalBtn');
    const hideZeroCheckbox = document.getElementById('storeConfigHideZeroStock');
    const showPriceTableCheckbox = document.getElementById('storeConfigShowPriceTable');
    const viewRadios = document.querySelectorAll('input[name="storeConfigView"]');

    function openModal() {
      syncConfigControlsFromPrefs();
      modal.classList.remove('modal-hidden');
      document.body.classList.add('store-config-modal-open');
    }

    function closeModal() {
      modal.classList.add('modal-hidden');
      document.body.classList.remove('store-config-modal-open');
    }

    function onOutsideClick(e) {
      if (e.target === modal) closeModal();
    }

    btnOpen.addEventListener('click', function () {
      openModal();
      window.setTimeout(function () {
        modal.addEventListener('mousedown', onOutsideClick);
      }, 0);
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        modal.removeEventListener('mousedown', onOutsideClick);
        closeModal();
      });
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modal.classList.contains('modal-hidden')) {
        modal.removeEventListener('mousedown', onOutsideClick);
        closeModal();
      }
    });

    document.querySelectorAll('#storeConfigModal button[data-desc]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        const desc = btn.getAttribute('data-desc') || '';
        const descModal = document.getElementById('descModal');
        const descModalText = document.getElementById('descModalText');
        if (!descModal || !descModalText || !desc) return;
        descModalText.textContent = desc;
        descModal.classList.remove('modal-hidden');
      });
    });

    if (hideZeroCheckbox) {
      hideZeroCheckbox.addEventListener('change', function () {
        writePrefs({ hideZeroStock: hideZeroCheckbox.checked });
        applyProductFiltersDeferred();
      });
    }

    if (showPriceTableCheckbox) {
      showPriceTableCheckbox.addEventListener('change', function () {
        writePrefs({ showPriceTable: showPriceTableCheckbox.checked });
        window.storeFrontApplyPriceTablePanel();
        applyProductFiltersDeferred();
      });
    }

    viewRadios.forEach(function (radio) {
      radio.addEventListener('change', function () {
        if (!radio.checked || radio.disabled) return;
        const nextView = normalizeStoreView(radio.value);
        writePrefs({ storeView: nextView });
        window.storeFrontApplyStoreView();
        syncConfigControlsFromPrefs();
      });
    });
  }

  if (typeof window !== 'undefined' && !window._storeFrontPrefsPageHook) {
    window._storeFrontPrefsPageHook = true;
    window.addEventListener('pagehide', function () {
      if (__storePrefsSaveTimer) {
        window.clearTimeout(__storePrefsSaveTimer);
        __storePrefsSaveTimer = null;
      }
      void flushServerSave();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'hidden') return;
      if (__storePrefsSaveTimer) {
        window.clearTimeout(__storePrefsSaveTimer);
        __storePrefsSaveTimer = null;
      }
      void flushServerSave();
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    if (canPersistServer()) {
      bootstrapFromDom();
      migrateLocalStorageToServerOnce();
    }
    migrateLegacyPrefs();
    window.storeFrontApplySection();
    bindStoreSectionTabs();
    window.storeFrontApplyStoreView();
    window.storeFrontApplyPriceTablePanel();
    bindPriceTableCollapseToggle();
    syncConfigControlsFromPrefs();
    bindStoreConfigModal();
    applyProductFiltersDeferred();
  });
})();
