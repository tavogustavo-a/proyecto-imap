document.addEventListener('DOMContentLoaded', function() {
  const searchInput = document.getElementById('searchStoreInput');
  const productCards = document.querySelectorAll('.card.product-texture-bg');
  var pendingReservationProductIds = Object.create(null);

  /* Avisos in-app: evita window.alert (Chrome ofrece "no volver a preguntar" y bloquea avisos). */
  function ensureStoreAlertModal() {
    var existing = document.getElementById('storeAlertModal');
    if (existing) return existing;
    var wrap = document.createElement('div');
    wrap.id = 'storeAlertModal';
    wrap.className = 'store-alert-modal modal-hidden';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML =
      '<div class="store-alert-modal__backdrop" data-store-alert-close="1"></div>' +
      '<div class="store-alert-modal__dialog" role="dialog" aria-modal="true" aria-labelledby="storeAlertModalTitle">' +
      '<h4 class="store-alert-modal__title" id="storeAlertModalTitle">Aviso</h4>' +
      '<p class="store-alert-modal__message" id="storeAlertModalMessage"></p>' +
      '<div class="store-alert-modal__actions">' +
      '<button type="button" class="store-alert-modal__ok" id="storeAlertModalOk">Aceptar</button>' +
      '</div></div>';
    document.body.appendChild(wrap);
    function closeStoreAlert() {
      wrap.classList.add('modal-hidden');
      wrap.setAttribute('aria-hidden', 'true');
    }
    wrap.addEventListener('click', function (ev) {
      if (ev.target && ev.target.getAttribute('data-store-alert-close') === '1') closeStoreAlert();
    });
    var okBtn = document.getElementById('storeAlertModalOk');
    if (okBtn) okBtn.addEventListener('click', closeStoreAlert);
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !wrap.classList.contains('modal-hidden')) closeStoreAlert();
    });
    return wrap;
  }

  function showStoreAlert(message) {
    var wrap = ensureStoreAlertModal();
    var msgEl = document.getElementById('storeAlertModalMessage');
    var text = String(message == null ? '' : message);
    if (msgEl) {
      msgEl.textContent = '';
      text.split(/\n+/).forEach(function (line, idx) {
        if (idx > 0) msgEl.appendChild(document.createElement('br'));
        msgEl.appendChild(document.createTextNode(line));
      });
    }
    wrap.classList.remove('modal-hidden');
    wrap.setAttribute('aria-hidden', 'false');
    var okBtn = document.getElementById('storeAlertModalOk');
    if (okBtn) {
      try {
        okBtn.focus();
      } catch (_e) {}
    }
  }

  function alert(message) {
    showStoreAlert(message);
  }

  function ensureStoreConfirmModal() {
    var existing = document.getElementById('storeConfirmModal');
    if (existing) return existing;
    var wrap = document.createElement('div');
    wrap.id = 'storeConfirmModal';
    wrap.className = 'store-alert-modal modal-hidden';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML =
      '<div class="store-alert-modal__backdrop" data-store-confirm-close="1"></div>' +
      '<div class="store-alert-modal__dialog" role="dialog" aria-modal="true" aria-labelledby="storeConfirmModalTitle">' +
      '<h4 class="store-alert-modal__title" id="storeConfirmModalTitle">Confirmar compra</h4>' +
      '<p class="store-alert-modal__message" id="storeConfirmModalMessage"></p>' +
      '<div class="store-alert-modal__actions store-alert-modal__actions--confirm">' +
      '<button type="button" class="store-alert-modal__cancel" id="storeConfirmModalCancel">Cancelar</button>' +
      '<button type="button" class="store-alert-modal__ok" id="storeConfirmModalOk">Confirmar pago</button>' +
      '</div></div>';
    document.body.appendChild(wrap);
    return wrap;
  }

  function showStoreConfirm(message) {
    return new Promise(function (resolve) {
      var wrap = ensureStoreConfirmModal();
      var msgEl = document.getElementById('storeConfirmModalMessage');
      var text = String(message == null ? '' : message);
      if (msgEl) {
        msgEl.textContent = '';
        text.split(/\n+/).forEach(function (line, idx) {
          if (idx > 0) msgEl.appendChild(document.createElement('br'));
          msgEl.appendChild(document.createTextNode(line));
        });
      }
      var finished = false;
      function finish(ok) {
        if (finished) return;
        finished = true;
        wrap.classList.add('modal-hidden');
        wrap.setAttribute('aria-hidden', 'true');
        wrap.removeEventListener('click', onBackdrop);
        document.removeEventListener('keydown', onKey);
        resolve(!!ok);
      }
      function onBackdrop(ev) {
        if (ev.target && ev.target.getAttribute('data-store-confirm-close') === '1') {
          finish(false);
        }
      }
      function onKey(ev) {
        if (ev.key === 'Escape' && !wrap.classList.contains('modal-hidden')) {
          finish(false);
        }
      }
      var cancelBtn = document.getElementById('storeConfirmModalCancel');
      var okBtn = document.getElementById('storeConfirmModalOk');
      if (cancelBtn) {
        cancelBtn.onclick = function () {
          finish(false);
        };
      }
      if (okBtn) {
        okBtn.onclick = function () {
          finish(true);
        };
      }
      wrap.addEventListener('click', onBackdrop);
      document.addEventListener('keydown', onKey);
      wrap.classList.remove('modal-hidden');
      wrap.setAttribute('aria-hidden', 'false');
      if (okBtn) {
        try {
          okBtn.focus();
        } catch (_e) {}
      }
    });
  }

  function buildPagoConfirmMessage(totalCop, totalUsd) {
    var parts = [];
    if (totalCop > 0) parts.push('$' + formatCatalogMoneyAmount(totalCop) + ' ' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP'));
    if (totalUsd > 0) parts.push('$' + formatCatalogMoneyAmount(totalUsd) + ' USD');
    var totalTxt = parts.length ? parts.join(' + ') : '$0';
    var nItems = 0;
    carritoPago.forEach(function (p) {
      var q = parseInt(p.cantidad, 10);
      if (!Number.isFinite(q) || q < 1) q = 1;
      nItems += q;
    });
    var itemsTxt = nItems === 1 ? '1 unidad' : nItems + ' unidades';
    var names = [];
    carritoPago.forEach(function (p) {
      var nm = String(p.nombre || p.name || 'Producto').trim();
      if (nm && names.indexOf(nm) === -1) names.push(nm);
    });
    var detail =
      names.length === 1
        ? names[0]
        : names.length > 1
          ? names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : '')
          : itemsTxt;
    return (
      '¿Confirmas el pago de ' +
      totalTxt +
      '?\n\n' +
      detail +
      ' (' +
      itemsTxt +
      ').\nSe descontará de tu saldo.'
    );
  }

  function resolveProductPurchaseShell(fromEl) {
    if (!fromEl) return null;
    const card = fromEl.closest('.card.product-texture-bg.product-card');
    if (card) {
      return {
        root: card,
        id: function () {
          return parseInt(card.getAttribute('data-id'), 10);
        },
        name: function () {
          const nameEl = card.querySelector('.product-name');
          return nameEl ? nameEl.textContent.trim() : '';
        },
        input: function () {
          return card.querySelector('.input-cantidad-licencia');
        },
        priceCop: function () {
          return parseFloat(card.getAttribute('data-price-cop')) || 0;
        },
        priceUsd: function () {
          return parseFloat(card.getAttribute('data-price-usd')) || 0;
        },
        img: function () {
          return card.getAttribute('data-img') || '';
        },
      };
    }
    const row = fromEl.closest('#storeCatalogFullTable .store-products-table__row[data-product-id]');
    if (row) {
      return {
        root: row,
        id: function () {
          return parseInt(row.getAttribute('data-product-id'), 10);
        },
        name: function () {
          const nameEl = row.querySelector('.store-products-table__name');
          return nameEl ? nameEl.textContent.trim() : '';
        },
        input: function () {
          return row.querySelector('.input-cantidad-licencia');
        },
        priceCop: function () {
          return parseFloat(row.getAttribute('data-price-cop')) || 0;
        },
        priceUsd: function () {
          return parseFloat(row.getAttribute('data-price-usd')) || 0;
        },
        img: function () {
          return row.getAttribute('data-img') || '';
        },
      };
    }
    return null;
  }

  function catalogTableRowHasNoStock(row) {
    if (!row) return false;
    if (String(row.getAttribute('data-renew-customer-account') || '') === '1') return false;
    const raw = row.getAttribute('data-stock');
    if (raw !== null && raw !== '') {
      return (parseInt(raw, 10) || 0) <= 0;
    }
    return row.classList.contains('store-products-table__row--no-stock');
  }

  function setFilteredRowVisible(row, visible) {
    row.classList.toggle('store-front-product--hidden', !visible);
    if (visible) {
      row.removeAttribute('hidden');
      row.removeAttribute('aria-hidden');
    } else {
      row.setAttribute('hidden', '');
      row.setAttribute('aria-hidden', 'true');
    }
  }

  function parseStockFromBadge(badge) {
    if (!badge) return null;
    const text = (badge.textContent || '').trim();
    const m = /(\d+)\s*existencias/i.exec(text);
    if (m) return parseInt(m[1], 10) || 0;
    const raw = badge.getAttribute('data-initial-stock');
    if (raw !== null && raw !== '') {
      return Math.max(0, parseInt(raw, 10) || 0);
    }
    return null;
  }

  function parseStockFromCard(card) {
    if (!card) return null;
    const rawStock = card.getAttribute('data-stock');
    if (rawStock !== null && rawStock !== '') {
      return Math.max(0, parseInt(rawStock, 10) || 0);
    }
    const badge = card.querySelector('.product-stock-info[data-product-id]');
    return parseStockFromBadge(badge);
  }

  function rowSearchName(row) {
    const fromAttr = row.getAttribute('data-search-name');
    if (fromAttr) return fromAttr.trim().toLowerCase();
    const nameCell = row.querySelector('.store-products-table__name');
    return nameCell ? nameCell.textContent.trim().toLowerCase() : '';
  }

  function cardHasNoStock(card) {
    if (!card) return false;
    if (productShellAllowsRenewCustomerAccount(card)) return false;
    const stock = parseStockFromCard(card);
    if (stock !== null) return stock <= 0;
    if (card.classList.contains('store-front-product-card--no-stock')) return true;
    return false;
  }

  function setCatalogCardFilteredVisible(card, visible) {
    card.classList.toggle('store-front-product--hidden', !visible);
    if (visible) {
      card.removeAttribute('hidden');
      card.removeAttribute('aria-hidden');
    } else {
      card.setAttribute('hidden', '');
      card.setAttribute('aria-hidden', 'true');
    }
  }

  function applyProductFilters(term, hideZero) {
    document.querySelectorAll('.card.product-texture-bg.product-card').forEach(function (card) {
      const nameEl = card.querySelector('.product-name');
      const name = nameEl ? nameEl.textContent.trim().toLowerCase() : '';
      const searchAttr = card.getAttribute('data-search-name');
      const haystack = searchAttr ? searchAttr.trim().toLowerCase() : name;
      const matchesSearch = !term || haystack.includes(term);
      let matchesStock = true;
      if (hideZero && cardHasNoStock(card)) {
        matchesStock = false;
      }
      setCatalogCardFilteredVisible(card, matchesSearch && matchesStock);
    });

    document.querySelectorAll('#storeCatalogFullTable .store-products-table__row[data-product-id]').forEach(function (row) {
      const matchesSearch = !term || rowSearchName(row).includes(term);
      let matchesStock = true;
      if (hideZero && catalogTableRowHasNoStock(row)) {
        matchesStock = false;
      }
      setFilteredRowVisible(row, matchesSearch && matchesStock);
    });

    document.querySelectorAll('#storePriceTablePanel .store-products-table__row[data-product-id]').forEach(function (row) {
      const matchesSearch = !term || rowSearchName(row).includes(term);
      setFilteredRowVisible(row, matchesSearch);
    });

  }

  window.storeFrontApplyProductFilters = function () {
    const term = searchInput ? searchInput.value.trim().toLowerCase() : '';
    const hideZero =
      typeof window.storeFrontGetHideZeroStock === 'function' &&
      window.storeFrontGetHideZeroStock();
    applyProductFilters(term, hideZero);
  };

  if (searchInput && productCards.length) {
    function filterProducts() {
      window.storeFrontApplyProductFilters();
    }
    window.storeFrontFilterProducts = filterProducts;
    searchInput.addEventListener('input', filterProducts);
    
    // Event listener para la 'x' nativa de limpiar
    searchInput.addEventListener('search', function() {
      // Se activa cuando se usa la 'x' nativa para limpiar
      filterProducts();
    });
    
    // Inicial
    filterProducts();
  } else if (productCards.length) {
    function filterProductsNoSearch() {
      window.storeFrontApplyProductFilters();
    }
    window.storeFrontFilterProducts = filterProductsNoSearch;
    filterProductsNoSearch();
  }

  // Cantidad — tarjetas y filas vista 6
  document.querySelectorAll('.card.product-texture-bg.product-card, #storeCatalogFullTable .store-products-table__row').forEach(function (root) {
    const input = root.querySelector('.input-cantidad-licencia');
    const btnSumar = root.querySelector('.btn-sumar');
    const btnRestar = root.querySelector('.btn-restar');
    if (input && btnSumar && btnRestar) {
      btnSumar.addEventListener('click', function() {
        const shell = resolveProductPurchaseShell(btnSumar);
        if (!shell) return;
        const pid = shell.id();
        const root = shell.root;
        const stock = getSellableStockForProduct(pid);
        const reserveMode =
          root && typeof productShellIsReserveMode === 'function' && productShellIsReserveMode(root);
        let cur = parseInt(input.value, 10) || 1;
        if (reserveMode) {
          if (cur >= 500) {
            alert('Cantidad máxima 500 por reserva.');
            return;
          }
          cur++;
          input.value = String(cur);
          return;
        }
        if (stock !== null && cur >= stock) {
          if (stock <= 0) {
            alert('No hay existencias disponibles para este producto.');
          } else {
            alert(
              'Solo puedes pedir hasta ' + stock + ' unidad(es) (inventario disponible).'
            );
          }
          return;
        }
        cur++;
        input.value = String(cur);
      });
      btnRestar.addEventListener('click', function() {
        const shell = resolveProductPurchaseShell(btnRestar);
        if (!shell) return;
        decrementarProductoDesdeShell(shell);
      });
    }
  });

  // --- Tienda pública ---
  // const carrito = {}; no se usa, todo se basa en carritoPago
  
  // Variables globales para cupones
  let cuponAplicado = null;
  let descuentoCupon = 0;

  // Existencias en casi tiempo real: SSE (/stock/stream) con fallback a polling (/stock/rev).
  // Sin conexión mientras la pestaña está oculta.
  let stockSseHandle = null;
  let stockPollInterval = null;
  let stockLastRev = null;
  const STOCK_SSE_URL = '/tienda/api/products/stock/stream';
  const STOCK_REV_POLL_MS = 1200;
  /** @type {Record<string, number>} snapshot completo desde /tienda/api/products/stock */
  let stockByProductId = {};
  /** Tras una respuesta de /stock, cualquier producto sin fila ya no está a la venta (se trata como 0). */
  let stockPollLoadedOnce = false;

  // Catálogo visible (Ver en tienda / descuentos): SSE (sin polling continuo).
  // Fallback a poll lento solo si EventSource no está disponible / falla.
  let catalogLastRev = null;
  let catalogSseHandle = null;
  let catalogPollTimer = null;
  const CATALOG_SSE_URL = '/tienda/api/user/store-catalog/stream';
  const CATALOG_POLL_FALLBACK_MS = 12000;
  const CATALOG_API_URL = '/tienda/api/user/store-catalog';

  function formatCatalogMoneyAmount(n) {
    var v = Number(n);
    if (!Number.isFinite(v)) v = 0;
    v = Math.round(v * 100) / 100;
    if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
    return String(v);
  }

  function applyCatalogProductPrices(productId, priceCop, priceUsd) {
    var id = String(productId);
    var card = document.querySelector('.card.product-card[data-id="' + id + '"]');
    if (card) {
      if (priceCop != null) card.setAttribute('data-price-cop', String(priceCop));
      if (priceUsd != null) card.setAttribute('data-price-usd', String(priceUsd));
      var usdEl = card.querySelector('.product-price-usd');
      if (usdEl && priceUsd != null && TIPO_PRECIO !== 'cop') {
        usdEl.textContent = '$' + formatCatalogMoneyAmount(priceUsd) + ' USD';
      }
      var copEl = card.querySelector('.product-price-cop');
      if (copEl && priceCop != null && TIPO_PRECIO === 'cop') {
        copEl.textContent = '$' + formatCatalogMoneyAmount(priceCop) + ' ' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP');
      }
    }
    document
      .querySelectorAll(
        '.store-catalog-full-table tr[data-id="' +
          id +
          '"], .store-catalog-full-table tr[data-product-id="' +
          id +
          '"], #storeProductsTable tr[data-product-id="' +
          id +
          '"]'
      )
      .forEach(function (row) {
        if (priceCop != null) row.setAttribute('data-price-cop', String(priceCop));
        if (priceUsd != null) row.setAttribute('data-price-usd', String(priceUsd));
        var cells = row.querySelectorAll('.store-products-table__price');
        if (cells.length >= 2) {
          if (priceCop != null) {
            cells[0].textContent = '$' + formatCatalogMoneyAmount(priceCop) + ' ' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP');
          }
          if (priceUsd != null) {
            cells[1].textContent = '$' + formatCatalogMoneyAmount(priceUsd) + ' USD';
          }
        } else if (cells.length === 1) {
          if (TIPO_PRECIO === 'cop' && priceCop != null) {
            cells[0].textContent = '$' + formatCatalogMoneyAmount(priceCop) + ' ' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP');
          } else if (priceUsd != null) {
            cells[0].textContent = '$' + formatCatalogMoneyAmount(priceUsd) + ' USD';
          }
        }
      });
  }

  function syncStoreCatalogVisibility(snapshot) {
    if (!snapshot || !snapshot.success) return;
    if (snapshot.is_admin) {
      catalogLastRev = snapshot.catalog_revision != null ? String(snapshot.catalog_revision) : catalogLastRev;
      return;
    }
    var ids = Array.isArray(snapshot.product_ids) ? snapshot.product_ids : [];
    var allowed = {};
    ids.forEach(function (pid) {
      allowed[String(pid)] = true;
    });
    var productsMap = snapshot.products && typeof snapshot.products === 'object' ? snapshot.products : {};

    var missingInDom = false;
    ids.forEach(function (pid) {
      var sid = String(pid);
      if (
        !document.querySelector('.card.product-card[data-id="' + sid + '"]') &&
        !document.querySelector(
          '#storeCatalogFullTable tr[data-id="' +
            sid +
            '"], #storeCatalogFullTable tr[data-product-id="' +
            sid +
            '"]'
        )
      ) {
        // Producto recién habilitado que no está en el HTML → recargar.
        missingInDom = true;
      }
    });
    if (missingInDom && catalogLastRev != null) {
      window.location.reload();
      return;
    }

    document.querySelectorAll('.card.product-card[data-id]').forEach(function (card) {
      var sid = String(card.getAttribute('data-id') || '');
      var show = !!allowed[sid];
      card.classList.toggle('d-none', !show);
      card.hidden = !show;
      if (show && productsMap[sid]) {
        applyCatalogProductPrices(
          sid,
          productsMap[sid].price_cop,
          productsMap[sid].price_usd
        );
      }
    });

    document
      .querySelectorAll(
        '#storeCatalogFullTable tr[data-id], #storeCatalogFullTable tr[data-product-id], #storeProductsTable tr[data-product-id]'
      )
      .forEach(function (row) {
        var sid = String(
          row.getAttribute('data-id') || row.getAttribute('data-product-id') || ''
        );
        if (!sid) return;
        var show = !!allowed[sid];
        row.classList.toggle('d-none', !show);
        row.hidden = !show;
        if (show && productsMap[sid]) {
          applyCatalogProductPrices(
            sid,
            productsMap[sid].price_cop,
            productsMap[sid].price_usd
          );
        }
      });

    // Quitar del carrito lo no permitido y actualizar precios del catálogo.
    if (Array.isArray(carritoPago) && carritoPago.length) {
      var before = carritoPago.length;
      var cartChanged = false;
      carritoPago = carritoPago.filter(function (item) {
        return item && allowed[String(item.id)];
      });
      if (carritoPago.length !== before) cartChanged = true;
      carritoPago.forEach(function (item) {
        if (!item) return;
        var sid = String(item.id);
        var snap = productsMap[sid];
        if (!snap) return;
        var pricing = pricingForUserCurrency(snap.price_cop, snap.price_usd);
        if (
          Number(item.precio_unitario) !== Number(pricing.precio_unitario) ||
          String(item.moneda || '').toUpperCase() !== String(pricing.moneda || '').toUpperCase()
        ) {
          item.precio_unitario = pricing.precio_unitario;
          item.moneda = pricing.moneda;
          cartChanged = true;
        }
      });
      if (cartChanged) {
        try {
          localStorage.setItem('carritoPago', JSON.stringify(carritoPago));
        } catch (_eLs) {}
        if (typeof validarCuponAutomatico === 'function' && cuponAplicado) {
          validarCuponAutomatico();
        }
        if (typeof renderResumenPago === 'function') renderResumenPago();
        if (typeof renderizarCarrito === 'function') renderizarCarrito();
      }
    }

    catalogLastRev =
      snapshot.catalog_revision != null ? String(snapshot.catalog_revision) : catalogLastRev;
  }

  function fetchStoreCatalogSnapshot() {
    var req =
      window.StoreFetchJson && window.StoreFetchJson.fetch
        ? window.StoreFetchJson.fetch(CATALOG_API_URL)
        : fetch(CATALOG_API_URL, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
          }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
          });
    return req
      .then(function (data) {
        if (!data || !data.success) return null;
        var nextRev =
          data.catalog_revision != null ? String(data.catalog_revision) : '';
        if (catalogLastRev == null) {
          // Primera lectura: alinear sin recargar.
          syncStoreCatalogVisibility(data);
          return data;
        }
        if (nextRev !== String(catalogLastRev)) {
          syncStoreCatalogVisibility(data);
        }
        return data;
      })
      .catch(function () {
        return null;
      });
  }

  function onCatalogSseMessage(data) {
    if (!data || data.type !== 'catalog' || !data.success) return;
    syncStoreCatalogVisibility(data);
  }

  function startStoreCatalogPollFallback() {
    if (catalogPollTimer) return;
    fetchStoreCatalogSnapshot();
    catalogPollTimer = window.setInterval(function () {
      if (document.visibilityState === 'hidden') return;
      fetchStoreCatalogSnapshot();
    }, CATALOG_POLL_FALLBACK_MS);
  }

  function stopStoreCatalogPollFallback() {
    if (catalogPollTimer) {
      clearInterval(catalogPollTimer);
      catalogPollTimer = null;
    }
  }

  function startStoreCatalogRealtime() {
    if (document.visibilityState !== 'visible') {
      stopStoreCatalogRealtime();
      return;
    }
    stopStoreCatalogRealtime();
    if (
      typeof window.StoreSseRealtime !== 'undefined' &&
      typeof window.StoreSseRealtime.connectOrFallback === 'function'
    ) {
      catalogSseHandle = window.StoreSseRealtime.connectOrFallback(
        CATALOG_SSE_URL,
        onCatalogSseMessage,
        startStoreCatalogPollFallback
      );
    } else {
      startStoreCatalogPollFallback();
    }
  }

  function stopStoreCatalogRealtime() {
    if (catalogSseHandle) {
      catalogSseHandle.close();
      catalogSseHandle = null;
    }
    stopStoreCatalogPollFallback();
  }

  /** Actualiza texto y color de «N existencias» en la tarjeta. */
  function applyStockBadgeVisual(stockElement, count) {
    if (!stockElement) return;
    const n = Math.max(0, parseInt(count, 10) || 0);
    stockElement.textContent = n + ' existencias';
    stockElement.classList.toggle('product-stock-info--zero', n <= 0);
  }

  function applyTableRowStockVisual(productId, count) {
    const n = Math.max(0, parseInt(count, 10) || 0);
    document.querySelectorAll('.store-products-table__row[data-product-id="' + productId + '"]').forEach(function (row) {
      const renewCustomer = row.getAttribute('data-renew-customer-account') === '1';
      row.setAttribute('data-stock', String(n));
      if (!renewCustomer) {
        row.classList.toggle('store-products-table__row--no-stock', n <= 0);
      }
      const stockEl = row.querySelector('.product-stock-info[data-product-id]');
      if (stockEl) {
        applyStockBadgeVisual(stockEl, n);
      }
    });
    const card = document.querySelector('.card.product-card[data-id="' + productId + '"]');
    if (card) {
      card.setAttribute('data-stock', String(n));
      card.classList.toggle('store-front-product-card--zero-stock', n <= 0);
      if (card.getAttribute('data-renew-customer-account') !== '1') {
        card.classList.toggle('store-front-product-card--no-stock', n <= 0);
      }
    }
  }

  function syncAllProductStockBadgesFromDom() {
    document.querySelectorAll('.product-stock-info[data-product-id]').forEach(function (el) {
      const raw = el.getAttribute('data-initial-stock');
      let n = raw !== null && raw !== '' ? parseInt(raw, 10) : NaN;
      if (!Number.isFinite(n)) {
        const pid = el.getAttribute('data-product-id');
        const fromDom = pid ? parseStockNumFromBadge(pid) : null;
        n = fromDom !== null ? fromDom : 0;
      }
      applyStockBadgeVisual(el, n);
      const pid = el.getAttribute('data-product-id');
      if (pid) applyTableRowStockVisual(pid, n);
    });
  }

  function hydrateProductStockFromSSR() {
    let any = false;
    document.querySelectorAll('.product-stock-info[data-product-id]').forEach(function (el) {
      const sid = String(el.getAttribute('data-product-id') || '');
      if (!sid) return;
      const raw = el.getAttribute('data-initial-stock');
      if (raw === null || raw === '') return;
      const n = Math.max(0, parseInt(raw, 10) || 0);
      stockByProductId[sid] = n;
      any = true;
    });
    if (any) {
      stockPollLoadedOnce = true;
    }
  }

  /** Lee el número desde el texto de la tarjeta ("N existencias"). */
  function parseStockNumFromBadge(productId) {
    const el = document.querySelector('.product-stock-info[data-product-id="' + productId + '"]');
    if (!el) return null;
    const m = /^\s*(\d+)\s*existencias/i.exec((el.textContent || '').trim());
    return m ? parseInt(m[1], 10) : null;
  }

  /** Stock vendible público conocido por id numérico. null = aún sin dato suficiente (antes del primer GET /stock). */
  function getSellableStockForProduct(productIdNum) {
    const k = String(productIdNum);
    if (Object.prototype.hasOwnProperty.call(stockByProductId, k)) {
      const n = Number(stockByProductId[k]);
      return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    }
    const fromDom = parseStockNumFromBadge(k);
    if (fromDom !== null) return Math.max(0, fromDom);
    if (stockPollLoadedOnce) return 0;
    return null;
  }

  let stockClampNotifyTimer = null;
  const pendingStockMsgs = [];

  function flushStockNotifications() {
    if (pendingStockMsgs.length === 0) return;
    alert(pendingStockMsgs.join('\n\n'));
    pendingStockMsgs.length = 0;
  }

  function queueStockMessage(msg) {
    if (!msg || pendingStockMsgs.includes(msg)) return;
    pendingStockMsgs.push(msg);
    if (stockClampNotifyTimer) clearTimeout(stockClampNotifyTimer);
    stockClampNotifyTimer = setTimeout(function () {
      stockClampNotifyTimer = null;
      flushStockNotifications();
    }, 550);
  }

  function syncCartToInventory(opts) {
    opts = opts || {};
    const suppressAlerts = !!opts.suppressAlerts;
    const msgs = [];
    let touched = false;

    carritoPago = carritoPago.filter(function (item) {
      if (item.es_renovacion || item.es_renovar_cuenta_cliente) {
        return true;
      }
      let qty = parseInt(item.cantidad, 10);
      if (isNaN(qty) || qty < 1) qty = 1;
      const avail = getSellableStockForProduct(item.id);

      if (avail === null) {
        item.cantidad = qty;
        return true;
      }
      if (avail <= 0) {
        msgs.push('«' + item.nombre + '» ya no tiene existencias y se quitó del carrito.');
        touched = true;
        return false;
      }
      if (qty > avail) {
        item.cantidad = avail;
        msgs.push(
          'La cantidad de «' + item.nombre + '» se ajustó al inventario disponible: ' + avail + ' unidad(es).'
        );
        touched = true;
      } else {
        item.cantidad = qty;
      }
      return true;
    });

    if (msgs.length) {
      cuponAplicado = null;
      descuentoCupon = 0;
      if (!suppressAlerts) {
        msgs.forEach(function (m) {
          queueStockMessage(m);
        });
      }
    }

    if (touched) {
      ocultarCuponAplicado();
      actualizarDescuento();
      renderResumenPago();
      renderizarCarrito();
    }
  }

  function capPurchaseQuantityInput(rootEl, preferredMax) {
    if (!rootEl) return;
    const input = rootEl.querySelector('.input-cantidad-licencia');
    if (!input) return;
    const idRaw = rootEl.getAttribute('data-id') || rootEl.getAttribute('data-product-id');
    const pid = parseInt(idRaw, 10);
    let maxVal = preferredMax != null ? preferredMax : getSellableStockForProduct(pid);
    const reserveMode =
      typeof productShellIsReserveMode === 'function' && productShellIsReserveMode(rootEl);
    if (reserveMode) {
      input.removeAttribute('max');
      let v = parseInt(input.value, 10) || 1;
      if (v < 1) v = 1;
      if (v > 500) v = 500;
      input.value = String(v);
      return;
    }
    if (maxVal === null) return;
    let v = parseInt(input.value, 10) || 1;
    if (maxVal <= 0) {
      input.setAttribute('max', '1');
      if (v > 1) input.value = '1';
      return;
    }
    if (v < 1) v = 1;
    if (v > maxVal) v = maxVal;
    input.setAttribute('max', String(maxVal));
    input.value = String(v);
  }

  function capCardQuantityInput(card, preferredMax) {
    capPurchaseQuantityInput(card, preferredMax);
  }

  function capAllPurchaseQuantityInputs(productId, preferredMax) {
    document.querySelectorAll('.card.product-card[data-id="' + productId + '"]').forEach(function (card) {
      capPurchaseQuantityInput(card, preferredMax);
    });
    document.querySelectorAll('#storeCatalogFullTable .store-products-table__row[data-product-id="' + productId + '"]').forEach(function (row) {
      capPurchaseQuantityInput(row, preferredMax);
    });
  }

  function applyStockPayload(data) {
    if (!data || !data.success || !data.stock || typeof data.stock !== 'object') return false;
    stockPollLoadedOnce = true;
    stockByProductId = {};
    Object.keys(data.stock).forEach(function (productId) {
      const n = Math.max(0, parseInt(data.stock[productId], 10) || 0);
      stockByProductId[String(productId)] = n;
    });
    /** Toda tarjeta con badge debe verse actualizada (evita «Cargando existencias» si falta alguna id en JSON). */
    document.querySelectorAll('.product-stock-info[data-product-id]').forEach(function (stockElement) {
      const key = String(stockElement.getAttribute('data-product-id') || '');
      if (!key) return;
      if (!Object.prototype.hasOwnProperty.call(stockByProductId, key)) {
        stockByProductId[key] = 0;
      }
      applyStockBadgeVisual(stockElement, stockByProductId[key]);
      applyTableRowStockVisual(key, stockByProductId[key]);
    });
    syncCartToInventory();
    document.querySelectorAll('.card.product-texture-bg, #storeCatalogFullTable .store-products-table__row[data-product-id]').forEach(function (root) {
      const pidRaw = root.getAttribute('data-id') || root.getAttribute('data-product-id');
      const pid = parseInt(pidRaw, 10);
      if (!pid) return;
      capPurchaseQuantityInput(root, getSellableStockForProduct(pid));
    });
    if (typeof window.storeFrontFilterProducts === 'function') {
      window.storeFrontFilterProducts();
    }
    syncAllProductReserveUi();
    return true;
  }

  function markStockLoadFailedBriefly() {
    document.querySelectorAll('.product-stock-info[data-product-id]').forEach(function (el) {
      if ((el.textContent || '').indexOf('Cargando existencias') !== -1) {
        el.textContent = 'Sin datos · reintentando…';
      }
    });
  }

  async function fetchFullProductsStock() {
    try {
      const response = await fetch('/tienda/api/products/stock', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        markStockLoadFailedBriefly();
        return;
      }
      const data = await response.json();
      if (!applyStockPayload(data)) {
        markStockLoadFailedBriefly();
      }
    } catch (error) {
      console.error('Error al actualizar stock:', error);
      markStockLoadFailedBriefly();
    }
  }

  async function pollProductsStockRev() {
    if (document.visibilityState !== 'visible') return;
    try {
      const response = await fetch('/tienda/api/products/stock/rev', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        markStockLoadFailedBriefly();
        return;
      }
      const data = await response.json();
      if (!data || !data.success || data.stock_rev == null) return;
      const nextRev = String(data.stock_rev);
      if (stockLastRev !== null && nextRev === stockLastRev) return;
      stockLastRev = nextRev;
      await fetchFullProductsStock();
    } catch (error) {
      console.error('Error al revisar stock:', error);
      markStockLoadFailedBriefly();
    }
  }

  function onStockSseMessage(data) {
    if (!data || data.type !== 'stock' || !data.success) return;
    if (data.stock_rev != null) {
      stockLastRev = String(data.stock_rev);
    }
    if (!applyStockPayload(data)) {
      markStockLoadFailedBriefly();
    }
  }

  function stopStockPollFallback() {
    if (stockPollInterval) {
      clearInterval(stockPollInterval);
      stockPollInterval = null;
    }
  }

  function startStockPollFallback() {
    if (stockPollInterval) return;
    void pollProductsStockRev();
    stockPollInterval = setInterval(pollProductsStockRev, STOCK_REV_POLL_MS);
  }

  function stopStockRealtime() {
    if (stockSseHandle) {
      stockSseHandle.close();
      stockSseHandle = null;
    }
    stopStockPollFallback();
  }

  function startStockRealtime() {
    if (!document.querySelector('.product-stock-info')) return;
    if (document.visibilityState !== 'visible') {
      stopStockRealtime();
      return;
    }

    stopStockRealtime();

    if (typeof window.StoreSseRealtime !== 'undefined' && typeof window.StoreSseRealtime.connectOrFallback === 'function') {
      stockSseHandle = window.StoreSseRealtime.connectOrFallback(
        STOCK_SSE_URL,
        onStockSseMessage,
        startStockPollFallback
      );
    } else {
      startStockPollFallback();
    }
  }

  // Función para obtener el token CSRF
  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf_token"]');
    return meta ? meta.getAttribute('content') : '';
  }

  function getRenovacionApiUrls() {
    const modal = document.getElementById('renovacionModal');
    const buscar = (modal && modal.getAttribute('data-buscar-url')) || '/tienda/api/renovacion/buscar';
    const base = buscar.replace(/\/buscar\/?$/, '');
    return {
      reservar:
        (modal && modal.getAttribute('data-reservar-url')) || base + '/reservar',
      liberar: (modal && modal.getAttribute('data-liberar-url')) || base + '/liberar',
    };
  }

  function recolectarIdsRenovacionCarrito() {
    const ids = [];
    carritoPago.forEach(function (p) {
      if (p.es_renovacion && p.renovacion_account_ids) {
        p.renovacion_account_ids.forEach(function (id) {
          const n = parseInt(id, 10);
          if (n && ids.indexOf(n) === -1) ids.push(n);
        });
      }
    });
    return ids;
  }

  function quitarCuentasRenovacionDelCarrito(perdidas) {
    if (!perdidas || !perdidas.length) return;
    const removeIds = perdidas
      .map(function (p) {
        return parseInt(p.account_id, 10);
      })
      .filter(function (n) {
        return !!n;
      });
    if (!removeIds.length) return;
    liberarCuentasRenovacion(removeIds);
    carritoPago.forEach(function (line) {
      if (!line.es_renovacion || !line.renovacion_account_ids) return;
      const keepIds = [];
      const keepEmails = [];
      line.renovacion_account_ids.forEach(function (aid, idx) {
        if (removeIds.indexOf(aid) === -1) {
          keepIds.push(aid);
          keepEmails.push(
            line.renovacion_emails && line.renovacion_emails[idx]
              ? line.renovacion_emails[idx]
              : ''
          );
        }
      });
      line.renovacion_account_ids = keepIds;
      line.renovacion_emails = keepEmails;
      line.cantidad = keepIds.length;
    });
    carritoPago = carritoPago.filter(function (p) {
      return !(
        p.es_renovacion &&
        (!p.renovacion_account_ids || !p.renovacion_account_ids.length)
      );
    });
    actualizarDescuento();
    renderResumenPago();
    renderizarCarrito();
  }

  function manejarErrorPagoRenovacion(data) {
    if (data && data.renovacion_perdidas && data.renovacion_perdidas.length) {
      quitarCuentasRenovacionDelCarrito(data.renovacion_perdidas);
      alert(
        data.error ||
          'Una o más cuentas de renovación ya fueron vendidas y se quitaron del carrito.'
      );
      return true;
    }
    return false;
  }

  function reservarCuentasRenovacion(accountIds) {
    const urls = getRenovacionApiUrls();
    return fetch(urls.reservar, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRFToken': getCsrfToken(),
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ account_ids: accountIds }),
    }).then(function (r) {
      return r.json();
    });
  }

  function liberarCuentasRenovacion(accountIds) {
    if (!accountIds || !accountIds.length) return Promise.resolve();
    const urls = getRenovacionApiUrls();
    return fetch(urls.liberar, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRFToken': getCsrfToken(),
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ account_ids: accountIds }),
    }).catch(function () {});
  }

  function sincronizarReservasRenovacionCarrito() {
    const ids = recolectarIdsRenovacionCarrito();
    if (!ids.length) {
      startRenewalCartRealtime();
      return Promise.resolve();
    }
    return reservarCuentasRenovacion(ids).then(function (data) {
      if (data && data.failed && data.failed.length) {
        quitarCuentasRenovacionDelCarrito(data.failed);
      }
      startRenewalCartRealtime();
    });
  }

  // Reservas de renovación en carrito: SSE con fallback a poll (/carrito-reservas/rev).
  var renewalCartSseHandle = null;
  var renewalCartPollInterval = null;
  var renewalCartLastRev = null;
  var renewalCartActiveStreamUrl = null;
  var renewalCartReserveBusy = false;
  var RENEWAL_CART_SSE_BASE = '/tienda/api/renovacion/carrito-reservas/stream';
  var RENEWAL_CART_REV_BASE = '/tienda/api/renovacion/carrito-reservas/rev';
  var RENEWAL_CART_POLL_MS = 1500;

  function buildRenewalCartWatchUrl(base) {
    var ids = recolectarIdsRenovacionCarrito();
    if (!ids.length) return null;
    return base + '?account_ids=' + encodeURIComponent(ids.join(','));
  }

  function persistCarritoLocal() {
    try {
      localStorage.setItem('carritoPago', JSON.stringify(carritoPago));
    } catch (_e) {}
  }

  function notifyRenewalCartLost(lost, silent) {
    if (!lost || !lost.length) return;
    quitarCuentasRenovacionDelCarrito(lost);
    persistCarritoLocal();
    if (silent) return;
    var emails = lost
      .map(function (f) {
        return f.email || f.account_id;
      })
      .join(', ');
    alert(
      'Una o más cuentas de renovación ya no están disponibles' +
        (emails ? ' (' + emails + ')' : '') +
        ' y se quitaron del carrito.'
    );
  }

  function handleRenewalCartWatchPayload(data) {
    if (!data || !data.success) return;
    var rev = data.renewal_rev != null ? String(data.renewal_rev) : null;
    var isInitial = renewalCartLastRev === null;
    if (rev !== null && rev === renewalCartLastRev) return;
    if (rev !== null) renewalCartLastRev = rev;

    var lost = data.lost || [];
    var needsRenew = data.needs_renew || [];

    if (needsRenew.length && !renewalCartReserveBusy) {
      renewalCartReserveBusy = true;
      reservarCuentasRenovacion(needsRenew)
        .then(function (reserveData) {
          renewalCartReserveBusy = false;
          if (reserveData && reserveData.failed && reserveData.failed.length) {
            notifyRenewalCartLost(reserveData.failed, isInitial);
          }
        })
        .catch(function () {
          renewalCartReserveBusy = false;
        });
    }

    if (lost.length) {
      notifyRenewalCartLost(lost, isInitial);
    }
  }

  function onRenewalCartSseMessage(data) {
    if (!data || data.type !== 'renewal_cart') return;
    handleRenewalCartWatchPayload(data);
  }

  function pollRenewalCartRev() {
    if (document.visibilityState !== 'visible') return;
    var url = buildRenewalCartWatchUrl(RENEWAL_CART_REV_BASE);
    if (!url) {
      stopRenewalCartRealtime();
      return;
    }
    fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        handleRenewalCartWatchPayload(data);
      })
      .catch(function () {});
  }

  function stopRenewalCartPollFallback() {
    if (renewalCartPollInterval) {
      clearInterval(renewalCartPollInterval);
      renewalCartPollInterval = null;
    }
  }

  function startRenewalCartPollFallback() {
    if (renewalCartPollInterval) return;
    void pollRenewalCartRev();
    renewalCartPollInterval = setInterval(pollRenewalCartRev, RENEWAL_CART_POLL_MS);
  }

  function stopRenewalCartRealtime() {
    if (renewalCartSseHandle) {
      renewalCartSseHandle.close();
      renewalCartSseHandle = null;
    }
    stopRenewalCartPollFallback();
    renewalCartLastRev = null;
    renewalCartActiveStreamUrl = null;
  }

  function startRenewalCartRealtime() {
    var streamUrl = buildRenewalCartWatchUrl(RENEWAL_CART_SSE_BASE);
    if (!streamUrl) {
      stopRenewalCartRealtime();
      return;
    }
    if (document.visibilityState !== 'visible') {
      stopRenewalCartRealtime();
      return;
    }
    if (
      streamUrl === renewalCartActiveStreamUrl &&
      (renewalCartSseHandle || renewalCartPollInterval)
    ) {
      return;
    }
    stopRenewalCartRealtime();
    renewalCartActiveStreamUrl = streamUrl;

    if (
      typeof window.StoreSseRealtime !== 'undefined' &&
      typeof window.StoreSseRealtime.connectOrFallback === 'function'
    ) {
      renewalCartSseHandle = window.StoreSseRealtime.connectOrFallback(
        streamUrl,
        onRenewalCartSseMessage,
        startRenewalCartPollFallback
      );
      if (!renewalCartSseHandle) {
        startRenewalCartPollFallback();
      }
    } else {
      startRenewalCartPollFallback();
    }
  }

  function serializarProductosPago() {
    return carritoPago.map(function (p) {
      const row = {
        id: p.id,
        cantidad: p.cantidad,
        precio_unitario: p.precio_unitario,
        moneda: p.moneda,
        nombre: p.nombre,
      };
      if (p.es_renovacion && p.renovacion_account_ids && p.renovacion_account_ids.length) {
        row.es_renovacion = true;
        row.renovacion_account_ids = p.renovacion_account_ids.slice();
      }
      if (p.es_renovar_cuenta_cliente) {
        row.es_renovar_cuenta_cliente = true;
        row.customer_credential = p.customer_credential || '';
        row.customer_email = p.customer_email || '';
        row.customer_password = p.customer_password || '';
      }
      return row;
    });
  }

  function cerrarModalPagoExito() {
    const m = document.getElementById('pagoExitoModal');
    const btnCopiar = document.getElementById('btnPagoExitoCopiarTodo');
    if (m) m.classList.add('modal-hidden');
    if (btnCopiar) {
      btnCopiar.classList.remove('copiado');
      btnCopiar.innerHTML = '<i class="fas fa-copy"></i> Copiar';
    }
  }

  function tiendaEscapeHtmlParaModal(str) {
    if (str == null || str === undefined) return '';
    const d = document.createElement('div');
    d.textContent = String(str);
    return d.innerHTML;
  }

  /** Para valores dentro de atributos HTML (src, title…): escapa también comillas. */
  function tiendaEscapeAttr(str) {
    return tiendaEscapeHtmlParaModal(str).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function tiendaEmailEsCredencialInterna(email) {
    const e = String(email || '').toLowerCase().trim();
    return e.endsWith('@store.internal') || /^inv\.l\d+\./i.test(e);
  }

  /** Contraseña vacía o placeholder (p. ej. «.» del inventario) no se muestra tras el correo. */
  function tiendaPasswordParaMostrar(pw) {
    const p = String(pw || '').trim();
    if (!p || p === '—' || p === '-' || p === '.') return '';
    return p;
  }

  /** Texto legible por fila para el cliente (sin mostrar IDs internos de inventario cuando no aportan). */
  function tiendaLineaEntregaCredencial(cuenta) {
    const em = String(cuenta.email || '').trim();
    const pw = tiendaPasswordParaMostrar(cuenta.password);
    const iden = String(cuenta.identifier || '').trim();
    if (tiendaEmailEsCredencialInterna(em)) {
      const main = pw || iden;
      return main ? main : '(credencial incompleta; revisa historial)';
    }
    if (em && pw) return em + ' · ' + pw;
    if (em) return em;
    if (pw) return pw;
    if (iden) return iden;
    return '—';
  }

  function normalizeLicenseClipboardText(raw) {
    return String(raw || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(function (line) {
        return line.replace(/\s+$/g, '');
      })
      .filter(function (line) {
        return line.length > 0;
      })
      .join('\n');
  }

  function tiendaConstruirTextoPlanoEntregaPorProductos(agr) {
    const blocks = [];
    Object.keys(agr).forEach(function (producto) {
      let b = '── ' + producto + ' ──\n';
      agr[producto].forEach(function (cuenta) {
        b += tiendaLineaEntregaCredencial(cuenta) + '\n';
      });
      blocks.push(b.replace(/\n+$/, ''));
    });
    return blocks.join('\n').trim();
  }

  /** @param {{ producto:string, email:string, password:string }[]} cuentasRaw */
  function tiendaAbrirModalPagoExito(cuentasRaw) {
    const modal = document.getElementById('pagoExitoModal');
    const intro = document.getElementById('pagoExitoIntro');
    const listRoot = document.getElementById('pagoExitoCredList');
    const buf = document.getElementById('pagoExitoClipboardBuffer');
    const btnCopiar = document.getElementById('btnPagoExitoCopiarTodo');
    if (!modal || !intro || !listRoot || !buf) return;
    if (!cuentasRaw || cuentasRaw.length === 0) {
      alert('¡Pago realizado con éxito!');
      return;
    }
    const agr = {};
    cuentasRaw.forEach(function (c) {
      const prod = String(c.producto || 'Producto').trim() || 'Producto';
      if (!agr[prod]) agr[prod] = [];
      agr[prod].push(c);
    });
    intro.textContent = '';
    let html = '';
    Object.keys(agr).forEach(function (prod) {
      html += '<div class="pago-exito-prod">' + tiendaEscapeHtmlParaModal(prod) + '</div>';
      agr[prod].forEach(function (cuenta) {
        html +=
          '<div class="pago-exito-line">' +
          tiendaEscapeHtmlParaModal(
            cuenta.es_renovar_cuenta_cliente && cuenta.mensaje
              ? cuenta.mensaje
              : tiendaLineaEntregaCredencial(cuenta)
          ) +
          '</div>';
      });
    });
    listRoot.innerHTML = html;
    buf.value = tiendaConstruirTextoPlanoEntregaPorProductos(agr);

    const btnCerrarX = document.getElementById('closePagoExitoModalBtn');
    if (btnCerrarX) btnCerrarX.onclick = cerrarModalPagoExito;
    /* Cierre solo con la X: no cerrar al pulsar el fondo (seguridad de credenciales). */

    if (btnCopiar) {
      btnCopiar.onclick = function () {
        const txt = normalizeLicenseClipboardText(buf.value);
        if (!txt) return;
        const okFeedback = function () {
          btnCopiar.classList.add('copiado');
          btnCopiar.innerHTML = '<i class="fas fa-check"></i> ¡Copiado!';
          window.setTimeout(function () {
            btnCopiar.classList.remove('copiado');
            btnCopiar.innerHTML = '<i class="fas fa-copy"></i> Copiar';
          }, 2200);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(okFeedback).catch(function () {
            buf.style.position = 'fixed';
            buf.style.left = '0';
            buf.style.top = '0';
            buf.style.opacity = '0';
            buf.focus();
            buf.select();
            try {
              document.execCommand('copy');
              okFeedback();
            } catch (e2) {
              alert('No se pudo copiar automáticamente. Selecciona el texto en el mensaje.');
            }
            buf.blur();
            buf.style.position = 'absolute';
            buf.style.left = '-9999px';
          });
        } else {
          buf.style.position = 'fixed';
          buf.style.left = '0';
          buf.style.top = '0';
          buf.style.opacity = '0';
          buf.focus();
          buf.select();
          try {
            document.execCommand('copy');
            okFeedback();
          } catch (e3) {
            alert('No se pudo copiar. Revisa el historial de compras.');
          }
          buf.blur();
          buf.style.position = 'absolute';
          buf.style.left = '-9999px';
        }
      };
    }

    modal.classList.remove('modal-hidden');
  }

  function actualizarCarritoContador() {
    const total = carritoPago.reduce((acc, item) => acc + item.cantidad, 0);
    const contador = document.getElementById('carritoContador');
    if (total > 0) {
      contador.textContent = total;
      contador.style.display = '';
    } else {
      contador.textContent = '0';
      contador.style.display = 'none';
    }
  }

  function renderizarCarrito() {
    const lista = document.getElementById('carritoListaProductos');
    const vacioMsg = document.getElementById('carritoVacioMsg');
    if (!lista) return;
    lista.innerHTML = '';
    let total = 0;
    if (carritoPago.length === 0) {
      if (vacioMsg) vacioMsg.style.display = '';
      return;
    }
    if (vacioMsg) vacioMsg.style.display = 'none';
    carritoPago.forEach(producto => {
      const div = document.createElement('div');
      div.className = 'carrito-producto-item';
      
      // Calcular precio total del producto
      const precioTotal = producto.cantidad * producto.precio_unitario;
      const esRen = producto.es_renovacion ? '1' : '0';
      const esRenCuenta = producto.es_renovar_cuenta_cliente ? '1' : '0';
      const lineUid = producto.line_uid ? String(producto.line_uid) : '';
      const cantidadBtns =
        producto.es_renovacion || producto.es_renovar_cuenta_cliente
        ? '<span class="carrito-cantidad-num">' + producto.cantidad + '</span>'
        : '<button class="btn-carrito-menos" data-id="' +
          producto.id +
          '" data-es-renovacion="0">-</button>' +
          '<span class="carrito-cantidad-num">' +
          producto.cantidad +
          '</span>' +
          '<button class="btn-carrito-mas" data-id="' +
          producto.id +
          '" data-es-renovacion="0">+</button>';

      const logoBadge = producto.es_renovacion
        ? '<span class="renovacion-logo-badge" title="Renovación"><i class="fas fa-sync-alt"></i></span>'
        : producto.es_renovar_cuenta_cliente
          ? '<span class="renovacion-logo-badge renovacion-logo-badge--cuenta-cliente" title="Renovar tu cuenta"><i class="fas fa-user-check"></i></span>'
          : '';

      const cuentaClienteSub =
        producto.es_renovar_cuenta_cliente && (producto.customer_credential || producto.customer_email)
          ? '<div class="carrito-cuenta-cliente-email">' +
            tiendaEscapeHtmlParaModal(producto.customer_credential || producto.customer_email) +
            '</div>'
          : '';

      // Nombre/logo escapados: pueden venir de BD o de un carrito manipulado en localStorage.
      div.innerHTML = `
        <button class="btn-eliminar-producto" title="Eliminar producto" data-id="${producto.id}" data-es-renovacion="${esRen}" data-es-renovar-cuenta="${esRenCuenta}" data-line-uid="${lineUid}">×</button>
        <div class="carrito-producto-superior">
          <div class="carrito-producto-logo-wrap">
            <img src="${tiendaEscapeAttr(producto.logo || '')}" alt="logo" class="carrito-producto-logo">
            ${logoBadge}
          </div>
          <span class="carrito-producto-nombre">${tiendaEscapeHtmlParaModal(producto.nombre || '')}</span>
        </div>
        ${cuentaClienteSub}
        <div class="carrito-producto-inferior">
          <div class="carrito-producto-cantidad-btns">
            ${cantidadBtns}
          </div>
          <div class="carrito-producto-precio">
            <div class="carrito-precio-total">$${formatCatalogMoneyAmount(precioTotal)} ${producto.moneda}</div>
            <div class="carrito-precio-unitario">$${formatCatalogMoneyAmount(producto.precio_unitario)} ${producto.moneda} c/u</div>
          </div>
        </div>
      `;
      
      // Mostrar descuento individual si aplica (abajo del producto)
      if (producto.descuento_aplicado && (producto.descuento_cop > 0 || producto.descuento_usd > 0)) {
        const descuentoDiv = document.createElement('div');
        descuentoDiv.className = 'carrito-descuento-individual';
        const discAmt = TIPO_PRECIO === 'cop'
          ? (parseFloat(producto.descuento_cop) || 0)
          : (parseFloat(producto.descuento_usd) || 0);
        const descuentoTexto = discAmt > 0
          ? `-$${discAmt} ${storeUserSaldoCurrencyLabel()}`
          : '';
        descuentoDiv.textContent = descuentoTexto;
        // Agregar el descuento abajo de todo el producto
        div.appendChild(descuentoDiv);
      }
      
      lista.appendChild(div);
      total += producto.cantidad * producto.precio_unitario;
    });
    
    // Insertar campo de cupón antes del total
    const cuponDiv = document.createElement('div');
    cuponDiv.className = 'carrito-cupon-dinamico mt-2';
    
    // Determinar si hay cupón aplicado
    const tieneCupon = cuponAplicado !== null;
    const botonTexto = tieneCupon ? 'Quitar' : 'Aplicar';
    const botonClase = tieneCupon ? 'btn-panel btn-red btn-sm' : 'btn-panel btn-blue btn-sm';
    const inputDisabled = tieneCupon ? 'disabled' : '';
    const inputValue = tieneCupon ? cuponAplicado.nombre : '';
    
    cuponDiv.innerHTML = `
      <div class="d-flex align-items-center gap-1">
        <input type="text" id="cuponInputCarritoDinamico" class="cupon-input-carrito" placeholder="Código cupón" autocomplete="off" value="${inputValue}" ${inputDisabled}>
        <button type="button" id="btnAplicarCuponCarritoDinamico" class="${botonClase}">${botonTexto}</button>
      </div>
      <div id="cuponInfoCarritoDinamico" class="cupon-info-carrito mt-1 ${tieneCupon ? '' : 'd-none'}">
        <span class="cupon-aplicado-carrito">Cupón aplicado: ${tieneCupon ? cuponAplicado.nombre : ''} - $${tieneCupon ? descuentoCupon : 0} ${tieneCupon ? storeUserSaldoCurrencyLabel() : ''}</span>
      </div>
    `;
    lista.appendChild(cuponDiv);

    // Insertar sección de saldo disponible después del cupón
    const saldoDiv = document.createElement('div');
    saldoDiv.className = 'carrito-saldo-dinamico mt-2';
    
    let saldoHtml = '<div class="saldo-info-carrito">';
    saldoHtml += '<span class="saldo-label-carrito">Saldo disponible:</span>';
    saldoHtml += '<div class="saldo-amounts-carrito">';
    saldoHtml += storeFormatUserSaldoHtml();
    saldoHtml += '</div></div>';
    saldoDiv.innerHTML = saldoHtml;
    lista.appendChild(saldoDiv);

    // Event listener para el botón de cupón (aplicar/quitar)
    document.getElementById('btnAplicarCuponCarritoDinamico').addEventListener('click', function() {
      if (cuponAplicado) {
        // Si hay cupón aplicado, quitarlo
        quitarCupon();
      } else {
        // Si no hay cupón, aplicar el código
        const codigo = document.getElementById('cuponInputCarritoDinamico').value.trim();
        aplicarCupon(codigo);
      }
    });

    document.getElementById('cuponInputCarritoDinamico').addEventListener('keypress', function(e) {
      if (e.key === 'Enter') {
        if (cuponAplicado) {
          // Si hay cupón aplicado, quitarlo
          quitarCupon();
        } else {
          // Si no hay cupón, aplicar el código
          const codigo = this.value.trim();
          aplicarCupon(codigo);
        }
      }
    });
    
    // Actualizar descuento si hay cupón aplicado
    actualizarDescuento();
    
    // Mostrar descuento si aplica
    if (cuponAplicado && descuentoCupon > 0) {
      total -= descuentoCupon;
    }

    const totalDiv = document.createElement('div');
    totalDiv.className = 'carrito-total-div';
    totalDiv.innerHTML = `Total: $${formatCatalogMoneyAmount(Math.max(0, total))}`;
    lista.appendChild(totalDiv);
    // Botón procesar pago
    const btnPago = document.createElement('button');
    btnPago.id = 'btnProcesarPagoCarrito';
    btnPago.className = 'btn-panel btn-green mt-2 carrito-btn-pago';
    btnPago.textContent = 'Procesar pago';
    lista.appendChild(btnPago);
    // Fin
    const saldoDivFooter = document.createElement('div');
    saldoDivFooter.className = 'user-saldo-info mt-2 user-saldo-info-center';
    saldoDivFooter.innerHTML = 'Saldo: ' + storeFormatUserSaldoHtml('user-saldo-' + TIPO_PRECIO);
    lista.appendChild(saldoDivFooter);
    btnPago.addEventListener('click', function() {
      if (carritoPago.length === 0) {
        alert('No hay productos seleccionados para procesar el pago.');
        return;
      }

      syncCartToInventory({ suppressAlerts: true });
      if (carritoPago.length === 0) {
        alert('Tu carrito quedó vacío al validar el inventario. Revisa los productos e inténtalo de nuevo.');
        return;
      }
      
      // Calcular total por moneda
      let totalCop = 0;
      let totalUsd = 0;
      carritoPago.forEach(p => {
        if (p.moneda === 'COP') totalCop += p.cantidad * p.precio_unitario;
        if (p.moneda === 'USD') totalUsd += p.cantidad * p.precio_unitario;
      });
      
      // Aplicar descuento del cupón si existe (moneda del usuario)
      if (cuponAplicado && descuentoCupon > 0) {
        if (TIPO_PRECIO === 'cop') {
          totalCop = Math.max(0, totalCop - descuentoCupon);
        } else {
          totalUsd = Math.max(0, totalUsd - descuentoCupon);
        }
      }
      
      const payBalanceErr = storePaymentBalanceError(totalCop, totalUsd);
      if (payBalanceErr) {
        alert(payBalanceErr);
        return;
      }

      showStoreConfirm(buildPagoConfirmMessage(totalCop, totalUsd)).then(function (ok) {
        if (!ok) return;

      btnPago.disabled = true;
      btnPago.textContent = 'Procesando...';
      
      // Incluir información del cupón en la petición
      const pagoData = {
        productos: serializarProductosPago(),
        cupon_aplicado: cuponAplicado ? {
          id: cuponAplicado.id,
          nombre: cuponAplicado.nombre,
          descuento_cop: cuponAplicado.descuento_cop,
          descuento_usd: cuponAplicado.descuento_usd
        } : null
      };
      
      fetch('/tienda/procesar_pago', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': getCsrfToken(),
        },
        body: JSON.stringify(pagoData)
      })
      .then(r => r.json())
      .then(data => {
        btnPago.disabled = false;
        btnPago.textContent = 'Procesar pago';
        if (data.success) {
          SALDO_COP = data.new_saldo_cop;
          SALDO_USD = data.new_saldo_usd;
          updateResumenSaldoDom();
          carritoPago = [];
          cuponAplicado = null;
          descuentoCupon = 0;
          renderResumenPago();
          renderizarCarrito();
          if (data.cuentas_asignadas && data.cuentas_asignadas.length > 0) {
            tiendaAbrirModalPagoExito(data.cuentas_asignadas);
          } else {
            alert('¡Pago realizado con éxito!');
          }
        } else {
          if (!manejarErrorPagoRenovacion(data)) {
            alert(data.error || 'Error al procesar el pago');
          }
        }
      })
      .catch(() => {
        btnPago.disabled = false;
        btnPago.textContent = 'Procesar pago';
        alert('Error de red o servidor.');
      });
      });
    });
    // Eventos para los botones dentro del modal
    lista.querySelectorAll('.btn-carrito-mas').forEach(btn => {
      btn.addEventListener('click', function() {
        const id = parseInt(this.getAttribute('data-id'));
        const prod = carritoPago.find(p => p.id === id);
        if (prod) {
          const stock = getSellableStockForProduct(id);
          if (stock !== null && prod.cantidad >= stock) {
            if (stock <= 0) {
              alert('Este producto ya no tiene existencias.');
            } else {
              alert(
                'Ya tienes la cantidad máxima disponible para este producto (' + stock + ' unidad(es)).'
              );
            }
            return;
          }
          prod.cantidad++;
          // Limpiar descuentos individuales cuando se actualiza la cantidad
          delete prod.descuento_cop;
          delete prod.descuento_usd;
          delete prod.descuento_aplicado;
          
          // Si había un cupón aplicado, quitarlo cuando se actualiza la cantidad
          if (cuponAplicado) {
            cuponAplicado = null;
            descuentoCupon = 0;
            ocultarCuponAplicado();
          }
        }
        actualizarCarritoContador();
        actualizarDescuento();
        renderResumenPago();
        renderizarCarrito();
      });
    });
    lista.querySelectorAll('.btn-carrito-menos').forEach(btn => {
      btn.addEventListener('click', function() {
        const id = parseInt(this.getAttribute('data-id'));
        const prod = carritoPago.find(p => p.id === id);
        if (prod && prod.cantidad > 1) {
          prod.cantidad--;
          // Limpiar descuentos individuales cuando se actualiza la cantidad
          delete prod.descuento_cop;
          delete prod.descuento_usd;
          delete prod.descuento_aplicado;
          
          // Si había un cupón aplicado, quitarlo cuando se actualiza la cantidad
          if (cuponAplicado) {
            cuponAplicado = null;
            descuentoCupon = 0;
            ocultarCuponAplicado();
          }
        } else {
          const esRen = prod && prod.es_renovacion;
          eliminarProductoDelCarrito(id, esRen);
          validarCuponAutomatico();
          return;
        }
        actualizarCarritoContador();
        actualizarDescuento();
        renderResumenPago();
        renderizarCarrito();
        validarCuponAutomatico();
      });
    });
    // Evento para eliminar producto con la X
    lista.querySelectorAll('.btn-eliminar-producto').forEach(btn => {
      btn.addEventListener('click', function() {
        const id = parseInt(this.getAttribute('data-id'), 10);
        const esRen = this.getAttribute('data-es-renovacion') === '1';
        const lineUid = this.getAttribute('data-line-uid') || '';
        if (lineUid) {
          carritoPago = carritoPago.filter(function (p) {
            return String(p.line_uid || '') !== lineUid;
          });
          actualizarDescuento();
          renderResumenPago();
          renderizarCarrito();
          validarCuponAutomatico();
          return;
        }
        eliminarProductoDelCarrito(id, esRen).then(function () {
          validarCuponAutomatico();
        });
      });
    });
    actualizarCarritoContador();
    startRenewalCartRealtime();
  }

  document.querySelectorAll('.btn-anadir-producto-tienda').forEach((btn) => {
    btn.addEventListener('click', function() {
      const shell = resolveProductPurchaseShell(btn);
      if (!shell) return;
      const nombre = shell.name();
      const input = shell.input();
      let cantidadPedida = input ? parseInt(input.value, 10) || 1 : 1;
      let precioCop = shell.priceCop();
      let precioUsd = shell.priceUsd();
      const id = shell.id();
      const img = shell.img();
      const stock = getSellableStockForProduct(id);
      const existe = carritoPago.find(p => p.id === id);
      const yaEnCarrito = existe ? existe.cantidad : 0;

      if (stock !== null) {
        if (stock <= 0) {
          alert('No hay existencias disponibles para «' + nombre + '».');
          capAllPurchaseQuantityInputs(id, stock);
          return;
        }
        const hueco = stock - yaEnCarrito;
        if (hueco <= 0) {
          alert(
            'No puedes sumar más de «' + nombre + '». Inventario disponible: ' +
              stock +
              ' unidad(es); ya llevas ' +
              yaEnCarrito +
              ' en el carrito.'
          );
          capAllPurchaseQuantityInputs(id, stock);
          return;
        }
        if (cantidadPedida > hueco) {
          alert(
            'Solo se pueden añadir ' +
              hueco +
              ' unidad(es) más de «' +
              nombre +
              '» (inventario total: ' +
              stock +
              ').'
          );
          cantidadPedida = hueco;
        }
      }

      if (cantidadPedida < 1) return;

      if (cuponAplicado) {
        cuponAplicado = null;
        descuentoCupon = 0;
        ocultarCuponAplicado();
      }

      if (existe) {
        existe.cantidad += cantidadPedida;
        delete existe.descuento_cop;
        delete existe.descuento_usd;
        delete existe.descuento_aplicado;
      } else {
        var pricingAdd = pricingForUserCurrency(precioCop, precioUsd);
        carritoPago.push({
          id: id,
          nombre: nombre,
          logo: img,
          cantidad: cantidadPedida,
          precio_unitario: pricingAdd.precio_unitario,
          moneda: pricingAdd.moneda,
        });
      }

      capAllPurchaseQuantityInputs(id, stock);
      renderResumenPago();
      renderizarCarrito();
      validarCuponAutomatico();
    });
  });

  // --- Modal migrado ---
  const descModal = document.getElementById('descModal');
  const descModalText = document.getElementById('descModalText');
  const closeDescModalBtn = document.getElementById('closeDescModalBtn');

  // Click en iconos de información / descripción (delegación: también etiquetas dinámicas)
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('.btn-show-desc');
    if (!btn || !descModal || !descModalText) return;
    e.preventDefault();
    e.stopPropagation();
    descModalText.textContent = btn.getAttribute('data-desc') || '';
    descModal.classList.remove('modal-hidden');
    setTimeout(function () {
      descModal.addEventListener('mousedown', closeOnOutsideClick);
    }, 10);
  });

  // Compat: evitar doble handler en elementos ya enlazados al cargar
  document.querySelectorAll('.btn-show-desc').forEach(function (el) {
    el.dataset.descWired = '1';
  });

  // Click en el botón de cerrar
  if (closeDescModalBtn) {
    closeDescModalBtn.addEventListener('click', function() {
      descModal.classList.add('modal-hidden');
      descModal.removeEventListener('mousedown', closeOnOutsideClick);
    });
  }

  // Cerrar al hacer click fuera del contenido
  function closeOnOutsideClick(e) {
    if (e.target === descModal) {
      descModal.classList.add('modal-hidden');
      descModal.removeEventListener('mousedown', closeOnOutsideClick);
    }
  }

  
  const sidebarCarritoTienda = document.getElementById('sidebarCarritoTienda');
  const sidebarCarritoOverlay = document.getElementById('sidebarCarritoOverlay');
  const closeSidebarCarritoBtn = document.getElementById('closeSidebarCarritoBtn');

  document.getElementById('btnCarritoTienda').addEventListener('click', function() {
    sidebarCarritoTienda.classList.remove('sidebar-hidden');
    sidebarCarritoOverlay.classList.remove('sidebar-hidden');
    sidebarCarritoTienda.style.display = 'flex';
    sidebarCarritoOverlay.style.display = 'block';
    renderizarCarrito();
  });

  if (closeSidebarCarritoBtn) {
    closeSidebarCarritoBtn.addEventListener('click', function() {
      sidebarCarritoTienda.classList.add('sidebar-hidden');
      sidebarCarritoOverlay.classList.add('sidebar-hidden');
      sidebarCarritoTienda.style.display = 'none';
      sidebarCarritoOverlay.style.display = 'none';
    });
  }
  if (sidebarCarritoOverlay) {
    sidebarCarritoOverlay.addEventListener('mousedown', function(e) {
      sidebarCarritoTienda.classList.add('sidebar-hidden');
      sidebarCarritoOverlay.classList.add('sidebar-hidden');
      sidebarCarritoTienda.style.display = 'none';
      sidebarCarritoOverlay.style.display = 'none';
    });
  }

  // --- Resumen de pago tipo tarjeta ---

  const resumenPagoLista = document.getElementById('listaResumenPago');
  const saldoTotalGeneral = document.getElementById('saldoTotalGeneral');

  // { id, nombre, logo, cantidad, precio_unitario, moneda }
  let carritoPago = [];
  
  try {
    const guardado = localStorage.getItem('carritoPago');
    if (guardado) {
      carritoPago = JSON.parse(guardado);
      // Limpiar descuentos individuales al cargar desde localStorage
      carritoPago.forEach(producto => {
        delete producto.descuento_cop;
        delete producto.descuento_usd;
        delete producto.descuento_aplicado;
      });
    }
  } catch(e) { carritoPago = []; }

  // Saldo y «puede tener deuda»: deben estar listos antes de syncCart/stock poll (usan renderizarCarrito).
  const saldoDataDiv = document.getElementById('userSaldoData');
  const STORE_VIEW_ONLY =
    !!(saldoDataDiv && saldoDataDiv.getAttribute('data-store-view-only') === '1');
  let SALDO_USD = 0;
  let SALDO_COP = 0;
  let TIPO_PRECIO = 'usd';
  let STORE_TIPO_REVISION = 0;
  let PUEDE_TENER_DEUDA = false;
  let LIMITE_DEUDA_USD = null;
  let LIMITE_DEUDA_COP = null;
  if (saldoDataDiv) {
    TIPO_PRECIO = String(saldoDataDiv.getAttribute('data-tipo-precio') || 'usd')
      .trim()
      .toLowerCase();
    if (TIPO_PRECIO !== 'cop') {
      TIPO_PRECIO = 'usd';
    }
    STORE_TIPO_REVISION =
      parseInt(saldoDataDiv.getAttribute('data-tipo-precio-revision'), 10) || 0;
    SALDO_USD = Number(saldoDataDiv.getAttribute('data-saldo-usd')) || 0;
    SALDO_COP = Number(saldoDataDiv.getAttribute('data-saldo-cop')) || 0;
    const pdEarly = saldoDataDiv.getAttribute('data-puede-tener-deuda');
    PUEDE_TENER_DEUDA = pdEarly === '1' || pdEarly === 'true';
    const limUsdRaw = saldoDataDiv.getAttribute('data-limite-deuda-usd');
    const limCopRaw = saldoDataDiv.getAttribute('data-limite-deuda-cop');
    if (limUsdRaw != null && limUsdRaw !== '') {
      const lu = Number(limUsdRaw);
      if (Number.isFinite(lu) && lu >= 0) LIMITE_DEUDA_USD = lu;
    }
    if (limCopRaw != null && limCopRaw !== '') {
      const lc = Number(limCopRaw);
      if (Number.isFinite(lc) && lc >= 0) LIMITE_DEUDA_COP = lc;
    }
  }

  if (STORE_VIEW_ONLY) {
    carritoPago = [];
    try {
      localStorage.removeItem('carritoPago');
    } catch (_e) {}
  }

  /** Saldo prepago en la moneda del cliente (misma regla que menú y admin). */
  function storeUserSaldoAmount() {
    return TIPO_PRECIO === 'cop' ? SALDO_COP : SALDO_USD;
  }

  function storeUserSaldoCurrencyLabel() {
    return TIPO_PRECIO === 'cop' ? ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP') : 'USD';
  }

  function storeFormatUserSaldoHtml(className) {
    const amt = storeUserSaldoAmount();
    const cur = storeUserSaldoCurrencyLabel();
    const cls = className || (TIPO_PRECIO === 'cop' ? 'saldo-cop-carrito' : 'saldo-usd-carrito');
    // Mismo formato que el resto de la tienda: toLocaleString() sin locale
    // fijo mostraba "1.234,56" o "1,234.56" según el navegador.
    return (
      '<span class="' +
      cls +
      '">$' +
      formatCatalogMoneyAmount(amt) +
      ' ' +
      cur +
      '</span>'
    );
  }

  function storeCartTotalForUserCurrency(totalCop, totalUsd) {
    return TIPO_PRECIO === 'cop' ? totalCop : totalUsd;
  }

  /** Precio/moneda según el tipo de precio del cliente (no preferir COP solo por existir). */
  function pricingForUserCurrency(precioCop, precioUsd) {
    var cop = Number(precioCop);
    var usd = Number(precioUsd);
    if (!Number.isFinite(cop) || cop < 0) cop = 0;
    if (!Number.isFinite(usd) || usd < 0) usd = 0;
    if (TIPO_PRECIO === 'cop') {
      return { precio_unitario: cop, moneda: 'COP' };
    }
    return { precio_unitario: usd, moneda: 'USD' };
  }

  function applyStoreSaldoFromApi(data) {
    if (!data) return;
    if (data.tipo_precio) {
      const tp = String(data.tipo_precio).trim().toUpperCase();
      TIPO_PRECIO = tp === 'COP' ? 'cop' : 'usd';
    }
    if (data.tipo_precio_revision != null) {
      STORE_TIPO_REVISION = parseInt(data.tipo_precio_revision, 10) || 0;
    }
    if (data.saldo_usd != null) {
      SALDO_USD = Number(data.saldo_usd) || 0;
    }
    if (data.saldo_cop != null) {
      SALDO_COP = Number(data.saldo_cop) || 0;
    }
    if (storeTipoPrecioCambioDetectado(STORE_TIPO_REVISION)) {
      vaciarCarritoTiendaPorCambioMoneda({ notify: true });
      return;
    }
    updateResumenSaldoDom();
  }

  function updateResumenSaldoDom() {
    const box = document.getElementById('resumenSaldoAmounts');
    if (box) {
      box.innerHTML = storeFormatUserSaldoHtml(
        TIPO_PRECIO === 'cop' ? 'saldo-cop' : 'saldo-usd'
      );
    }
  }

  function refreshStoreFrontSaldoFromApi() {
    var req =
      window.StoreFetchJson && window.StoreFetchJson.fetch
        ? window.StoreFetchJson.fetch('/tienda/api/user/store-menu-balance')
        : fetch('/tienda/api/user/store-menu-balance', {
            method: 'GET',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
          }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
          });
    return req
      .then(function (data) {
        if (!data || !data.show) return data;
        applyStoreSaldoFromApi(data);
        if (typeof renderizarCarrito === 'function') {
          renderizarCarrito();
        }
        return data;
      })
      .catch(function () {
        return null;
      });
  }

  function storePaymentBalanceError(totalCop, totalUsd) {
    const totalUser = storeCartTotalForUserCurrency(totalCop, totalUsd);
    const saldoUser = storeUserSaldoAmount();
    const cur = storeUserSaldoCurrencyLabel();
    if (!PUEDE_TENER_DEUDA) {
      if (totalUser > saldoUser) {
        return 'No tienes saldo suficiente en ' + cur + ' para procesar el pago.';
      }
      return null;
    }
    return storeDebtLimitExceededMessage(totalCop, totalUsd);
  }

  function storeDebtLimitExceededMessage(totalCop, totalUsd) {
    if (!PUEDE_TENER_DEUDA) return null;
    if (TIPO_PRECIO === 'cop') {
      if (totalCop > 0 && LIMITE_DEUDA_COP != null) {
        if (SALDO_COP - totalCop < -LIMITE_DEUDA_COP) {
          return (
            'Supera tu límite de deuda ' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP') + ' (' +
            Math.floor(LIMITE_DEUDA_COP) +
            '). Ajusta el pedido o recarga saldo.'
          );
        }
      }
      return null;
    }
    if (totalUsd > 0 && LIMITE_DEUDA_USD != null) {
      if (SALDO_USD - totalUsd < -LIMITE_DEUDA_USD) {
        return (
          'Supera tu límite de deuda USD (' +
          LIMITE_DEUDA_USD +
          '). Ajusta el pedido o recarga saldo.'
        );
      }
    }
    return null;
  }

  // Función para renderizar el resumen
  function renderResumenPago() {
    resumenPagoLista.innerHTML = '';
    let total = 0;
    carritoPago.forEach(producto => {
      const item = document.createElement('div');
      item.className = 'resumen-pago-item';

      
      const logoDiv = document.createElement('div');
      logoDiv.className = 'resumen-pago-logo';
      const img = document.createElement('img');
      img.src = producto.logo;
      img.alt = producto.nombre;
      logoDiv.appendChild(img);
      
      if (producto.es_renovacion) {
        const iconRenWrap = document.createElement('span');
        iconRenWrap.className = 'renovacion-logo-badge';
        iconRenWrap.title = 'Renovación';
        iconRenWrap.innerHTML = '<i class="fas fa-sync-alt"></i>';
        logoDiv.appendChild(iconRenWrap);
      }
      
      item.appendChild(logoDiv);

      // Nombre
      const nombreDiv = document.createElement('div');
      nombreDiv.className = 'resumen-pago-nombre';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'resumen-pago-nombre-title';
      titleSpan.textContent = producto.nombre;
      nombreDiv.appendChild(titleSpan);

      if (producto.es_renovacion && producto.renovacion_emails && producto.renovacion_emails.length) {
        const emailsSpan = document.createElement('span');
        emailsSpan.className = 'resumen-pago-nombre-emails';
        emailsSpan.textContent = producto.renovacion_emails.join(', ');
        nombreDiv.appendChild(emailsSpan);
      }
      item.appendChild(nombreDiv);

      const cantidadDiv = document.createElement('div');
      cantidadDiv.className = 'resumen-pago-cantidad';
      const spanCantidad = document.createElement('span');
      spanCantidad.className = 'cantidad';
      spanCantidad.textContent = producto.cantidad;
      if (producto.es_renovacion) {
        spanCantidad.title = 'Renovación';
        cantidadDiv.appendChild(spanCantidad);
      } else {
        const btnRestar = document.createElement('button');
        btnRestar.className = 'btn-restar';
        btnRestar.textContent = '-';
        btnRestar.onclick = function () {
          actualizarCantidad(producto.id, -1, false);
        };
        const btnSumar = document.createElement('button');
        btnSumar.className = 'btn-sumar';
        btnSumar.textContent = '+';
        btnSumar.onclick = function () {
          actualizarCantidad(producto.id, 1, false);
        };
        cantidadDiv.appendChild(btnRestar);
        cantidadDiv.appendChild(spanCantidad);
        cantidadDiv.appendChild(btnSumar);
      }
      item.appendChild(cantidadDiv);

      // Mostrar descuento individual si aplica (arriba del precio)
      if (producto.descuento_aplicado && (producto.descuento_cop > 0 || producto.descuento_usd > 0)) {
        const descuentoDiv = document.createElement('div');
        descuentoDiv.className = 'resumen-descuento-individual';
        const discAmt = TIPO_PRECIO === 'cop'
          ? (parseFloat(producto.descuento_cop) || 0)
          : (parseFloat(producto.descuento_usd) || 0);
        descuentoDiv.textContent = discAmt > 0
          ? `-$${discAmt} ${storeUserSaldoCurrencyLabel()}`
          : '';
        item.appendChild(descuentoDiv);
      }

      // Precio total del producto (abajo del descuento)
      const totalDiv = document.createElement('div');
      totalDiv.className = 'resumen-pago-total';
      const totalProducto = producto.cantidad * producto.precio_unitario;
      totalDiv.textContent = `${formatCatalogMoneyAmount(totalProducto)} ${producto.moneda}`;
      item.appendChild(totalDiv);

      // Botón eliminar (X) - va después del precio y descuento
      const btnEliminar = document.createElement('button');
      btnEliminar.className = 'btn-eliminar-producto';
      btnEliminar.title = 'Eliminar producto';
      btnEliminar.textContent = '×';
      btnEliminar.onclick = function () {
        eliminarProductoDelCarrito(producto.id, producto.es_renovacion);
      };
      item.appendChild(btnEliminar);

      resumenPagoLista.appendChild(item);
      total += totalProducto;
    });

    // Actualizar descuento si hay cupón aplicado
    actualizarDescuento();
    
    // Aplicar descuento al total si hay cupón aplicado
    if (cuponAplicado && descuentoCupon > 0) {
      total = Math.max(0, total - descuentoCupon);
    }

    saldoTotalGeneral.textContent = `$${formatCatalogMoneyAmount(Math.max(0, total))}`;
    actualizarCarritoContador();
    // Guardar en localStorage
    try {
      localStorage.setItem('carritoPago', JSON.stringify(carritoPago));
    } catch(e) {}
  }

  // Función para actualizar cantidad
  function actualizarCantidad(id, delta, esRenovacion) {
    const prod = carritoPago.find(function (p) {
      return p.id === id && !!p.es_renovacion === !!esRenovacion;
    });
    if (!prod) return;
    if (prod.es_renovacion) return;
    if (delta > 0) {
      const stock = getSellableStockForProduct(id);
      if (stock !== null && prod.cantidad >= stock) {
        if (stock <= 0) {
          alert('Este producto ya no tiene existencias.');
        } else {
          alert(
            'Ya alcanzaste el máximo de existencias disponibles (' + stock + ' unidad(es)).'
          );
        }
        return;
      }
    }
    prod.cantidad += delta;
    if (prod.cantidad < 1) {
      carritoPago = carritoPago.filter(function (p) {
        return !(p.id === id && !!p.es_renovacion === !!esRenovacion);
      });
    } else {
      // Limpiar descuentos individuales cuando se actualiza la cantidad
      delete prod.descuento_cop;
      delete prod.descuento_usd;
      delete prod.descuento_aplicado;
    }
    
    // Si había un cupón aplicado, quitarlo cuando se actualiza la cantidad
    if (cuponAplicado) {
      cuponAplicado = null;
      descuentoCupon = 0;
      ocultarCuponAplicado();
    }
    
    actualizarDescuento();
    renderResumenPago();
    renderizarCarrito();
  }

  // Función para añadir producto al carrito (debería llamarse al hacer click en "Añadir")
  function anadirProductoAlCarrito(producto) {
    const existe = carritoPago.find(p => p.id === producto.id);
    if (existe) {
      existe.cantidad += producto.cantidad;
      // Limpiar descuentos individuales cuando se actualiza la cantidad
      delete existe.descuento_cop;
      delete existe.descuento_usd;
      delete existe.descuento_aplicado;
      
      // Si había un cupón aplicado, quitarlo cuando se actualiza la cantidad
      if (cuponAplicado) {
        cuponAplicado = null;
        descuentoCupon = 0;
        ocultarCuponAplicado();
      }
    } else {
      carritoPago.push({ ...producto });
    }
    actualizarDescuento();
    renderResumenPago();
    renderizarCarrito();
  }

  // Quitar 1 unidad del carrito desde tarjeta o fila tabla (botón −).
  function decrementarProductoDesdeShell(shell) {
    if (!shell) return;
    const input = shell.input();
    const id = shell.id();
    if (!input || !id) return;

    const prod = carritoPago.find(function (p) {
      return p.id === id && !p.es_renovacion;
    });

    if (prod) {
      if (prod.cantidad > 1) {
        prod.cantidad--;
        delete prod.descuento_cop;
        delete prod.descuento_usd;
        delete prod.descuento_aplicado;
      } else {
        carritoPago = carritoPago.filter(function (p) {
          return !(p.id === id && !p.es_renovacion);
        });
      }
      if (cuponAplicado) {
        cuponAplicado = null;
        descuentoCupon = 0;
        ocultarCuponAplicado();
      }
      actualizarCarritoContador();
      actualizarDescuento();
      renderResumenPago();
      renderizarCarrito();
      validarCuponAutomatico();
    }

    let cur = parseInt(input.value, 10) || 1;
    if (cur > 1) {
      input.value = String(cur - 1);
    }
    capAllPurchaseQuantityInputs(id, getSellableStockForProduct(id));
  }

  // Función para eliminar producto del carrito
  function eliminarProductoDelCarrito(id, esRenovacion) {
    let idsLiberar = [];
    if (esRenovacion) {
      const line = carritoPago.find(function (p) {
        return p.id === id && p.es_renovacion;
      });
      if (line && line.renovacion_account_ids && line.renovacion_account_ids.length) {
        idsLiberar = line.renovacion_account_ids.slice();
      }
    }
    const quitarDelCarrito = function () {
      carritoPago = carritoPago.filter(function (p) {
        return !(p.id === id && !!p.es_renovacion === !!esRenovacion);
      });
      actualizarDescuento();
      renderResumenPago();
      renderizarCarrito();
    };
    if (idsLiberar.length) {
      return liberarCuentasRenovacion(idsLiberar).then(quitarDelCarrito);
    }
    quitarDelCarrito();
    return Promise.resolve();
  }

  hydrateProductStockFromSSR();
  syncAllProductStockBadgesFromDom();
  syncAllProductReserveUi();
  if (typeof window.storeFrontFilterProducts === 'function') {
    window.storeFrontFilterProducts();
  }
  sincronizarReservasRenovacionCarrito().finally(function () {
    startRenewalCartRealtime();
  });
  document.querySelectorAll('.card.product-texture-bg').forEach(function (card) {
    const pid = parseInt(card.getAttribute('data-id'), 10);
    if (!pid) return;
    capCardQuantityInput(card, getSellableStockForProduct(pid));
  });

  // Inicializar resumen: alinear cantidades guardadas al inventario (SSR / primera carga).
  syncCartToInventory();
  renderResumenPago();

  startStockRealtime();
  document.addEventListener('visibilitychange', function () {
    if (!document.querySelector('.product-stock-info')) return;
    if (document.visibilityState === 'visible') {
      startStockRealtime();
    } else {
      stopStockRealtime();
    }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      startRenewalCartRealtime();
    } else {
      stopRenewalCartRealtime();
    }
  });
  function aplicarCupon(codigoCupon) {
    if (!codigoCupon || codigoCupon.trim() === '') {
      alert('Por favor ingresa un código de cupón válido.');
      return;
    }

    // Obtener productos del carrito
    const productosCarrito = carritoPago.map(p => p.id);
    const totalCarrito = carritoPago.reduce((acc, p) => acc + (p.cantidad * p.precio_unitario), 0);

    // Validar cupón con el backend
    fetch('/tienda/validate_coupon', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': getCsrfToken()
      },
      body: JSON.stringify({
        coupon_code: codigoCupon,
        products: productosCarrito,
        total_amount: totalCarrito
      })
    })
    .then(response => response.json())
    .then(data => {
      if (data.success) {
        // Convertir respuesta del backend al formato esperado
        const cupon = {
          id: data.coupon.id,
          nombre: data.coupon.name,
          descuento_cop: parseFloat(data.coupon.discount_cop) || 0,
          descuento_usd: parseFloat(data.coupon.discount_usd) || 0,
          descripcion: data.coupon.description,
          min_amount: data.coupon.min_amount,
          productos_elegibles: data.eligible_products || [],
          moneda: (data.moneda || TIPO_PRECIO || 'usd').toString().toUpperCase(),
        };
        
        // Aplicar descuentos individuales a cada producto elegible
        if (cupon.productos_elegibles && cupon.productos_elegibles.length > 0) {
          cupon.productos_elegibles.forEach(productoElegible => {
            const productoEnCarrito = carritoPago.find(p => p.id === productoElegible.id);
            if (productoEnCarrito) {
              productoEnCarrito.descuento_cop = parseFloat(productoElegible.discount_cop) || 0;
              productoEnCarrito.descuento_usd = parseFloat(productoElegible.discount_usd) || 0;
              productoEnCarrito.descuento_aplicado = true;
            }
          });
        }
        
        cuponAplicado = cupon;
        actualizarDescuento();
        mostrarCuponAplicado();
        renderResumenPago();
        renderizarCarrito();
      } else {
        alert(data.error || 'Error al validar el cupón.');
      }
    })
    .catch(error => {
      console.error('Error:', error);
      alert('Error de conexión al validar el cupón.');
    });
  }

  function quitarCupon() {
    // Limpiar descuentos individuales de todos los productos
    carritoPago.forEach(producto => {
      delete producto.descuento_cop;
      delete producto.descuento_usd;
      delete producto.descuento_aplicado;
    });
    
    cuponAplicado = null;
    descuentoCupon = 0;
    ocultarCuponAplicado();
    renderResumenPago();
    renderizarCarrito();
  }

  function validarCuponAutomatico() {
    if (!cuponAplicado) return;
    
    // Obtener productos del carrito actual
    const productosCarrito = carritoPago.map(p => p.id);
    const totalCarrito = carritoPago.reduce((acc, p) => acc + (p.cantidad * p.precio_unitario), 0);
    
    // Validar si el cupón sigue siendo válido
    fetch('/tienda/validate_coupon', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': getCsrfToken()
      },
      body: JSON.stringify({
        coupon_code: cuponAplicado.nombre,
        products: productosCarrito,
        total_amount: totalCarrito
      })
    })
    .then(response => response.json())
    .then(data => {
      if (!data.success) {
        // Si el cupón ya no es válido, quitarlo automáticamente
        alert(`El cupón "${cuponAplicado.nombre}" ya no es válido: ${data.error}`);
        quitarCupon();
      } else {
        // Actualizar productos elegibles y descuentos individuales
        if (data.eligible_products && data.eligible_products.length > 0) {
          // Limpiar descuentos anteriores
          carritoPago.forEach(producto => {
            delete producto.descuento_cop;
            delete producto.descuento_usd;
            delete producto.descuento_aplicado;
          });
          
          // Aplicar nuevos descuentos
          data.eligible_products.forEach(productoElegible => {
            const productoEnCarrito = carritoPago.find(p => p.id === productoElegible.id);
            if (productoEnCarrito) {
              productoEnCarrito.descuento_cop = parseFloat(productoElegible.discount_cop) || 0;
              productoEnCarrito.descuento_usd = parseFloat(productoElegible.discount_usd) || 0;
              productoEnCarrito.descuento_aplicado = true;
            }
          });
        }
        
        actualizarDescuento();
        mostrarCuponAplicado();
        renderResumenPago();
        renderizarCarrito();
      }
    })
    .catch(error => {
      console.error('Error validando cupón:', error);
    });
  }

  function actualizarDescuento() {
    if (!cuponAplicado || carritoPago.length === 0) {
      descuentoCupon = 0;
      return;
    }

    // Descuento según moneda del usuario (no preferir COP solo porque exista).
    var useCop = TIPO_PRECIO === 'cop';
    var descuentoTotal = 0;
    
    carritoPago.forEach(function (producto) {
      if (!producto.descuento_aplicado) return;
      var unitDisc = useCop
        ? parseFloat(producto.descuento_cop) || 0
        : parseFloat(producto.descuento_usd) || 0;
      if (unitDisc > 0) {
        descuentoTotal += unitDisc * (parseInt(producto.cantidad, 10) || 1);
      }
    });

    descuentoCupon = Math.round(descuentoTotal * 100) / 100;
  }

  function mostrarCuponAplicado() {
    const cuponInfo = document.getElementById('cuponInfo');
    const cuponAplicadoSpan = cuponInfo?.querySelector('.cupon-aplicado');
    const btnAplicar = document.getElementById('btnAplicarCupon');
    const btnQuitar = document.getElementById('btnQuitarCupon');
    const cuponInput = document.getElementById('cuponInput');
    const monedaLabel = storeUserSaldoCurrencyLabel();

    if (cuponInfo && cuponAplicadoSpan) {
      const descuentoText = `$${descuentoCupon} ${monedaLabel}`;
      cuponAplicadoSpan.textContent = `Cupón aplicado: ${cuponAplicado.nombre} - ${descuentoText}`;
      cuponInfo.style.display = 'block';
    }
    
    if (btnAplicar) btnAplicar.style.display = 'none';
    if (btnQuitar) btnQuitar.style.display = 'inline-block';
    if (cuponInput) {
      cuponInput.disabled = true;
      cuponInput.value = '';
    }

    // Actualizar en el carrito dinámico
    const cuponInfoCarritoDinamico = document.getElementById('cuponInfoCarritoDinamico');
    if (cuponInfoCarritoDinamico) {
      const cuponAplicadoCarritoDinamico = cuponInfoCarritoDinamico.querySelector('.cupon-aplicado-carrito');
      const btnAplicarCarritoDinamico = document.getElementById('btnAplicarCuponCarritoDinamico');
      const btnQuitarCarritoDinamico = document.getElementById('btnQuitarCuponCarritoDinamico');
      const cuponInputCarritoDinamico = document.getElementById('cuponInputCarritoDinamico');

      if (cuponAplicadoCarritoDinamico) {
        const descuentoTextCarrito = `$${descuentoCupon} ${storeUserSaldoCurrencyLabel()}`;
        cuponAplicadoCarritoDinamico.textContent = `Cupón aplicado: ${cuponAplicado.nombre} - ${descuentoTextCarrito}`;
      }
      
      cuponInfoCarritoDinamico.classList.remove('d-none');
      if (btnAplicarCarritoDinamico) btnAplicarCarritoDinamico.style.display = 'none';
      if (btnQuitarCarritoDinamico) btnQuitarCarritoDinamico.style.display = 'inline-block';
      if (cuponInputCarritoDinamico) {
        cuponInputCarritoDinamico.disabled = true;
        cuponInputCarritoDinamico.value = '';
      }
    }
  }

  function ocultarCuponAplicado() {
    const cuponInfo = document.getElementById('cuponInfo');
    const btnAplicar = document.getElementById('btnAplicarCupon');
    const btnQuitar = document.getElementById('btnQuitarCupon');
    const cuponInput = document.getElementById('cuponInput');

    if (cuponInfo) cuponInfo.style.display = 'none';
    if (btnAplicar) btnAplicar.style.display = 'inline-block';
    if (btnQuitar) btnQuitar.style.display = 'none';
    if (cuponInput) cuponInput.disabled = false;

    // Actualizar en el carrito dinámico
    const cuponInfoCarritoDinamico = document.getElementById('cuponInfoCarritoDinamico');
    if (cuponInfoCarritoDinamico) {
      const btnAplicarCarritoDinamico = document.getElementById('btnAplicarCuponCarritoDinamico');
      const btnQuitarCarritoDinamico = document.getElementById('btnQuitarCuponCarritoDinamico');
      const cuponInputCarritoDinamico = document.getElementById('cuponInputCarritoDinamico');

      cuponInfoCarritoDinamico.classList.add('d-none');
      if (btnAplicarCarritoDinamico) btnAplicarCarritoDinamico.style.display = 'inline-block';
      if (btnQuitarCarritoDinamico) btnQuitarCarritoDinamico.style.display = 'none';
      if (cuponInputCarritoDinamico) cuponInputCarritoDinamico.disabled = false;
    }
  }


  const STORE_TIPO_LS_KEY = 'storeLastTipoPrecio';
  const STORE_TIPO_REV_LS_KEY = 'storeLastTipoPrecioRevision';

  function storeMonedaActivaLabel() {
    return storeUserSaldoCurrencyLabel();
  }

  function syncStoreTipoPrecioLocalStorage() {
    try {
      localStorage.setItem(STORE_TIPO_LS_KEY, TIPO_PRECIO);
      localStorage.setItem(STORE_TIPO_REV_LS_KEY, String(STORE_TIPO_REVISION || 0));
    } catch (e) {}
  }

  function storeTipoPrecioCambioDetectado(revisionActual) {
    const rev =
      revisionActual != null ? parseInt(revisionActual, 10) || 0 : STORE_TIPO_REVISION;
    let lastRev = 0;
    let lastTp = '';
    try {
      lastRev = parseInt(localStorage.getItem(STORE_TIPO_REV_LS_KEY), 10) || 0;
      lastTp = String(localStorage.getItem(STORE_TIPO_LS_KEY) || '')
        .trim()
        .toLowerCase();
    } catch (e) {}
    if (rev > 0 && rev !== lastRev) {
      return true;
    }
    if (lastTp && lastTp !== TIPO_PRECIO) {
      return true;
    }
    return false;
  }

  function vaciarCarritoTiendaPorCambioMoneda(options) {
    const opts = options || {};
    const ids = recolectarIdsRenovacionCarrito();
    if (ids.length) {
      liberarCuentasRenovacion(ids);
    }
    carritoPago = [];
    cuponAplicado = null;
    descuentoCupon = 0;
    try {
      localStorage.removeItem('carritoPago');
    } catch (e) {}
    ocultarCuponAplicado();
    actualizarDescuento();
    syncStoreTipoPrecioLocalStorage();
    renderResumenPago();
    renderizarCarrito();
    if (opts.notify) {
      alert(
        'Tu moneda en la tienda cambió (USD/' + ((window.copCurrencyLabel && window.copCurrencyLabel()) || 'COP') + '). Se vació el carrito, el cupón y las reservas de renovación.'
      );
    }
  }

  function filtrarCarritoMonedaActiva() {
    const mon = storeMonedaActivaLabel();
    const idsAntes = recolectarIdsRenovacionCarrito();
    const antes = carritoPago.length;
    carritoPago = carritoPago.filter(function (p) {
      return String(p.moneda || '').toUpperCase() === mon;
    });
    if (carritoPago.length === antes) {
      return;
    }
    cuponAplicado = null;
    descuentoCupon = 0;
    ocultarCuponAplicado();
    const idsDespues = recolectarIdsRenovacionCarrito();
    const liberar = idsAntes.filter(function (id) {
      return idsDespues.indexOf(id) === -1;
    });
    if (liberar.length) {
      liberarCuentasRenovacion(liberar);
    }
  }


  // Event listeners para cupones en resumen
  const btnAplicarCupon = document.getElementById('btnAplicarCupon');
  const btnQuitarCupon = document.getElementById('btnQuitarCupon');
  const cuponInput = document.getElementById('cuponInput');

  if (btnAplicarCupon) {
    btnAplicarCupon.addEventListener('click', function() {
      const codigo = document.getElementById('cuponInput').value.trim();
      aplicarCupon(codigo);
    });
  }

  if (btnQuitarCupon) {
    btnQuitarCupon.addEventListener('click', function() {
      quitarCupon();
    });
  }

  // Permitir aplicar cupón con Enter en el resumen
  if (cuponInput) {
    cuponInput.addEventListener('keypress', function(e) {
      if (e.key === 'Enter') {
        const codigo = this.value.trim();
        aplicarCupon(codigo);
      }
    });
  }

  // Logout: borrar carrito en localStorage
  document.querySelectorAll("a[href$='/logout']").forEach(function(el) {
    el.addEventListener('click', function() {
      try {
        localStorage.removeItem('carritoPago');
        localStorage.removeItem(STORE_TIPO_LS_KEY);
        localStorage.removeItem(STORE_TIPO_REV_LS_KEY);
      } catch(e) {}
    });
  });

  // --- Procesar pago de productos seleccionados ---
  const btnProcesarPago = document.getElementById('btnProcesarPago');
  if (btnProcesarPago) {
    btnProcesarPago.addEventListener('click', function() {
      if (carritoPago.length === 0) {
        alert('No hay productos seleccionados para procesar el pago.');
        return;
      }
      
      // Calcular total por moneda
      let totalCop = 0;
      let totalUsd = 0;
      carritoPago.forEach(p => {
        if (p.moneda === 'COP') totalCop += p.cantidad * p.precio_unitario;
        if (p.moneda === 'USD') totalUsd += p.cantidad * p.precio_unitario;
      });
      
      // Aplicar descuento del cupón si existe (moneda del usuario)
      if (cuponAplicado && descuentoCupon > 0) {
        if (TIPO_PRECIO === 'cop') {
          totalCop = Math.max(0, totalCop - descuentoCupon);
        } else {
          totalUsd = Math.max(0, totalUsd - descuentoCupon);
        }
      }
      
      const payBalanceErr = storePaymentBalanceError(totalCop, totalUsd);
      if (payBalanceErr) {
        alert(payBalanceErr);
        return;
      }

      showStoreConfirm(buildPagoConfirmMessage(totalCop, totalUsd)).then(function (ok) {
        if (!ok) return;

      btnProcesarPago.disabled = true;
      btnProcesarPago.textContent = 'Validando...';

      validateCustomerRenewalCartBeforePay()
        .then(function (renewErr) {
          if (renewErr) {
            btnProcesarPago.disabled = false;
            btnProcesarPago.textContent = 'Procesar pago';
            alert(renewErr);
            return;
          }

      btnProcesarPago.textContent = 'Procesando...';
      
      // Incluir información del cupón en la petición
      const pagoData = {
        productos: serializarProductosPago(),
        cupon_aplicado: cuponAplicado ? {
          id: cuponAplicado.id,
          nombre: cuponAplicado.nombre,
          descuento_cop: cuponAplicado.descuento_cop,
          descuento_usd: cuponAplicado.descuento_usd
        } : null
      };
      
      fetch('/tienda/procesar_pago', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': getCsrfToken(),
        },
        body: JSON.stringify(pagoData)
      })
      .then(r => r.json())
      .then(data => {
        btnProcesarPago.disabled = false;
        btnProcesarPago.textContent = 'Procesar pago';
        if (data.success) {
          SALDO_COP = data.new_saldo_cop;
          SALDO_USD = data.new_saldo_usd;
          updateResumenSaldoDom();
          
          carritoPago = [];
          cuponAplicado = null;
          descuentoCupon = 0;
          renderResumenPago();
          renderizarCarrito();
          
          if (data.cuentas_asignadas && data.cuentas_asignadas.length > 0) {
            tiendaAbrirModalPagoExito(data.cuentas_asignadas);
          } else {
            alert('¡Pago realizado con éxito!');
          }
        } else {
          if (!manejarErrorPagoRenovacion(data)) {
            alert(data.error || 'Error al procesar el pago');
          }
        }
      })
      .catch(() => {
        btnProcesarPago.disabled = false;
        btnProcesarPago.textContent = 'Procesar pago';
        alert('Error de red o servidor.');
      });
        })
        .catch(function () {
          btnProcesarPago.disabled = false;
          btnProcesarPago.textContent = 'Procesar pago';
          alert('Error de conexión al validar el correo.');
        });
      });
    });
  }
  
  // Inicialización al cargar la página
  if (storeTipoPrecioCambioDetectado(STORE_TIPO_REVISION)) {
    vaciarCarritoTiendaPorCambioMoneda({ notify: true });
  } else {
    filtrarCarritoMonedaActiva();
    syncStoreTipoPrecioLocalStorage();
  }
  cuponAplicado = null;
  descuentoCupon = 0;
  ocultarCuponAplicado();
  actualizarDescuento();
  renderResumenPago();
  renderizarCarrito();
  refreshStoreFrontSaldoFromApi();
  startStoreCatalogRealtime();

  window.addEventListener('store-menu-balance-updated', function (ev) {
    applyStoreSaldoFromApi(ev && ev.detail ? ev.detail : null);
    if (typeof renderizarCarrito === 'function') {
      renderizarCarrito();
    }
  });

  window.addEventListener('balance-recharge-realtime', function () {
    refreshStoreFrontSaldoFromApi();
    fetchStoreCatalogSnapshot();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      refreshStoreFrontSaldoFromApi();
      startStoreCatalogRealtime();
      if (
        window.StoreUserNotifications &&
        typeof window.StoreUserNotifications.start === 'function'
      ) {
        window.StoreUserNotifications.start();
      }
    } else {
      stopStoreCatalogRealtime();
      if (
        window.StoreUserNotifications &&
        typeof window.StoreUserNotifications.stop === 'function'
      ) {
        window.StoreUserNotifications.stop();
      }
    }
  });

  document.addEventListener('store-user-notifications-received', function () {
    refreshStoreFrontSaldoFromApi();
    loadPendingProductReservations();
    loadDetailedReservations();
  });

  function productShellIsReserveMode(root) {
    if (!root) return false;
    var pidRaw = root.getAttribute('data-id') || root.getAttribute('data-product-id');
    var pid = parseInt(pidRaw, 10);
    if (!Number.isFinite(pid)) return false;
    var stock = getSellableStockForProduct(pid);
    return productShellAllowsReservation(root) && stock !== null && stock <= 0;
  }

  function postProductStockReservation(pid, quantity) {
    return fetch('/tienda/api/products/' + encodeURIComponent(String(pid)) + '/reservar', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRFToken': getCsrfToken(),
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ quantity: quantity }),
    })
      .then(function (r) {
        return r.json().catch(function () {
          return { success: false };
        });
      });
  }

  function productShellAllowsReservation(root) {
    if (!root) return false;
    return String(root.getAttribute('data-allow-reservation') || '') === '1';
  }

  function productShellAllowsRenewCustomerAccount(root) {
    if (!root) return false;
    return String(root.getAttribute('data-renew-customer-account') || '') === '1';
  }

  function getPendingStockReservationQty(pid) {
    var rows = detailedReservationsCache || [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (
        parseInt(r.product_id, 10) === pid &&
        r.kind === 'stock' &&
        (r.status === 'pending' || r.status === 'awaiting_accept')
      ) {
        return parseInt(r.quantity, 10) || 1;
      }
    }
    return null;
  }

  function syncProductReserveUiForRoot(root) {
    if (!root) return;
    var pidRaw = root.getAttribute('data-id') || root.getAttribute('data-product-id');
    var pid = parseInt(pidRaw, 10);
    if (!Number.isFinite(pid)) return;
    var stock = getSellableStockForProduct(pid);
    var reservable = productShellAllowsReservation(root);
    var renewCustomer = productShellAllowsRenewCustomerAccount(root);
    var qtyRow = root.querySelector('.product-card-qty-add-row, .store-catalog-full-table__buy-row');
    var reserveRow = root.querySelector('.product-stock-reserve-row');
    var renewBlock = root.querySelector('.product-renovar-cuenta-block');
    var addBtn = root.querySelector('.btn-anadir-producto-tienda');
    var resBtn = root.querySelector('.btn-reservar-producto-tienda');
    var qtyInputGroup = qtyRow ? qtyRow.querySelector('.input-group-cantidad') : null;
    var pending = !!pendingReservationProductIds[pid];
    var outOfStock = stock !== null && stock <= 0;
    var showRenewCustomer = renewCustomer;
    var showReserve = reservable && outOfStock;
    if (root.classList && root.classList.contains('card')) {
      root.classList.toggle('store-front-product-card--zero-stock', outOfStock);
    }
    if (qtyRow) {
      qtyRow.style.display = '';
      qtyRow.classList.toggle('product-card-qty-add-row--reserve-only', showReserve && !showRenewCustomer);
      qtyRow.classList.toggle('product-card-qty-add-row--with-reserve', showReserve && showRenewCustomer);
      qtyRow.classList.toggle('product-card-qty-add-row--stock-reserve', showReserve);
    }
    if (qtyInputGroup) {
      qtyInputGroup.style.display = '';
    }
    if (showReserve && pending && qtyInputGroup) {
      var reservedQty = getPendingStockReservationQty(pid);
      var qtyInput = qtyInputGroup.querySelector('.input-cantidad-licencia');
      if (qtyInput && reservedQty != null) {
        qtyInput.value = String(reservedQty);
      }
    }
    if (renewBlock) renewBlock.style.display = showRenewCustomer ? '' : 'none';
    if (addBtn) {
      addBtn.hidden = showReserve || outOfStock;
      addBtn.style.display = showReserve || outOfStock ? 'none' : '';
      addBtn.textContent = 'Añadir';
      addBtn.disabled = false;
      addBtn.classList.remove('btn-anadir-producto-tienda--reserve-mode');
      addBtn.classList.remove('btn-anadir-producto-tienda--reserve-pending');
    }
    if (reserveRow) {
      reserveRow.classList.toggle('product-stock-reserve-row--visible', showReserve);
      reserveRow.toggleAttribute('hidden', !showReserve);
    }
    if (resBtn) {
      resBtn.classList.toggle('btn-reservar-producto-tienda--pending', showReserve && pending);
      if (showReserve) {
        resBtn.removeAttribute('hidden');
        resBtn.disabled = false;
        resBtn.textContent = pending ? 'Actualizar reserva' : 'Reservar';
      } else {
        resBtn.setAttribute('hidden', '');
        resBtn.disabled = false;
        resBtn.textContent = 'Reservar';
      }
    }
  }

  function syncAllProductReserveUi() {
    document
      .querySelectorAll(
        '.card.product-texture-bg.product-card, #storeCatalogFullTable .store-products-table__row[data-product-id]'
      )
      .forEach(syncProductReserveUiForRoot);
  }

  function loadPendingProductReservations() {
    return fetch('/tienda/api/user/product-reservations/pending', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(function (r) {
        return r.json().catch(function () {
          return { success: false };
        });
      })
      .then(function (data) {
        pendingReservationProductIds = Object.create(null);
        if (data && data.success && Array.isArray(data.product_ids)) {
          data.product_ids.forEach(function (pid) {
            var n = parseInt(pid, 10);
            if (Number.isFinite(n)) pendingReservationProductIds[n] = true;
          });
        }
        syncAllProductReserveUi();
      })
      .catch(function () {
        syncAllProductReserveUi();
      });
  }

  document.querySelectorAll('.btn-reservar-producto-tienda').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var shell = resolveProductPurchaseShell(btn);
      if (!shell) return;
      var pid = shell.id();
      if (!Number.isFinite(pid)) return;
      var wasPending = !!pendingReservationProductIds[pid];
      var stock = getSellableStockForProduct(pid);
      if (stock !== null && stock > 0) {
        alert('Ya hay existencias; usa «Añadir» para comprar.');
        syncAllProductReserveUi();
        return;
      }
      var input = shell.input();
      var cantidad = input ? parseInt(input.value, 10) || 1 : 1;
      if (cantidad < 1) return;
      btn.disabled = true;
      postProductStockReservation(pid, cantidad)
        .then(function (data) {
          btn.disabled = false;
          if (!data || !data.success) {
            loadDetailedReservations();
            var errMsg = (data && data.error) || 'No se pudo crear la reserva.';
            alert(errMsg);
            syncAllProductReserveUi();
            var resBox = document.getElementById('reservasPendientesResumen');
            if (resBox && !resBox.hidden) {
              try {
                resBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              } catch (_e) {}
            }
            return;
          }
          pendingReservationProductIds[pid] = true;
          syncAllProductReserveUi();
          loadDetailedReservations();
          var maxRes =
            data.reservation && data.reservation.max_reservable != null
              ? parseInt(data.reservation.max_reservable, 10)
              : NaN;
          if (!Number.isFinite(maxRes) || maxRes < 1) maxRes = cantidad;
          /* Aviso claro de tope por saldo (más entendible que «saldo anclado»). */
          alert(
            'Con tu saldo disponible solo puedes reservar hasta ' +
              maxRes +
              ' cuenta(s) de este producto.'
          );
        })
        .catch(function () {
          btn.disabled = false;
          alert('Error de conexión al reservar.');
        });
    });
  });

  /* ==================== Reservas para otro día + lista de pendientes ==================== */

  var detailedReservationsCache = [];

  function escReservaHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatReservaMonto(n) {
    var v = Number(n) || 0;
    return Math.abs(v - Math.round(v)) < 1e-9 ? String(Math.round(v)) : String(Number(v.toFixed(2)));
  }

  function renderReservationsInto(listEl, boxEl) {
    if (!listEl || !boxEl) return;
    var rows = detailedReservationsCache;
    if (!rows.length) {
      boxEl.hidden = true;
      listEl.innerHTML = '';
      return;
    }
    boxEl.hidden = false;
    listEl.innerHTML = rows
      .map(function (r) {
        var isNextDay = r.kind === 'next_day';
        var qty = parseInt(r.quantity, 10) || 1;
        var tipo = isNextDay
          ? 'Para el ' + escReservaHtml(r.target_co_date || 'día siguiente')
          : 'Agotado (en espera de stock)';
        var total = formatReservaMonto((r.unit_price || 0) * qty) + ' ' + escReservaHtml(r.currency || '');
        var estado = '';
        var acceptBtn = '';
        if (r.status === 'awaiting_accept') {
          var offered = parseInt(r.offered_quantity, 10) || 0;
          estado =
            '<div class="reserva-pendiente-estado reserva-pendiente-estado--parcial">Solo hay ' +
            offered +
            ' de ' +
            qty +
            ' — acepta para procesar</div>';
          acceptBtn =
            '<button type="button" class="reserva-pendiente-aceptar" data-res-id="' +
            r.id +
            '" title="Aceptar el cambio y procesar ' +
            offered +
            ' cuenta(s)">Aceptar</button>';
        } else if (r.last_error) {
          estado =
            '<div class="reserva-pendiente-estado reserva-pendiente-estado--error">' +
            escReservaHtml(r.last_error) +
            '</div>';
        }
        var editBtn =
          '<button type="button" class="reserva-pendiente-editar" data-res-id="' +
          r.id +
          '" title="Cambiar cantidad"><i class="fas fa-pen"></i></button>';
        return (
          '<div class="reserva-pendiente-item" data-res-id="' + r.id + '">' +
          '<div class="reserva-pendiente-info">' +
          '<span class="reserva-pendiente-nombre">' + escReservaHtml(r.product_name) + '</span>' +
          '<span class="reserva-pendiente-detalle">x' + qty + ' · ' + total + ' · ' + tipo + '</span>' +
          estado +
          '</div>' +
          '<div class="reserva-pendiente-acciones">' +
          acceptBtn +
          editBtn +
          '<button type="button" class="reserva-pendiente-eliminar" data-res-id="' +
          r.id +
          '" title="Eliminar esta reserva">&times;</button>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  function renderAllReservationLists() {
    renderReservationsInto(
      document.getElementById('reservasPendientesLista'),
      document.getElementById('reservasPendientesResumen')
    );
    renderReservationsInto(
      document.getElementById('reservasPendientesListaCarrito'),
      document.getElementById('reservasPendientesCarrito')
    );
  }

  function loadDetailedReservations() {
    return fetch('/tienda/api/user/product-reservations/list', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(function (r) {
        return r.json().catch(function () {
          return { success: false };
        });
      })
      .then(function (data) {
        detailedReservationsCache =
          data && data.success && Array.isArray(data.reservations) ? data.reservations : [];
        renderAllReservationLists();
        syncAllProductReserveUi();
      })
      .catch(function () {});
  }

  function reservaApiPost(url, body) {
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRFToken': getCsrfToken(),
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify(body || {}),
    }).then(function (r) {
      return r.json().catch(function () {
        return { success: false };
      });
    });
  }

  var editReservaCurrentId = null;

  function openEditReservaModal(resId) {
    var r = detailedReservationsCache.find(function (x) {
      return String(x.id) === String(resId);
    });
    if (!r) return;
    editReservaCurrentId = r.id;
    var modal = document.getElementById('editReservaModal');
    var prodEl = document.getElementById('editReservaProducto');
    var qtyEl = document.getElementById('editReservaCantidad');
    if (prodEl) prodEl.textContent = r.product_name + ' · ' + (r.target_co_date || '');
    if (qtyEl) qtyEl.value = parseInt(r.quantity, 10) || 1;
    if (modal) {
      modal.classList.remove('modal-hidden');
      modal.setAttribute('aria-hidden', 'false');
    }
  }

  function closeEditReservaModal() {
    editReservaCurrentId = null;
    var modal = document.getElementById('editReservaModal');
    if (modal) {
      modal.classList.add('modal-hidden');
      modal.setAttribute('aria-hidden', 'true');
    }
  }

  (function wireEditReservaModal() {
    var save = document.getElementById('editReservaGuardar');
    var cancel = document.getElementById('editReservaCancelar');
    var backdrop = document.getElementById('editReservaModalBackdrop');
    if (cancel) cancel.addEventListener('click', closeEditReservaModal);
    if (backdrop) backdrop.addEventListener('click', closeEditReservaModal);
    if (save) {
      save.addEventListener('click', function () {
        if (editReservaCurrentId == null) return;
        var qtyEl = document.getElementById('editReservaCantidad');
        var qty = qtyEl ? parseInt(qtyEl.value, 10) : NaN;
        if (!Number.isFinite(qty) || qty < 1) {
          alert('Cantidad inválida.');
          return;
        }
        fetch('/tienda/api/product-reservations/' + encodeURIComponent(String(editReservaCurrentId)), {
          method: 'PUT',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-CSRFToken': getCsrfToken(),
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ quantity: qty }),
        })
          .then(function (r) {
            return r.json().catch(function () {
              return { success: false };
            });
          })
          .then(function (data) {
            if (!data || !data.success) {
              alert((data && data.error) || 'No se pudo actualizar la reserva.');
              return;
            }
            closeEditReservaModal();
            loadDetailedReservations();
          })
          .catch(function () {
            alert('Error de conexión al actualizar la reserva.');
          });
      });
    }
  })();

  document.addEventListener('click', function (ev) {
    var t = ev.target;
    var del = t.closest ? t.closest('.reserva-pendiente-eliminar') : null;
    if (del) {
      var idDel = del.getAttribute('data-res-id');
      if (!idDel) return;
      if (del.disabled) return;
      del.disabled = true;
      /* Quitar al instante de la UI; el API confirma en segundo plano. */
      var removed = detailedReservationsCache.filter(function (x) {
        return String(x.id) === String(idDel);
      })[0];
      detailedReservationsCache = detailedReservationsCache.filter(function (x) {
        return String(x.id) !== String(idDel);
      });
      if (removed && removed.product_id != null) {
        var stillPending = detailedReservationsCache.some(function (x) {
          return (
            String(x.product_id) === String(removed.product_id) &&
            (x.kind === 'stock' || !x.kind)
          );
        });
        var pidRm = parseInt(removed.product_id, 10);
        if (Number.isFinite(pidRm) && !stillPending) {
          delete pendingReservationProductIds[pidRm];
        }
      }
      renderAllReservationLists();
      syncAllProductReserveUi();
      reservaApiPost(
        '/tienda/api/product-reservations/' + encodeURIComponent(String(idDel)) + '/cancel',
        {}
      ).then(function (data) {
        if (!data || !data.success) {
          alert((data && data.error) || 'No se pudo eliminar la reserva.');
          loadDetailedReservations();
          loadPendingProductReservations();
          return;
        }
        /* Sync suave por si hay otro cambio concurrente; no bloquea el ×. */
        loadDetailedReservations();
        loadPendingProductReservations();
      });
      return;
    }
    var acc = t.closest ? t.closest('.reserva-pendiente-aceptar') : null;
    if (acc) {
      var idAcc = acc.getAttribute('data-res-id');
      acc.disabled = true;
      reservaApiPost('/tienda/api/product-reservations/' + encodeURIComponent(String(idAcc)) + '/accept', {}).then(
        function (data) {
          if (!data || !data.success) {
            alert((data && data.error) || 'No se pudo procesar el cambio.');
          }
          loadDetailedReservations();
          refreshStoreFrontSaldoFromApi();
        }
      );
      return;
    }
    var edit = t.closest ? t.closest('.reserva-pendiente-editar') : null;
    if (edit) {
      openEditReservaModal(edit.getAttribute('data-res-id'));
      return;
    }
    var nextBtn = t.closest ? t.closest('.btn-reservar-nextday-tienda') : null;
    if (nextBtn) {
      var shellNd = resolveProductPurchaseShell(nextBtn);
      if (!shellNd) return;
      var pidNd = shellNd.id();
      if (!Number.isFinite(pidNd)) return;
      var card = nextBtn.closest('.product-card, .store-products-table__row');
      var qtyInp = card ? card.querySelector('.input-cantidad-licencia') : null;
      var qtyNd = qtyInp ? parseInt(qtyInp.value, 10) : 1;
      if (!Number.isFinite(qtyNd) || qtyNd < 1) qtyNd = 1;
      nextBtn.disabled = true;
      reservaApiPost('/tienda/api/products/' + encodeURIComponent(String(pidNd)) + '/reservar-otro-dia', {
        quantity: qtyNd,
      }).then(function (data) {
        nextBtn.disabled = false;
        if (!data || !data.success) {
          alert((data && data.error) || 'No se pudo crear la reserva para otro día.');
          return;
        }
        alert(
          'Reserva para otro día registrada (x' +
            qtyNd +
            '). Se procesará al cerrar el día de hoy; recibirás el resultado aquí y por correo.'
        );
        loadDetailedReservations();
      });
      return;
    }
  });

  var renovarCuentaClientePendingShell = null;
  var renovarCuentaClienteEmailCheckTimer = null;
  var renovarCuentaClienteEmailCheckSeq = 0;

  function closeRenovarCuentaClienteModal() {
    var modal = document.getElementById('renovarCuentaClienteModal');
    if (renovarCuentaClienteEmailCheckTimer) {
      window.clearTimeout(renovarCuentaClienteEmailCheckTimer);
      renovarCuentaClienteEmailCheckTimer = null;
    }
    renovarCuentaClienteEmailCheckSeq += 1;
    setRenovarCuentaClienteBusy(false);
    if (modal) modal.classList.add('modal-hidden');
    renovarCuentaClientePendingShell = null;
    setRenovarCuentaClienteStatus('', null);
    var form = document.getElementById('renovarCuentaClienteForm');
    if (form) form.reset();
  }

  function isValidRenewCustomerEmail(value) {
    var em = String(value || '').trim();
    if (!em || em.indexOf('@') < 0) return false;
    var domain = em.slice(em.indexOf('@') + 1);
    return domain.indexOf('.') >= 0;
  }

  function extractRenewCustomerEmail(raw) {
    var m = String(raw || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    return m ? m[0].trim().toLowerCase() : '';
  }

  function parseRenovarCuentaClienteCredLine(credLine) {
    var raw = String(credLine || '').trim();
    if (!raw) {
      return { ok: false, message: 'Indica el correo de la cuenta a renovar.' };
    }
    var colon = raw.match(/^([^\s:]+@[^\s:]+\.[^\s:]+):(\S+)/);
    if (colon) {
      var emColon = colon[1].trim().toLowerCase();
      if (!isValidRenewCustomerEmail(emColon)) {
        return {
          ok: false,
          message: 'Indica un correo válido (con @ y punto). Opcional: correo:contraseña.',
        };
      }
      return {
        ok: true,
        credential: emColon + ':' + colon[2].trim(),
        email: emColon,
        password: colon[2].trim(),
      };
    }
    var email = extractRenewCustomerEmail(raw);
    if (!email || !isValidRenewCustomerEmail(email)) {
      return {
        ok: false,
        message: 'Indica un correo válido (con @ y punto).',
      };
    }
    return {
      ok: true,
      credential: email,
      email: email,
      password: '',
    };
  }

  function customerRenewalBlockedMessage(data, fallback) {
    if (data && data.error) return String(data.error);
    return fallback || 'No se pudo validar el correo.';
  }

  function setRenovarCuentaClienteStatus(message, kind) {
    var el = document.getElementById('renovarCuentaClienteStatus');
    var submitBtn = document.getElementById('btnRenovarCuentaClienteSubmit');
    if (!el) return;
    if (!message) {
      el.textContent = '';
      el.classList.add('d-none');
      el.setAttribute('hidden', 'hidden');
      el.classList.remove(
        'renovar-cuenta-cliente-status--warn',
        'renovar-cuenta-cliente-status--blocked',
        'renovar-cuenta-cliente-status--checking'
      );
      if (submitBtn && submitBtn.getAttribute('aria-busy') !== 'true') {
        submitBtn.disabled = false;
      }
      return;
    }
    el.textContent = message;
    el.classList.remove('d-none', 'renovar-cuenta-cliente-status--checking');
    el.removeAttribute('hidden');
    el.classList.remove('renovar-cuenta-cliente-status--warn', 'renovar-cuenta-cliente-status--blocked');
    if (kind === 'blocked') {
      el.classList.add('renovar-cuenta-cliente-status--blocked');
    } else if (kind === 'warn') {
      el.classList.add('renovar-cuenta-cliente-status--warn');
    }
    if (submitBtn && submitBtn.getAttribute('aria-busy') !== 'true') {
      submitBtn.disabled = kind === 'blocked';
    }
  }

  function setRenovarCuentaClienteBusy(busy) {
    var submitBtn = document.getElementById('btnRenovarCuentaClienteSubmit');
    var cancelBtn = document.getElementById('btnRenovarCuentaClienteCancel');
    var closeBtn = document.getElementById('closeRenovarCuentaClienteModalBtn');
    var credInput = document.getElementById('renovarCuentaClienteCred');
    var statusEl = document.getElementById('renovarCuentaClienteStatus');
    var modal = document.getElementById('renovarCuentaClienteModal');

    if (modal) {
      modal.classList.toggle('renovar-cuenta-cliente-modal--busy', !!busy);
    }
    if (cancelBtn) cancelBtn.disabled = !!busy;
    if (closeBtn) closeBtn.disabled = !!busy;
    if (credInput) credInput.readOnly = !!busy;

    if (!submitBtn) return;
    if (busy) {
      if (!submitBtn.dataset.labelDefault) {
        submitBtn.dataset.labelDefault = submitBtn.innerHTML;
      }
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.innerHTML =
        '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Validando…';
      if (statusEl) {
        statusEl.innerHTML =
          '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Comprobando si el correo ya está en inventario…';
        statusEl.classList.remove(
          'd-none',
          'renovar-cuenta-cliente-status--warn',
          'renovar-cuenta-cliente-status--blocked'
        );
        statusEl.classList.add('renovar-cuenta-cliente-status--checking');
        statusEl.removeAttribute('hidden');
      }
      return;
    }

    submitBtn.removeAttribute('aria-busy');
    if (submitBtn.dataset.labelDefault) {
      submitBtn.innerHTML = submitBtn.dataset.labelDefault;
    }
    var blocked =
      statusEl && statusEl.classList.contains('renovar-cuenta-cliente-status--blocked');
    submitBtn.disabled = !!blocked;
  }

  function scheduleRenovarCuentaClienteEmailCheck(shell) {
    if (!shell) return;
    if (renovarCuentaClienteEmailCheckTimer) {
      window.clearTimeout(renovarCuentaClienteEmailCheckTimer);
    }
    renovarCuentaClienteEmailCheckTimer = window.setTimeout(function () {
      renovarCuentaClienteEmailCheckTimer = null;
      var submitBtn = document.getElementById('btnRenovarCuentaClienteSubmit');
      if (submitBtn && submitBtn.getAttribute('aria-busy') === 'true') return;
      var credLine = (document.getElementById('renovarCuentaClienteCred').value || '').trim();
      var parsed = parseRenovarCuentaClienteCredLine(credLine);
      if (!parsed.ok) {
        setRenovarCuentaClienteStatus('', null);
        return;
      }
      var seq = ++renovarCuentaClienteEmailCheckSeq;
      var statusEl = document.getElementById('renovarCuentaClienteStatus');
      if (statusEl) {
        statusEl.innerHTML =
          '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Comprobando correo…';
        statusEl.classList.remove(
          'd-none',
          'renovar-cuenta-cliente-status--warn',
          'renovar-cuenta-cliente-status--blocked'
        );
        statusEl.classList.add('renovar-cuenta-cliente-status--checking');
        statusEl.removeAttribute('hidden');
      }
      checkCustomerRenewalEmailAllowed(shell.id(), parsed)
        .then(function (data) {
          if (seq !== renovarCuentaClienteEmailCheckSeq) return;
          if (!data || !data.success) {
            setRenovarCuentaClienteStatus('', null);
            return;
          }
          if (!data.allowed) {
            var kind =
              data.reason === 'already_renewed' || data.reason === 'in_inventory'
                ? 'blocked'
                : 'warn';
            setRenovarCuentaClienteStatus(customerRenewalBlockedMessage(data), kind);
            return;
          }
          if (data.warning) {
            setRenovarCuentaClienteStatus(String(data.warning), 'warn');
            return;
          }
          setRenovarCuentaClienteStatus('', null);
        })
        .catch(function () {
          if (seq !== renovarCuentaClienteEmailCheckSeq) return;
          setRenovarCuentaClienteStatus('', null);
        });
    }, 450);
  }

  function carritoYaTieneRenovacionCorreo(productId, email) {
    var em = String(email || '').trim().toLowerCase();
    if (!em) return false;
    return carritoPago.some(function (p) {
      return (
        p.es_renovar_cuenta_cliente &&
        String(p.id) === String(productId) &&
        String(p.customer_email || '').trim().toLowerCase() === em
      );
    });
  }

  function confirmCustomerRenewalWarning(warning) {
    if (!warning) return Promise.resolve(true);
    return Promise.resolve(
      window.confirm(String(warning) + '\n\n¿Deseas continuar de todos modos?')
    );
  }

  function checkCustomerRenewalEmailAllowed(productId, parsed) {
    return fetch('/tienda/api/customer-renewal/check-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': getCsrfToken(),
      },
      body: JSON.stringify({
        product_id: productId,
        customer_email: parsed.email,
        customer_password: parsed.password,
        customer_credential: parsed.credential,
      }),
    }).then(function (r) {
      return r.json();
    });
  }

  function validateCustomerRenewalCartBeforePay() {
    var items = carritoPago.filter(function (p) {
      return p.es_renovar_cuenta_cliente;
    });
    if (!items.length) return Promise.resolve(null);
    var seen = {};
    var i;
    for (i = 0; i < items.length; i += 1) {
      var p = items[i];
      var em = String(p.customer_email || '').trim().toLowerCase();
      var key = String(p.id) + '|' + em;
      if (seen[key]) {
        return Promise.resolve('El correo está pendiente para cuentas a renovar.');
      }
      seen[key] = true;
    }
    var chain = Promise.resolve(null);
    items.forEach(function (p) {
      chain = chain.then(function (prevErr) {
        if (prevErr) return prevErr;
        return checkCustomerRenewalEmailAllowed(p.id, {
          email: p.customer_email,
          password: p.customer_password || '',
          credential: p.customer_credential || p.customer_email,
        }).then(function (data) {
          if (!data || !data.success) {
            return (data && data.error) || 'No se pudo validar el correo.';
          }
          if (!data.allowed) {
            return data.error || customerRenewalBlockedMessage(data, 'El correo está pendiente para cuentas a renovar.');
          }
          return confirmCustomerRenewalWarning(data.warning).then(function (ok) {
            if (!ok) {
              return '__cancelled__';
            }
            if (data.email) {
              p.customer_email = data.email;
              p.customer_credential = data.credential || data.email;
            }
            return null;
          });
        });
      });
    });
    return chain.then(function (err) {
      return err === '__cancelled__' ? 'Operación cancelada.' : err;
    });
  }

  function openRenovarCuentaClienteModal(shell) {
    if (!shell) return;
    var modal = document.getElementById('renovarCuentaClienteModal');
    var nameEl = document.getElementById('renovarCuentaClienteProductName');
    if (!modal) return;
    if (renovarCuentaClienteEmailCheckTimer) {
      window.clearTimeout(renovarCuentaClienteEmailCheckTimer);
      renovarCuentaClienteEmailCheckTimer = null;
    }
    renovarCuentaClienteEmailCheckSeq += 1;
    setRenovarCuentaClienteBusy(false);
    renovarCuentaClientePendingShell = shell;
    setRenovarCuentaClienteStatus('', null);
    if (nameEl) nameEl.textContent = shell.name() || 'Producto';
    modal.classList.remove('modal-hidden');
    var credInput = document.getElementById('renovarCuentaClienteCred');
    if (credInput) {
      credInput.value = '';
      window.setTimeout(function () { credInput.focus(); }, 80);
    }
  }

  function addRenovarCuentaClienteToCart(shell, credential, email, password) {
    var pid = shell.id();
    var emNorm = String(email || '').trim().toLowerCase();
    if (carritoYaTieneRenovacionCorreo(pid, emNorm)) {
      alert('El correo está pendiente para cuentas a renovar.');
      return;
    }
    var nombre = shell.name();
    var img = shell.img();
    var precioCop = shell.priceCop();
    var precioUsd = shell.priceUsd();
    var pricingRen = pricingForUserCurrency(precioCop, precioUsd);
    if (cuponAplicado) {
      cuponAplicado = null;
      descuentoCupon = 0;
      ocultarCuponAplicado();
    }
    carritoPago.push({
      id: pid,
      nombre: nombre,
      logo: img,
      cantidad: 1,
      precio_unitario: pricingRen.precio_unitario,
      moneda: pricingRen.moneda,
      es_renovar_cuenta_cliente: true,
      customer_credential: credential,
      customer_email: emNorm,
      customer_password: password,
      line_uid: 'rc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9),
    });
    renderResumenPago();
    renderizarCarrito();
    validarCuponAutomatico();
  }

  document.querySelectorAll('.btn-renovar-cuenta-cliente-tienda').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var shell = resolveProductPurchaseShell(btn);
      if (!shell) return;
      if (!productShellAllowsRenewCustomerAccount(shell.root)) {
        alert('Este producto no admite renovar con cuenta del cliente.');
        return;
      }
      openRenovarCuentaClienteModal(shell);
    });
  });

  var closeRenovarCuentaBtn = document.getElementById('closeRenovarCuentaClienteModalBtn');
  if (closeRenovarCuentaBtn) {
    closeRenovarCuentaBtn.addEventListener('click', closeRenovarCuentaClienteModal);
  }
  var cancelRenovarCuentaBtn = document.getElementById('btnRenovarCuentaClienteCancel');
  if (cancelRenovarCuentaBtn) {
    cancelRenovarCuentaBtn.addEventListener('click', closeRenovarCuentaClienteModal);
  }
  var renovarCuentaForm = document.getElementById('renovarCuentaClienteForm');
  if (renovarCuentaForm) {
    renovarCuentaForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!renovarCuentaClientePendingShell) return;
      var submitBtn = document.getElementById('btnRenovarCuentaClienteSubmit');
      if (submitBtn && submitBtn.getAttribute('aria-busy') === 'true') return;
      var credLine = (document.getElementById('renovarCuentaClienteCred').value || '').trim();
      var parsed = parseRenovarCuentaClienteCredLine(credLine);
      if (!parsed.ok) {
        alert(parsed.message);
        return;
      }
      var shell = renovarCuentaClientePendingShell;
      if (carritoYaTieneRenovacionCorreo(shell.id(), parsed.email)) {
        alert('El correo está pendiente para cuentas a renovar.');
        return;
      }
      if (renovarCuentaClienteEmailCheckTimer) {
        window.clearTimeout(renovarCuentaClienteEmailCheckTimer);
        renovarCuentaClienteEmailCheckTimer = null;
      }
      renovarCuentaClienteEmailCheckSeq += 1;
      setRenovarCuentaClienteBusy(true);
      checkCustomerRenewalEmailAllowed(shell.id(), parsed)
        .then(function (data) {
          if (!data || !data.success) {
            setRenovarCuentaClienteBusy(false);
            setRenovarCuentaClienteStatus('', null);
            alert((data && data.error) || 'No se pudo validar el correo.');
            return;
          }
          if (!data.allowed) {
            var kind =
              data.reason === 'already_renewed' || data.reason === 'in_inventory'
                ? 'blocked'
                : 'warn';
            setRenovarCuentaClienteBusy(false);
            setRenovarCuentaClienteStatus(customerRenewalBlockedMessage(data), kind);
            return;
          }
          return confirmCustomerRenewalWarning(data.warning).then(function (ok) {
            if (!ok) {
              setRenovarCuentaClienteBusy(false);
              if (data.warning) {
                setRenovarCuentaClienteStatus(String(data.warning), 'warn');
              } else {
                setRenovarCuentaClienteStatus('', null);
              }
              return;
            }
            var emailUse = data.email || parsed.email;
            var credUse = data.credential || parsed.credential;
            addRenovarCuentaClienteToCart(shell, credUse, emailUse, parsed.password);
            setRenovarCuentaClienteBusy(false);
            closeRenovarCuentaClienteModal();
          });
        })
        .catch(function () {
          setRenovarCuentaClienteBusy(false);
          setRenovarCuentaClienteStatus('', null);
          alert('Error de conexión al validar el correo.');
        });
    });
  }
  var renovarCuentaCredInput = document.getElementById('renovarCuentaClienteCred');
  if (renovarCuentaCredInput) {
    renovarCuentaCredInput.addEventListener('input', function () {
      if (!renovarCuentaClientePendingShell) return;
      scheduleRenovarCuentaClienteEmailCheck(renovarCuentaClientePendingShell);
    });
  }

  loadPendingProductReservations();
  loadDetailedReservations();

  window.TiendaRenovacion = {
    getCart: function () {
      return carritoPago;
    },
    persistAndRender: function () {
      if (cuponAplicado) {
        cuponAplicado = null;
        descuentoCupon = 0;
        ocultarCuponAplicado();
      }
      actualizarDescuento();
      renderResumenPago();
      renderizarCarrito();
      actualizarCarritoContador();
      try {
        localStorage.setItem('carritoPago', JSON.stringify(carritoPago));
      } catch (e) {}
      validarCuponAutomatico();
    },
    getCsrfToken: getCsrfToken,
    getProductPricing: function (productId) {
      const card = document.querySelector('.card.product-texture-bg[data-id="' + productId + '"]');
      if (!card) return null;
      const precioCop = parseFloat(card.getAttribute('data-price-cop')) || 0;
      const precioUsd = parseFloat(card.getAttribute('data-price-usd')) || 0;
      const pricing = pricingForUserCurrency(precioCop, precioUsd);
      const img = card.getAttribute('data-img') || '';
      const nombre =
        (card.querySelector('.product-name') || card.querySelector('.mt-05') || {}).textContent ||
        '';
      return {
        precio_unitario: pricing.precio_unitario,
        moneda: pricing.moneda,
        logo: img,
        nombre: String(nombre).trim(),
      };
    },
    addRenewalItems: function (items) {
      if (!items || !items.length) return Promise.resolve(0);
      const toReserve = [];
      items.forEach(function (it) {
        const aid = parseInt(it.account_id, 10);
        if (!aid) return;
        let exists = false;
        carritoPago.forEach(function (p) {
          if (
            p.es_renovacion &&
            p.renovacion_account_ids &&
            p.renovacion_account_ids.indexOf(aid) !== -1
          ) {
            exists = true;
          }
        });
        if (!exists) toReserve.push(it);
      });
      if (!toReserve.length) return Promise.resolve(0);
      const ids = toReserve.map(function (it) {
        return parseInt(it.account_id, 10);
      });
      return reservarCuentasRenovacion(ids).then(function (data) {
        if (!data || !data.success) {
          alert((data && data.error) || 'No se pudo reservar la cuenta.');
          return 0;
        }
        const reservedSet = {};
        (data.reserved || []).forEach(function (id) {
          reservedSet[parseInt(id, 10)] = true;
        });
        let added = 0;
        toReserve.forEach(function (it) {
          const aid = parseInt(it.account_id, 10);
          if (!reservedSet[aid]) return;
          const pricing = window.TiendaRenovacion.getProductPricing(it.product_id);
          if (!pricing) return;
          let line = carritoPago.find(function (p) {
            return p.id === it.product_id && p.es_renovacion;
          });
          if (!line) {
            line = {
              id: it.product_id,
              nombre: pricing.nombre,
              logo: pricing.logo,
              cantidad: 0,
              precio_unitario: pricing.precio_unitario,
              moneda: pricing.moneda,
              es_renovacion: true,
              renovacion_account_ids: [],
              renovacion_emails: [],
            };
            carritoPago.push(line);
          }
          if (line.renovacion_account_ids.indexOf(aid) !== -1) return;
          line.renovacion_account_ids.push(aid);
          line.renovacion_emails.push(it.email);
          line.cantidad = line.renovacion_account_ids.length;
          added += 1;
        });
        if (data.failed && data.failed.length) {
          alert(
            'Algunas cuentas ya no están disponibles: ' +
              data.failed
                .map(function (f) {
                  return f.email || f.account_id;
                })
                .join(', ')
          );
        }
        if (added > 0) {
          window.TiendaRenovacion.persistAndRender();
        }
        return added;
      });
    },
  };
}); 
