// app/static/js/main.js

// Función helper para escapar HTML y prevenir XSS
function escapeHtml(text) {
  if (text == null) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** Campos embebidos en HTML de correos suelen venir sin id/name; DevTools lo marca como violación. */
function ensureEmbeddedFormFieldNames(container) {
  if (!container) return;
  container.querySelectorAll('input, select, textarea').forEach(function (field, index) {
    if (field.getAttribute('id') || field.getAttribute('name')) return;
    const tag = field.tagName.toLowerCase();
    const type = (field.getAttribute('type') || 'text').toLowerCase();
    field.setAttribute('name', 'mail_embedded_' + tag + '_' + type + '_' + index);
  });
}

function unwrapAdminRedirectUrl(raw) {
  var s = String(raw != null ? raw : '').trim();
  if (!s) return s;
  var marker = '/admin/redirect_to?url=';
  var idx = s.indexOf(marker);
  if (idx >= 0) {
    try {
      return decodeURIComponent(s.slice(idx + marker.length).split(/["']/)[0]);
    } catch (_e) {
      return s.slice(idx + marker.length);
    }
  }
  return s;
}

function unwrapAwsTrackUrl(raw) {
  var s = String(raw != null ? raw : '').trim();
  if (!s) return s;
  var low = s.toLowerCase();
  var hostIdx = low.indexOf('.awstrack.me/l0/');
  if (hostIdx < 0) return s;
  var start = low.indexOf('/l0/', hostIdx);
  if (start < 0) return s;
  var rest = s.slice(start + 4);
  var lowRest = rest.toLowerCase();
  var decoded = '';
  try {
    if (lowRest.indexOf('https:%2f%2f') === 0 || lowRest.indexOf('http:%2f%2f') === 0) {
      decoded = decodeURIComponent(rest.split('/')[0].replace(/\+/g, '%2B'));
    } else if (/^https?:\/\//i.test(rest)) {
      var cut = rest.search(/\/\d+\/[0-9a-f]{8,}/i);
      decoded = cut >= 0 ? rest.slice(0, cut) : rest;
    } else {
      decoded = decodeURIComponent(rest.split('/')[0].replace(/\+/g, '%2B'));
    }
  } catch (_e) {
    return s;
  }
  if (/^https?:\/\//i.test(decoded)) return decoded;
  return s;
}

function toOpenableHttpUrl(raw) {
  var s = unwrapAwsTrackUrl(unwrapAdminRedirectUrl(raw));
  if (/^www\./i.test(s)) s = 'https://' + s;
  if (!/^https?:\/\//i.test(s)) return '';
  return s;
}

/** Abre un enlace en el navegador del sistema (apps nativa/Capacitor), no en el WebView. */
function openExternalLink(url) {
  var openUrl = toOpenableHttpUrl(url) || String(url || '').trim();
  if (!openUrl) return;
  try {
    if (window.NativeAppBridge && typeof NativeAppBridge.openExternal === 'function') {
      NativeAppBridge.openExternal(String(openUrl));
      return;
    }
  } catch (e) { /* ignore */ }
  try {
    if (window.AndroidAppBridge && typeof AndroidAppBridge.openExternal === 'function') {
      AndroidAppBridge.openExternal(String(openUrl));
      return;
    }
  } catch (e) { /* ignore */ }
  window.open(openUrl, '_blank', 'noopener,noreferrer');
}

// Función auxiliar para obtener el estado de login desde data-* attributes
function getIsUserLoggedIn() {
  // Buscar en el contenedor principal o en cualquier elemento con el atributo
  const container = document.querySelector('[data-is-user-logged-in]');
  if (container) {
    const value = container.getAttribute('data-is-user-logged-in');
    return value === 'true';
  }
  // Fallback: asumir que no está logueado si no se encuentra el atributo
  return false;
}

function bindPersistentSearchClears(root) {
  var scope = root && root.querySelectorAll ? root : document;
  scope.querySelectorAll("input, textarea").forEach(function (input) {
    if (!input || input.dataset.clearBound === "1") return;
    if (input.type === "hidden" || input.type === "checkbox" || input.type === "radio" || input.type === "file") return;
    var wrap = input.parentElement;
    if (!wrap) return;
    var wasSearch = input.type === "search";
    if (wasSearch) input.type = "text";
    var btn = wrap.querySelector(".search-textarea-clear-btn, .search-clear-btn, .connection-logs-search-clear");
    if (!btn && !wasSearch) return;
    if (!btn) {
      if (window.getComputedStyle(wrap).position === "static") wrap.style.position = "relative";
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = "search-textarea-clear-btn search-clear-inline";
      btn.setAttribute("aria-label", "Limpiar");
      btn.innerHTML = "\u00d7";
      wrap.appendChild(btn);
    }
    if (btn.dataset.clearBound === "1") return;
    input.dataset.clearBound = "1";
    btn.dataset.clearBound = "1";
    function sync() {
      btn.classList.toggle("show", !!String(input.value || "").trim());
    }
    if (!btn.dataset.clearClick) {
      btn.dataset.clearClick = "1";
      btn.addEventListener("click", function (event) {
        event.preventDefault();
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("search", { bubbles: true }));
        sync();
      });
    }
    input.addEventListener("input", sync);
    input.addEventListener("search", sync);
    sync();
  });
}

document.addEventListener("DOMContentLoaded", function () {
  bindPersistentSearchClears(document);
  if (window.MutationObserver) {
    var clearObserver = new MutationObserver(function (records) {
      records.forEach(function (record) {
        record.addedNodes.forEach(function (node) {
          if (!node || node.nodeType !== 1) return;
          if (node.matches && node.matches("input, textarea")) bindPersistentSearchClears(node.parentElement || document);
          else bindPersistentSearchClears(node);
        });
      });
    });
    clearObserver.observe(document.body, { childList: true, subtree: true });
  }
  document.querySelectorAll(".site-footer__social-btn--android, .site-footer__social-btn--ios").forEach(function (link) {
    link.addEventListener("click", function (event) {
      var url = link.getAttribute("href");
      if (!url) return;
      if (!(window.NativeAppBridge || window.AndroidAppBridge)) return;
      event.preventDefault();
      openExternalLink(url);
    });
  });


  function getCsrfToken() {
    const csrfMeta = document.querySelector('meta[name="csrf_token"]');
    return csrfMeta ? csrfMeta.getAttribute("content") : "";
  }

  function hexToRgb(hex) {
    let h = String(hex || "").trim().replace("#", "");
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16)
    ];
  }

  function rgbToHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;
    const d = max - min;
    if (d !== 0) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [h, s, l];
  }

  function hslToHex(h, s, l) {
    const hue = (p, q, t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    let r;
    let g;
    let b;
    if (s === 0) {
      r = g = b = l;
    } else {
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      r = hue(p, q, h + 1 / 3);
      g = hue(p, q, h);
      b = hue(p, q, h - 1 / 3);
    }
    const to = (v) => Math.round(v * 255).toString(16).padStart(2, "0");
    return "#" + to(r) + to(g) + to(b);
  }

  function normalizeHue(h) {
    let x = h % 1;
    if (x < 0) x += 1;
    return x;
  }

  function hueDistance(a, b) {
    const d = Math.abs(a - b);
    return Math.min(d, 1 - d);
  }

  /** Tono noble/profesional: navy, índigo y acero (menos violeta claro). */
  function masculineHue(h, sat) {
    let hue = normalizeHue(h);
    if (sat < 0.1) return 0.62;
    if (hue > 0.68 && hue < 0.92) {
      hue = hue * 0.55 + 0.62 * 0.45;
    } else if (hue >= 0.52 && hue <= 0.68) {
      hue = hue * 0.88 + 0.58 * 0.12;
    } else if (hue > 0.92 || hue < 0.45) {
      hue = 0.58;
    }
    return normalizeHue(hue);
  }

  function harmonizeServiceColors(c1, c2) {
    const rgb1 = hexToRgb(c1);
    const rgb2 = hexToRgb(c2);
    if (!rgb1) {
      return { deep: "#0f172a", mid: "#1e3a8a", accent: "#2563eb", ring: "#64748b" };
    }
    const hsl1 = rgbToHsl(rgb1[0], rgb1[1], rgb1[2]);
    let hue = hsl1[0];
    let sat = Math.min(0.58, Math.max(hsl1[1] * 0.92, 0.32));
    if (rgb2) {
      const hsl2 = rgbToHsl(rgb2[0], rgb2[1], rgb2[2]);
      if (hsl2[1] > 0.08) {
        if (hueDistance(hsl1[0], hsl2[0]) < 0.14) {
          hue = normalizeHue(hsl1[0] + 0.02);
          sat = Math.min(0.55, Math.max(hsl1[1], hsl2[1]) * 0.88);
        } else {
          hue = normalizeHue((hsl1[0] + hsl2[0]) / 2);
          sat = Math.min(0.56, (hsl1[1] + hsl2[1]) / 2 * 0.9);
        }
      }
    }
    hue = masculineHue(hue, sat);
    sat = Math.min(0.54, Math.max(sat, 0.34));
    const deep = hslToHex(hue, sat, 0.17);
    const mid = hslToHex(normalizeHue(hue + 0.015), Math.min(0.52, sat + 0.04), 0.24);
    const accent = hslToHex(normalizeHue(hue + 0.03), Math.min(0.5, sat + 0.02), 0.3);
    const ring = hslToHex(0.58, 0.12, 0.52);
    return { deep, mid, accent, ring };
  }

  function serviceGradient(c1, c2, deepOverride) {
    const palette = harmonizeServiceColors(c1, c2);
    const deep = deepOverride || palette.deep;
    return (
      "linear-gradient(180deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0) 32%, rgba(0,0,0,0.35) 100%), " +
      "linear-gradient(125deg, " +
      deep +
      " 0%, " +
      palette.mid +
      " 55%, " +
      palette.accent +
      " 100%)"
    );
  }

  function applyServiceButtonColors(button, c1, c2, deepOverride) {
    const palette = harmonizeServiceColors(c1, c2);
    const deep = deepOverride || palette.deep;
    button.style.setProperty("--btn-bg-color", deep);
    button.style.setProperty("--btn-gradient-color", palette.accent);
    button.style.setProperty("--btn-ring-color", palette.ring);
    button.style.setProperty("background", serviceGradient(c1, c2, deepOverride));
  }

  function readUiColor(name, fallback) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name);
    const value = (raw || "").trim();
    return /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
  }

  function applyUiChromeGradients() {
    const root = document.documentElement;
    const static1 = readUiColor("--ui-static-1", "#1e3a8a");
    const static2 = readUiColor("--ui-static-2", "#2563eb");
    const click1 = readUiColor("--ui-click-1", "#172554");
    const click2 = readUiColor("--ui-click-2", "#1e40af");
    const clickDark = readUiColor("--ui-click-dark", "#0f172a");
    root.style.setProperty("--ui-static-bg", serviceGradient(static1, static2));
    root.style.setProperty("--ui-click-bg", serviceGradient(click1, click2, clickDark));
  }
  window.applyUiChromeGradients = applyUiChromeGradients;
  applyUiChromeGradients();

  // --- INICIO: Lógica movida de search.html --- 

  // Aplica el degradado de colores a los botones de servicio desde data-attributes
  const serviceButtonsForColor = document.querySelectorAll('.service-btn');
  serviceButtonsForColor.forEach(button => {
    const bgColor = button.dataset.bgColor; // Lee data-bg-color
    const gradientColor = button.dataset.gradientColor; // Lee data-gradient-color (con fallback en template)
    
    // Usar CSS variables para cumplir CSP estricto (valores dinámicos de datos)
    if (bgColor && gradientColor) {
      applyServiceButtonColors(button, bgColor, gradientColor);
    } else if (bgColor) {
      // Fallback a color sólido si solo hay bgColor
      button.style.setProperty('--btn-bg-color', bgColor);
      button.style.setProperty('background-color', 'var(--btn-bg-color)');
    } else {
      applyServiceButtonColors(button, "#1e3a8a", "#2563eb");
    }
  });

  // --- NUEVO: Aplicar opacidad dinámica --- 
  const bodyElement = document.body;
  if (bodyElement && bodyElement.dataset.opacity) {
    const opacityValue = bodyElement.dataset.opacity;
    // Aplicar al elemento raíz (html) para que la variable esté disponible globalmente
    document.documentElement.style.setProperty('--card-opacity', opacityValue);
    // console.log(`Opacidad dinámica aplicada: ${opacityValue}`); // Para depuración
  }
  // --- FIN: Aplicar opacidad dinámica --- 

  // Modo claro al entrar. Oscuro solo si el visitante ya lo eligió con el botón.
  const savedTheme = localStorage.getItem("darkMode");
  if (savedTheme === "true") {
    document.body.classList.add("dark-mode");
  } else {
    document.body.classList.remove("dark-mode");
  }
  
  const toggleThemeBtn = document.getElementById("toggleThemeBtn");
  if (toggleThemeBtn) {
    const icon = toggleThemeBtn.querySelector("i");
    
    function updateThemeIcon() {
      const isDark = document.body.classList.contains("dark-mode");
      const moon = toggleThemeBtn.querySelector(".theme-ico-moon");
      const sun = toggleThemeBtn.querySelector(".theme-ico-sun");
      if (moon && sun) {
        moon.hidden = isDark;
        sun.hidden = !isDark;
        return;
      }
      if (icon) {
        icon.className = isDark ? "fas fa-sun" : "fas fa-moon";
      }
    }
    
    // Función para alternar el tema
    function toggleTheme(e) {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      document.body.classList.toggle("dark-mode");
      const isDark = document.body.classList.contains("dark-mode");
      localStorage.setItem("darkMode", isDark.toString());
      updateThemeIcon();
      return false;
    }
    
    // Usar addEventListener (más moderno y permite múltiples listeners si es necesario)
    toggleThemeBtn.addEventListener("click", toggleTheme);
    
    // Establecer icono inicial del botón según el estado actual
    updateThemeIcon();
  }

  // Seleccionar servicio inicial - MOVIDO DESPUÉS DE DEFINIR FUNCIONES

  // Popup alias (search.html)
  const aliasPopupSearch = document.getElementById("aliasPopup"); 
  const aliasPopupOverlay = document.getElementById("aliasPopupOverlay");
  const aliasListContainerSearch = document.getElementById("aliasListContainer");
  // Seleccionamos el botón de cerrar específico de este popup
  const aliasPopupCloseSearch = document.querySelector("#aliasPopup .alias-popup-close"); 

  // Listener global para iconos de info y cerrar popup (clic fuera)
  document.addEventListener("click", function(e) {
    // Mostrar popup al hacer clic en info-icon
    if (e.target.classList.contains("info-icon")) {
      e.preventDefault();
      e.stopPropagation();
      // ⭐ CORREGIDO: Verificación segura para event.target.closest
      if (!e || !e.target || typeof e.target.closest !== 'function') {
        return;
      }
      const btn = e.target.closest(".service-btn");
      if (!btn) return;
      const aliasesJSON = btn.getAttribute("data-service-aliases");
      if (!aliasesJSON) return;
      let aliases;
      try {
         aliases = JSON.parse(aliasesJSON);
       } catch (err) {
         aliases = [];
       }
      if (aliases.length > 0) { // Solo mostrar si hay aliases
        showAliasPopupSearch(aliases);
      }
    }
    
    // Cerrar popup de alias haciendo clic FUERA o en el overlay
    if (aliasPopupSearch && aliasPopupSearch.classList.contains("popup-visible")) {
      // Si el clic fue en el overlay O fuera del popup (pero no en icono de info)
      if (e.target === aliasPopupOverlay || (!aliasPopupSearch.contains(e.target) && !e.target.classList.contains("info-icon"))) {
        closeAliasPopup();
      }
    }
  });

  // Listener específico para el botón CERRAR del popup de alias
  if (aliasPopupCloseSearch && aliasPopupSearch) {
    aliasPopupCloseSearch.addEventListener("click", function() {
      closeAliasPopup();
    });
  }
  
  // Función para cerrar el popup de alias
  function closeAliasPopup() {
    if (aliasPopupSearch) {
      aliasPopupSearch.classList.remove("popup-visible");
    }
    if (aliasPopupOverlay) {
      aliasPopupOverlay.classList.add('d-none');
      aliasPopupOverlay.classList.remove('d-block');
    }
  }

  function showAliasPopupSearch(aliases) {
    const popup = document.getElementById("aliasPopup");
    const listContainer = document.getElementById("aliasListContainer");

    if (!popup || !listContainer) {
        return;
    }

    listContainer.innerHTML = "";

    if (!aliases || aliases.length === 0) {
      listContainer.innerHTML = "<p>No hay aliases</p>";
    } else {
      aliases.forEach(al => {
        const div = document.createElement("div");
        div.classList.add("alias-popup-item");
        try {
            // Usar CSS variables para colores dinámicos (CSP compliant)
            if (al.alias_color2 && al.alias_color2 !== al.alias_color) {
                div.style.setProperty('--alias-bg-color', al.alias_color || '#888');
                div.style.setProperty('--alias-bg-color2', al.alias_color2);
                div.style.setProperty('background', 'linear-gradient(135deg, var(--alias-bg-color), var(--alias-bg-color2))');
            } else {
                div.style.setProperty('--alias-bg-color', al.alias_color || '#888');
                div.style.setProperty('background-color', 'var(--alias-bg-color)');
            }
            // Aplicar todos los estilos necesarios (CSP compliant)
            div.style.setProperty('color', '#fff');
            div.style.setProperty('border', 'none');
            div.style.setProperty('border-radius', '16px');
            div.style.setProperty('font-size', '1rem');
            div.style.setProperty('margin', '0.05rem 0');
            div.style.setProperty('padding', '0.22rem 0.7rem');
            div.style.setProperty('word-wrap', 'break-word');
            div.style.setProperty('display', 'flex');
            div.style.setProperty('align-items', 'center');
            div.style.setProperty('gap', '0.45rem');
        } catch (styleErr) {
            div.style.setProperty('background-color', '#888');
            div.style.setProperty('color', '#fff');
            div.style.setProperty('border', 'none');
            div.style.setProperty('border-radius', '16px');
            div.style.setProperty('font-size', '1rem');
            div.style.setProperty('margin', '0.05rem 0');
            div.style.setProperty('padding', '0.22rem 0.7rem');
            div.style.setProperty('word-wrap', 'break-word');
            div.style.setProperty('display', 'flex');
            div.style.setProperty('align-items', 'center');
            div.style.setProperty('gap', '0.45rem');
        }

        if (al.alias_icons && al.alias_icons.length > 0) {
          const iconWrap = document.createElement("span");
          iconWrap.className = "alias-popup-icons";
          al.alias_icons.forEach(iconName => {
            const img = document.createElement("img");
            img.src = decideIconPath(iconName);
            img.classList.add("alias-icon-img");
            iconWrap.appendChild(img);
          });
          div.appendChild(iconWrap);
        }
        const textSpan = document.createElement("span");
        textSpan.textContent = al.alias_name;
        // Asegurar que el texto del span sea blanco (CSP compliant)
        textSpan.style.setProperty('color', '#fff');
        div.appendChild(textSpan);
        listContainer.appendChild(div);
      });
    }
    // Mostrar el overlay y el popup
    if (aliasPopupOverlay) {
      aliasPopupOverlay.classList.remove('d-none');
      aliasPopupOverlay.classList.add('d-block');
    }
    if(popup) popup.classList.add('popup-visible');
    requestAnimationFrame(function () {
      stackAliasIconsWhenTextWraps(listContainer);
    });
  }

  function stackAliasIconsWhenTextWraps(listContainer) {
    if (!listContainer || !window.matchMedia("(max-width: 700px)").matches) return;
    listContainer.querySelectorAll(".alias-popup-item").forEach(function (item) {
      const wrap = item.querySelector(".alias-popup-icons");
      const text = item.querySelector(":scope > span");
      if (!wrap || !text || wrap.children.length < 2) return;
      const lineHeight = parseFloat(window.getComputedStyle(text).lineHeight) || 18;
      const lines = text.getBoundingClientRect().height / lineHeight;
      if (lines > 3.15) item.classList.add("alias-icons-stacked");
    });
  }

  // Botón "Volver a Búsqueda" (si existe en la página actual - login o user_login)
  const btnVolverBusquedaSearch = document.getElementById("btnVolverBusquedaSearch");
  if (btnVolverBusquedaSearch) {
    const homeUrlSearch = btnVolverBusquedaSearch.dataset.homeUrl;
    if (homeUrlSearch) {
      btnVolverBusquedaSearch.addEventListener("click", () => {
        window.location.href = homeUrlSearch;
      });
    }
  }
  
  // --- Botón "Volver al Panel" de parrafos.html --- 
  const btnVolverPanelParrafos = document.getElementById("btnVolverPanelParrafos");
  if (btnVolverPanelParrafos) {
      const dashboardUrlParrafos = btnVolverPanelParrafos.dataset.dashboardUrl;
      if (dashboardUrlParrafos) {
          btnVolverPanelParrafos.addEventListener("click", () => {
              window.location.href = dashboardUrlParrafos;
          });
      }
  } // --- FIN Lógica movida --- 

  // --- FIN: Lógica movida de search.html ---

  const path = window.location.pathname;
  const serviceButtons = document.querySelectorAll(".service-btn");

  function selectService(button) {
    // Quitar selección y ocultar GIF en todos los .service-btn
    serviceButtons.forEach(btn => {
      btn.classList.remove("selected-service");
      // ⭐ CORREGIDO: Verificación segura para closest
      const container = btn && typeof btn.closest === 'function' ? btn.closest(".service-btn-container") : null;
      if (container) {
        const gif = container.querySelector(".gif-outside");
        if (gif) {
          gif.classList.add('d-none');
          gif.classList.remove('d-block');
        }
      }
    });

    button.classList.add("selected-service");
    const sid = button.getAttribute("data-service-id");
    if (hiddenServiceId) hiddenServiceId.value = sid;

    // ⭐ CORREGIDO: Verificación segura para closest
    const currentContainer = button && typeof button.closest === 'function' ? button.closest(".service-btn-container") : null;
    if (currentContainer) {
      const gif = currentContainer.querySelector(".gif-outside");
      if (gif) {
        gif.classList.remove('d-none');
        gif.classList.add('d-block');
      }
    }
  }

  // Variable para rastrear el botón actualmente seleccionado
  let currentSelectedButton = null;

  // Función para aplicar efecto de clic persistente
  function applyClickEffect(button) {
    const clickColor1 = button.dataset.clickColor1 || '#172554';
    const clickColor2 = button.dataset.clickColor2 || '#1e40af';
    
    // Restaurar el botón anteriormente seleccionado a su estado normal
    if (currentSelectedButton && currentSelectedButton !== button) {
      restoreButtonToNormal(currentSelectedButton);
    }
    
    // Aplicar colores de clic persistentes al botón actual usando CSS variables
    applyServiceButtonColors(button, clickColor1, clickColor2, readUiColor("--ui-click-dark", "#0f172a"));
    button.classList.add('service-btn-selected');
    
    // Actualizar el botón actualmente seleccionado
    currentSelectedButton = button;
  }
  
  // Función para restaurar un botón a su estado normal
  function restoreButtonToNormal(button) {
    const originalBgColor = button.dataset.bgColor || '#1e3a8a';
    const originalGradientColor = button.dataset.gradientColor || '#2563eb';
    
    applyServiceButtonColors(button, originalBgColor, originalGradientColor);
    button.classList.remove('service-btn-selected');
  }

  serviceButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      selectService(btn);
      applyClickEffect(btn);
    });
  });

  // ✅ SELECCIONAR SERVICIO INICIAL CON EFECTO VISUAL
  const hiddenServiceId = document.getElementById("selectedServiceId");
  if (hiddenServiceId) {
    const hiddenBtn = document.querySelector(".service-btn-hidden");
    const firstVisibleContainer = document.querySelector(".service-btn-container:not(.hidden):not([style*='display: none'])");

    if (hiddenBtn) {
      hiddenServiceId.value = hiddenBtn.getAttribute("data-service-id") || "";
      hiddenBtn.classList.add("selected-service");
    } else if (firstVisibleContainer) {
      const firstBtn = firstVisibleContainer.querySelector(".service-btn");
      if (firstBtn) {
        const firstId = firstBtn.getAttribute("data-service-id");
        hiddenServiceId.value = firstId;
        firstBtn.classList.add("selected-service");
        const gif = firstVisibleContainer.querySelector(".gif-outside");
        if (gif) {
          gif.classList.remove('d-none');
          gif.classList.add('d-block');
        }
        applyClickEffect(firstBtn);
      }
    }
  }

  // ================== BÚSQUEDA AJAX ==================
  const ajaxSearchForm = document.getElementById("ajax-search-form");
  const spinner = document.getElementById("spinner");
  const resultsDiv = document.getElementById("search-results");

  const csrfMeta = document.querySelector('meta[name="csrf_token"]');
  const csrfToken = csrfMeta ? csrfMeta.getAttribute("content") : "";

  let isSubmitting = false;
  let searchController = null;
  let searchToken = 0;

  if (ajaxSearchForm) {
    // Verificar si es una página dinámica de IMAP2 (tiene data-imap-server-id)
    const isImap2DynamicPage = ajaxSearchForm.hasAttribute("data-imap-server-id") && 
                                ajaxSearchForm.getAttribute("data-imap-server-id") !== null &&
                                ajaxSearchForm.getAttribute("data-imap-server-id") !== "0" &&
                                ajaxSearchForm.getAttribute("data-imap-server-id") !== "";
    
    // Manejar el submit para todas las páginas (incluyendo dinámicas de IMAP2)
    ajaxSearchForm.addEventListener("submit", function (e) {
      e.preventDefault(); // Prevenir el envío normal
      e.stopImmediatePropagation(); // Prevenir otros listeners

      const email = document.getElementById("searchEmail").value.trim();
      const serviceIdRaw = document.getElementById("selectedServiceId").value.trim();
      const serviceIdNum = parseInt(serviceIdRaw, 10);

      // En páginas dinámicas de IMAP2, no se requiere serviceId
      if (!isImap2DynamicPage) {
        if (!serviceIdRaw || !Number.isFinite(serviceIdNum) || serviceIdNum < 1) {
          if (getIsUserLoggedIn()) {
            alert("No tienes servicios disponibles o no hay categoría seleccionada. Elige un botón (servicio) antes de buscar.");
          } else {
            alert("Por favor, selecciona un servicio antes de buscar.");
          }
          return;
        }
      }
      if (!email) {
        return;
      }

      if (searchController) searchController.abort();
      searchController = new AbortController();
      const token = ++searchToken;
      const signal = searchController.signal;
      isSubmitting = true;
      if (spinner) {
        spinner.classList.remove('d-none');
        spinner.classList.add('d-block');
      }
      if (resultsDiv) {
        resultsDiv.classList.add('d-none');
        resultsDiv.classList.remove('d-block');
        resultsDiv.innerHTML = "";
      }

      // Detectar si el formulario tiene un endpoint personalizado (para search2.html o páginas dinámicas)
      let searchEndpoint = ajaxSearchForm.getAttribute("data-search-endpoint");
      let requestBody = {};
      
      if (isImap2DynamicPage) {
        // Página dinámica de IMAP2: usar endpoint específico y imap_server_id
        searchEndpoint = "/api/search_imap2_dynamic";
        const imapServerId = ajaxSearchForm.getAttribute("data-imap-server-id");
        requestBody = {
          email_to_search: email,
          imap_server_id: parseInt(imapServerId)
        };
      } else {
        // Página normal: usar endpoint por defecto o el especificado
        searchEndpoint = searchEndpoint || "/api/search_mails";
        requestBody = {
          email_to_search: email,
          service_id: serviceIdNum
        };
      }

      fetch(searchEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": csrfToken
        },
        credentials: "same-origin",
        body: JSON.stringify(requestBody),
        signal: signal
      })
      .then(response => {
        if (token !== searchToken) return null;
        // Incorporamos la comprobación de 403 => "No tienes permiso"
        if (!response.ok) {
          // Leer el cuerpo de la respuesta como texto primero (solo se puede leer una vez)
          return response.text().then(text => {
            let errorMessage = `Error HTTP ${response.status}`;
            
            // Intentar parsear como JSON
            try {
              const errData = JSON.parse(text);
              if (errData.error) {
                errorMessage = errData.error;
              }
            } catch (parseError) {
              // Si no se puede parsear, intentar extraer con regex
              const errorMatch = text.match(/"error"\s*:\s*"([^"]+)"/);
              if (errorMatch && errorMatch[1]) {
                errorMessage = errorMatch[1];
              }
            }
            
            if (response.status === 403) {
              if (errorMessage !== "No tienes permiso para consultar 2FA.") {
                errorMessage = "No tienes permiso al consultar este correo. Contacta al administrador.";
              }
              throw new Error(errorMessage);
            }
            
            // Lanzar error con el mensaje extraído
            throw new Error(errorMessage);
          });
        }
        return response.json();
      })
      .then(data => {
        if (!data || token !== searchToken) return;
        if (data.error) {
          if (spinner) {
            spinner.classList.add('d-none');
            spinner.classList.remove('d-block');
          }
          if (resultsDiv) {
            resultsDiv.classList.remove('d-none');
            resultsDiv.classList.add('d-block');
            const errorDiv = document.createElement('div');
            errorDiv.className = 'text-danger';
            errorDiv.textContent = `Error: ${escapeHtml(data.error)}`;
            resultsDiv.innerHTML = '';
            resultsDiv.appendChild(errorDiv);
          }
          return;
        }

        const results = data.results || [];
        const consultServiceId = (data && data.consult_service_id) || serviceIdNum;
        // Obtener el email buscado del input o de los resultados
        const searchEmailInput = document.getElementById("searchEmail");
        const emailSearched = email ? email.toLowerCase() : (searchEmailInput ? searchEmailInput.value.trim().toLowerCase() : '');
        
        if (results.length === 0) {
          // Si no hay resultados, primero intentar mostrar código 2FA (si existe configuración)
          // Solo mostrar "No se encontraron resultados" si no hay código 2FA o hay error 404
          if (emailSearched) {
            if (isImap2DynamicPage) {
              // Página dinámica de IMAP2: usar función específica de IMAP2
              const imapServerId = ajaxSearchForm.getAttribute("data-imap-server-id");
              checkAndDisplayImap2TwoFACode(emailSearched, parseInt(imapServerId), token).then((hasContent) => {
                if (token !== searchToken) return;
                // Ocultar el spinner después de que termine la verificación 2FA
                if (spinner) {
                  spinner.classList.add('d-none');
                  spinner.classList.remove('d-block');
                }
                // Mostrar el contenedor de resultados SOLO después de que termine la verificación
                if (resultsDiv) {
                  resultsDiv.classList.remove('d-none');
                  resultsDiv.classList.add('d-block');
                  // Si después de intentar mostrar 2FA no hay nada en el contenedor (404 = no hay configuración 2FA),
                  // mostrar mensaje de no resultados (CSP compliant)
                  if (resultsDiv.children.length === 0 && !hasContent) {
                    const noResultsP = document.createElement('p');
                    noResultsP.textContent = 'No se encontraron resultados.';
                    resultsDiv.appendChild(noResultsP);
                  }
                }
              });
            } else {
              // Página normal: botón SMS como antes, o el 2FA que este botón tenga configurado.
              const extraSms = data.extra_sms && data.extra_sms.sms_messages;
              const buttonWantsExtra = selectedButtonOffersExtraConsult();
              if (data.twofa && data.twofa.code) {
                if (spinner) {
                  spinner.classList.add('d-none');
                  spinner.classList.remove('d-block');
                }
                if (resultsDiv) {
                  resultsDiv.classList.remove('d-none');
                  resultsDiv.classList.add('d-block');
                }
                if (extraSms && extraSms.length) {
                  renderSMSMessages(extraSms, data.extra_sms.sms_config_phone, emailSearched, true);
                }
                display2FACode(data.twofa.code, data.twofa.time_remaining, emailSearched);
              } else if (extraSms && extraSms.length) {
                if (spinner) {
                  spinner.classList.add('d-none');
                  spinner.classList.remove('d-block');
                }
                renderSMSMessages(extraSms, data.extra_sms.sms_config_phone, emailSearched);
                if (data.fetch_2fa) {
                  checkAndDisplay2FACode(emailSearched, token, consultServiceId);
                }
              } else if (isSelectedServiceSMS() || data.fetch_2fa || buttonWantsExtra) {
                checkAndDisplay2FACode(emailSearched, token, (data.fetch_2fa || buttonWantsExtra) ? consultServiceId : null).then((hasContent) => {
                  if (token !== searchToken) return;
                  // Ocultar el spinner después de que termine la verificación 2FA
                  if (spinner) {
                    spinner.classList.add('d-none');
                    spinner.classList.remove('d-block');
                  }
                  // Mostrar el contenedor de resultados SOLO después de que termine la verificación
                  if (resultsDiv) {
                    resultsDiv.classList.remove('d-none');
                    resultsDiv.classList.add('d-block');
                    // Si después de intentar mostrar 2FA no hay nada en el contenedor (404 = no hay configuración 2FA),
                    // mostrar mensaje de no resultados (CSP compliant)
                    if (resultsDiv.children.length === 0 && !hasContent) {
                      const noResultsP = document.createElement('p');
                      noResultsP.textContent = 'No se encontraron resultados.';
                      resultsDiv.appendChild(noResultsP);
                    }
                  }
                });
              } else {
                // Si NO es servicio SMS, solo ocultar spinner y mostrar "No se encontraron resultados"
                if (spinner) {
                  spinner.classList.add('d-none');
                  spinner.classList.remove('d-block');
                }
                if (resultsDiv) {
                  resultsDiv.classList.remove('d-none');
                  resultsDiv.classList.add('d-block');
                  const noResultsP = document.createElement('p');
                  noResultsP.textContent = 'No se encontraron resultados.';
                  resultsDiv.appendChild(noResultsP);
                }
              }
            }
          } else {
            // Si no hay email, ocultar spinner y mostrar mensaje de no resultados
            if (spinner) {
              spinner.classList.add('d-none');
              spinner.classList.remove('d-block');
            }
            if (resultsDiv) {
              resultsDiv.classList.remove('d-none');
              resultsDiv.classList.add('d-block');
              resultsDiv.innerHTML = '';
              const noResultsP = document.createElement('p');
              noResultsP.textContent = 'No se encontraron resultados.';
              resultsDiv.appendChild(noResultsP);
            }
          }
          return;
        }
        
        // Verificar si es resultado SMS antes de pintar un vacío.
        const mail = results[0];
        if (mail.is_sms_result) {
          const smsMessages = mail.sms_messages || [];
          const emailToCheck = mail.email_searched || emailSearched;
          const shouldCheck2FA = !!(emailToCheck && !isImap2DynamicPage && isSelectedServiceSMS());

          const hideSearchSpinner = () => {
            if (!spinner) return;
            spinner.classList.add('d-none');
            spinner.classList.remove('d-block');
          };
          const showSmsNoResults = () => {
            hideSearchSpinner();
            if (!resultsDiv) return;
            resultsDiv.innerHTML = '';
            resultsDiv.classList.remove('d-none');
            resultsDiv.classList.add('d-block');
            const noResultsP = document.createElement('p');
            noResultsP.classList.add('text-center');
            noResultsP.textContent = 'No se encontraron resultados.';
            resultsDiv.appendChild(noResultsP);
          };

          // Sin mensajes: esperar el 2FA con el spinner. No pintar el aviso vacío en el medio.
          if (!smsMessages.length && shouldCheck2FA) {
            checkAndDisplay2FACode(emailToCheck, token).then((hasContent) => {
              if (token !== searchToken) return;
              if (hasContent) {
                hideSearchSpinner();
                if (resultsDiv) {
                  resultsDiv.classList.remove('d-none');
                  resultsDiv.classList.add('d-block');
                }
                return;
              }
              showSmsNoResults();
            });
            return;
          }

          hideSearchSpinner();
          if (smsMessages.length) {
            renderSMSMessages(smsMessages, mail.sms_config_phone, mail.email_searched);
            if (shouldCheck2FA) {
              checkAndDisplay2FACode(emailToCheck, token);
            }
            return;
          }
          showSmsNoResults();
          return;
        }

        // Si hay resultados de correo, ocultar el spinner
        if (spinner) {
          spinner.classList.add('d-none');
          spinner.classList.remove('d-block');
        }
        
        // Verificar si hay código 2FA para el correo buscado (SOLO si es servicio SMS)
        // Usar setTimeout para asegurar que los resultados se rendericen primero
        if (emailSearched) {
          if (isImap2DynamicPage) {
            // Página dinámica de IMAP2: usar función específica de IMAP2
            const imapServerId = ajaxSearchForm.getAttribute("data-imap-server-id");
            setTimeout(() => {
              if (token !== searchToken) return;
              checkAndDisplayImap2TwoFACode(emailSearched, parseInt(imapServerId), token);
            }, 200);
          }
        }

        // Lógica normal para correos
        const regexDict = mail.regex_matches;
        const mailDateFormatted = mail.formatted_date || "";
        const filterMatched = mail.filter_matched === true;


        let mailContentContainer = document.createElement('div');
        let hasMailContent = false;
        
        if (mail.html) {
          mailContentContainer.innerHTML = mail.html;
          ensureEmbeddedFormFieldNames(mailContentContainer);
          mailContentContainer.classList.add('mail-content');
          mailContentContainer.classList.add('scaled-content');
          hasMailContent = true;
        } else if (mail.text) {
          const pre = document.createElement('pre');
          pre.textContent = mail.text;
          mailContentContainer.appendChild(pre);
          hasMailContent = true;
        }
        if(filterMatched) {
          mailContentContainer.classList.add('filter-match');
        }

        if (resultsDiv) {
          resultsDiv.innerHTML = ''; // Limpiar SIEMPRE antes de añadir

          const regexWillRender = (regexDict && Object.keys(regexDict).length > 0);
          const hasFilterContent = hasMailContent;
          const filterCode = String(mail.filter_code || '').trim();

          function appendFilterHtmlView() {
            const mainContainer = document.createElement('div');
            mainContainer.classList.add('regex-result-container');
            mainContainer.classList.add('text-center');
            mainContainer.appendChild(mailContentContainer);
            if (mailDateFormatted) {
              const pDateOnly = document.createElement('p');
              pDateOnly.classList.add('regex-result-date-only');
              const parts = mailDateFormatted.split('  ');
              if (parts.length === 2) {
                const [datePart, timePart] = parts;
                pDateOnly.innerHTML = `Fecha: <span class="date-part">${escapeHtml(datePart)}</span>&nbsp;&nbsp;&nbsp;&nbsp;<span class="time-part">${escapeHtml(timePart)}</span>`;
              } else {
                pDateOnly.textContent = `Fecha: ${mailDateFormatted}`;
              }
              mainContainer.appendChild(pDateOnly);
            }
            resultsDiv.appendChild(mainContainer);
          }

          if (mail.is_button_2fa && data.twofa && data.twofa.code) {
            // 2FA se pinta al final, junto con SMS si viene extra.
          } else if (filterMatched) {
            if (filterCode) {
              const codeEl = renderCodeResult(filterCode, mailDateFormatted);
              if (codeEl) {
                resultsDiv.appendChild(codeEl);
              } else if (hasFilterContent) {
                appendFilterHtmlView();
              }
            } else if (hasFilterContent) {
              appendFilterHtmlView();
            }
            appendPasswordResetAfterPrimary(resultsDiv, mail);
            appendStackedRegexMatches(resultsDiv, mail, true);
          } else if (regexWillRender) {
            const regexElement = renderRegexMatches(
              regexDict,
              mailDateFormatted,
              mail.regex_link_actions,
              mail.regex_match_dates
            );
            if (regexElement) {
              resultsDiv.appendChild(regexElement);
            }
          } else if (hasFilterContent) {
            appendFilterHtmlView();
          }

          if (!isImap2DynamicPage && data.extra_sms && data.extra_sms.sms_messages && data.extra_sms.sms_messages.length) {
            renderSMSMessages(data.extra_sms.sms_messages, data.extra_sms.sms_config_phone, emailSearched, true);
          }
          if (!isImap2DynamicPage && data.twofa && data.twofa.code) {
            display2FACode(data.twofa.code, data.twofa.time_remaining, emailSearched);
          } else if (!isImap2DynamicPage && isSelectedServiceSMS()) {
            setTimeout(() => {
              if (token !== searchToken) return;
              checkAndDisplay2FACode(emailSearched, token, null);
            }, 200);
          }

          resultsDiv.classList.remove('d-none');
          resultsDiv.classList.add('d-block');
          attachCopyButtonListener();
        }
      })
      .catch(err => {
        if (!err || err.name === "AbortError" || token !== searchToken) return;
        if (spinner) {
          spinner.classList.add('d-none');
          spinner.classList.remove('d-block');
        }
        if (resultsDiv) {
          resultsDiv.classList.remove('d-none');
          resultsDiv.classList.add('d-block');
          // Ajuste => sin "Error de red:", solo el mensaje en grande
          const errorDiv = document.createElement('div');
          errorDiv.className = 'text-danger error-message-large';
          errorDiv.textContent = escapeHtml(err.message);
          resultsDiv.innerHTML = '';
          resultsDiv.appendChild(errorDiv);
        }
      })
      .finally(() => {
        if (token === searchToken) isSubmitting = false;
      });
    });
  }

  function setCopyButtonState(btn, label, isError) {
    if (btn.classList.contains('regex-result-copy-icon')) {
      const icon = btn.querySelector('i');
      let iconName = 'fa-copy';
      if (isError) iconName = 'fa-xmark';
      else if (label === (btn.getAttribute('data-done-label') || '')) iconName = 'fa-check';
      if (icon) icon.className = 'fas ' + iconName + ' regex-btn-icon';
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
      return;
    }
    fillButtonLabel(btn, label);
  }

  function redActionIcon(label) {
    const plain = String(label || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (plain.indexOf('hogar') !== -1) return 'fa-house';
    if (plain.indexOf('viaje') !== -1) return 'fa-plane';
    if (plain.indexOf('contrasena') !== -1) return 'fa-key';
    if (plain.indexOf('inicio de sesion') !== -1) return 'fa-right-to-bracket';
    return '';
  }

  function fillButtonLabel(btn, label, iconClass) {
    const span = btn.querySelector('.regex-btn-label');
    if (span) {
      span.textContent = label;
      return;
    }
    btn.textContent = '';
    if (iconClass) {
      const icon = document.createElement('i');
      icon.className = 'fas ' + iconClass + ' regex-btn-icon';
      icon.setAttribute('aria-hidden', 'true');
      btn.appendChild(icon);
    }
    const text = document.createElement('span');
    text.className = 'regex-btn-label';
    text.textContent = label;
    btn.appendChild(text);
  }

  window.renderCodeResult = function(code, mailDateFormatted, options) {
    options = options || {};
    const codeStr = unwrapAdminRedirectUrl(code);
    if (!codeStr) {
      return null;
    }

    const openUrl = toOpenableHttpUrl(codeStr) || codeStr;
    const isLink = /^(https?:\/\/|www\.)/i.test(openUrl);
    const isNetflixApprove = !!options.netflixApprove && isLink;
    const approveLabel = options.actionLabel || 'Aprobar';
    const MAX_LEN = 50;
    let displayText = isLink ? openUrl : codeStr;
    if (displayText.length > MAX_LEN) {
      displayText = displayText.slice(0, MAX_LEN - 3) + '...';
    }

    const divContainer = document.createElement('div');
    divContainer.classList.add('regex-result-container');
    divContainer.classList.add('text-center');
    if (isNetflixApprove) {
      divContainer.classList.add('regex-result-container--netflix-approve');
    }

    if (!isNetflixApprove && !isLink) {
      const codeRow = document.createElement('div');
      codeRow.classList.add('regex-result-code-row');

      const strongCode = document.createElement('strong');
      strongCode.classList.add('regex-result-code');
      strongCode.id = 'regex-code';
      strongCode.textContent = displayText;
      codeRow.appendChild(strongCode);

      const copyButton = document.createElement('button');
      copyButton.classList.add('btn', 'btn-search', 'btn-rounded', 'regex-result-copy-btn', 'twofa-copy-btn');
      copyButton.id = 'copyRegexBtn';
      copyButton.setAttribute('data-valor', codeStr);
      copyButton.textContent = 'Copiar';
      copyButton.setAttribute('data-idle-label', 'Copiar');
      copyButton.setAttribute('data-done-label', 'COPIADO');
      codeRow.appendChild(copyButton);
      divContainer.appendChild(codeRow);
    } else if (!isNetflixApprove) {
      const pCode = document.createElement('p');
      pCode.classList.add('regex-result-code');

      const strongCode = document.createElement('strong');
      strongCode.id = 'regex-code';
      strongCode.textContent = displayText;

      pCode.appendChild(strongCode);
      divContainer.appendChild(pCode);
    }

    if (isNetflixApprove || isLink) {
    const buttonsContainer = document.createElement('div');
    buttonsContainer.classList.add('mt-05');
    if (isNetflixApprove) {
      buttonsContainer.classList.add('regex-result-actions');
    }

    const copyButton = document.createElement('button');
    copyButton.classList.add('btn', 'btn-search', 'btn-rounded', 'regex-result-copy-btn');
    copyButton.id = 'copyRegexBtn';
    copyButton.setAttribute('data-valor', isLink ? openUrl : codeStr);
    copyButton.textContent = 'Copiar';

    if (isNetflixApprove) {
      copyButton.classList.add('regex-result-copy-icon');
      copyButton.textContent = '';
      copyButton.setAttribute('data-idle-label', 'Copiar link');
      copyButton.setAttribute('data-done-label', 'Link copiado');
      copyButton.setAttribute('aria-label', 'Copiar link');
      copyButton.setAttribute('title', 'Copiar link');
      const copyIcon = document.createElement('i');
      copyIcon.className = 'fas fa-copy regex-btn-icon';
      copyIcon.setAttribute('aria-hidden', 'true');
      copyButton.appendChild(copyIcon);
      const approveButton = document.createElement('a');
      approveButton.classList.add('btn', 'btn-search', 'btn-rounded', 'regex-result-approve-btn');
      approveButton.id = 'openLinkBtn';
      approveButton.href = openUrl;
      approveButton.target = '_blank';
      approveButton.rel = 'noopener noreferrer';
      approveButton.setAttribute('data-link', openUrl);
      fillButtonLabel(approveButton, approveLabel, redActionIcon(approveLabel));
      const resetPlain = String(approveLabel || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      if (resetPlain.indexOf('contrasena') !== -1 || resetPlain.indexOf('restablece') !== -1) {
        approveButton.classList.add('regex-result-approve-btn--wide');
        divContainer.classList.add('regex-result-container--wide-cta');
      }
      buttonsContainer.appendChild(approveButton);
      buttonsContainer.appendChild(copyButton);
    } else {
      buttonsContainer.appendChild(copyButton);
      if (isLink) {
        const openLinkButton = document.createElement('a');
        openLinkButton.classList.add('btn', 'btn-search', 'btn-rounded', 'regex-result-open-link-btn');
        openLinkButton.id = 'openLinkBtn';
        openLinkButton.href = openUrl;
        openLinkButton.target = '_blank';
        openLinkButton.rel = 'noopener noreferrer';
        openLinkButton.setAttribute('data-link', openUrl);
        openLinkButton.textContent = 'Abrir Enlace';
        buttonsContainer.appendChild(openLinkButton);
      }
    }

    divContainer.appendChild(buttonsContainer);
    }

    if (mailDateFormatted) {
      const pDate = document.createElement('p');
      pDate.classList.add('regex-result-date');
      const parts = mailDateFormatted.split('  ');
      if (parts.length === 2) {
        const [datePart, timePart] = parts;
        pDate.innerHTML = `Fecha: <span class="date-part">${escapeHtml(datePart)}</span>&nbsp;&nbsp;&nbsp;&nbsp;<span class="time-part">${escapeHtml(timePart)}</span>`;
      } else {
        pDate.textContent = `Fecha: ${mailDateFormatted}`;
      }
      divContainer.appendChild(pDate);
    }

    return divContainer;
  };

  // Hacer disponible globalmente para páginas dinámicas
  function allowStackedNetflixRegex() {
    const root = document.querySelector('.search-page-container');
    if (!root) return false;
    if (root.classList.contains('codigos2-page')) return true;
    return root.getAttribute('data-is-user-logged-in') === 'true';
  }

  function isPasswordResetActionLabel(label) {
    const plain = String(label || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    return plain.indexOf('contrasena') !== -1 || plain.indexOf('restablece') !== -1;
  }

  function firstRegexMatchValue(list) {
    if (!Array.isArray(list) || !list.length) return null;
    let value = list[0];
    if (Array.isArray(value)) {
      value = value.join('');
    } else {
      value = String(value);
    }
    return value;
  }

  function appendPasswordResetAfterPrimary(resultsDiv, mail) {
    if (!allowStackedNetflixRegex() || !resultsDiv || !mail) return;
    const actions = mail.regex_link_actions || [];
    const matches = mail.regex_matches || {};
    const reset = actions.filter(function (action) {
      return action && isPasswordResetActionLabel(action.label);
    });
    if (!reset.length) return;
    const wrap = document.createElement('div');
    wrap.className = 'regex-results-stack';
    reset.forEach(function (action) {
      const list = matches[action.id] || matches[String(action.id)];
      const value = firstRegexMatchValue(list);
      if (!value) return;
      const el = renderCodeResult(value, '', {
        netflixApprove: true,
        actionLabel: action.label || 'Restablece tu contraseña'
      });
      if (el) wrap.appendChild(el);
    });
    if (wrap.childNodes.length) {
      resultsDiv.appendChild(wrap);
    }
  }

  function isRegexLinkValue(value) {
    return /^(https?:\/\/|www\.)/i.test(String(value || ''));
  }

  function appendStackedRegexMatches(resultsDiv, mail, skipPasswordReset) {
    if (!resultsDiv || !mail) return;
    const matches = Object.assign({}, mail.regex_matches || {});
    if (!Object.keys(matches).length) return;
    let actions = mail.regex_link_actions || [];
    if (skipPasswordReset) {
      actions.forEach(function (action) {
        if (!action || !isPasswordResetActionLabel(action.label)) return;
        delete matches[action.id];
        delete matches[String(action.id)];
      });
      actions = actions.filter(function (action) {
        return action && !isPasswordResetActionLabel(action.label);
      });
    }
    const el = renderRegexMatches(matches, mail.formatted_date || '', actions, mail.regex_match_dates);
    if (el) resultsDiv.appendChild(el);
  }

  window.renderRegexMatches = function(regexMatches, mailDateFormatted, linkActions, matchDates) {
    if (!regexMatches || typeof regexMatches !== 'object') {
      return null;
    }
    matchDates = matchDates || {};

    function dateForId(id) {
      if (id == null) return mailDateFormatted || '';
      const key = String(id);
      return matchDates[key] || matchDates[id] || mailDateFormatted || '';
    }

    const actionById = {};
    (linkActions || []).forEach(function (action) {
      if (!action || action.id == null) return;
      actionById[String(action.id)] = action.label || 'Aprobar';
    });

    const rows = [];
    const used = {};
    (linkActions || []).forEach(function (action) {
      if (!action || action.id == null) return;
      const list = regexMatches[action.id] || regexMatches[String(action.id)];
      const value = firstRegexMatchValue(list);
      if (!value) return;
      rows.push({ id: String(action.id), value: value, label: action.label || 'Aprobar' });
      used[String(action.id)] = true;
    });
    for (const rId in regexMatches) {
      if (used[String(rId)]) continue;
      const list = regexMatches[rId];
      const value = firstRegexMatchValue(list);
      if (!value) continue;
      rows.push({ id: String(rId), value: value, label: actionById[String(rId)] || '' });
      used[String(rId)] = true;
    }
    if (!rows.length) return null;

    rows.sort(function (a, b) {
      const aLink = isRegexLinkValue(a.value) || !!a.label;
      const bLink = isRegexLinkValue(b.value) || !!b.label;
      if (aLink === bLink) return 0;
      return aLink ? 1 : -1;
    });

    if (rows.length === 1) {
      return renderCodeResult(rows[0].value, dateForId(rows[0].id), {
        netflixApprove: !!rows[0].label,
        actionLabel: rows[0].label
      });
    }

    const wrap = document.createElement('div');
    wrap.className = 'regex-results-stack';
    rows.forEach(function (row) {
      const el = renderCodeResult(row.value, dateForId(row.id), {
        netflixApprove: !!row.label,
        actionLabel: row.label
      });
      if (el) wrap.appendChild(el);
    });
    return wrap.childNodes.length ? wrap : null;
  };

  // Hacer disponible globalmente para páginas dinámicas
  window.attachCopyButtonListener = function() {
    document.querySelectorAll(".regex-result-copy-btn").forEach(function (copyBtn) {
      if (copyBtn.getAttribute("data-copy-wired") === "1") return;
      copyBtn.setAttribute("data-copy-wired", "1");
      copyBtn.addEventListener("click", function() {
        const valorACopiar = copyBtn.getAttribute("data-valor") || "";
        const idleLabel = copyBtn.getAttribute("data-idle-label") || "COPIAR";
        const doneLabel = copyBtn.getAttribute("data-done-label") || "COPIADO";
        copyTextToClipboard(valorACopiar)
          .then(() => {
            setCopyButtonState(copyBtn, doneLabel, false);
            copyBtn.classList.add('copied-state');
            setTimeout(() => {
              setCopyButtonState(copyBtn, idleLabel, false);
              copyBtn.classList.remove('copied-state');
            }, 2000);
          })
          .catch((err) => {
            setCopyButtonState(copyBtn, "ERROR", true);
            copyBtn.classList.add('error-state');
            setTimeout(() => {
              setCopyButtonState(copyBtn, idleLabel, false);
              copyBtn.classList.remove('error-state');
            }, 2000);
          });
      });
    });

    document.querySelectorAll("#openLinkBtn, a.regex-result-approve-btn, .regex-result-open-link-btn").forEach(function (openLinkBtn) {
      if (openLinkBtn.getAttribute("data-open-wired") === "1") return;
      openLinkBtn.setAttribute("data-open-wired", "1");
      openLinkBtn.addEventListener("click", function(e) {
        const link = openLinkBtn.getAttribute("data-link") || openLinkBtn.getAttribute("href");
        const openUrl = toOpenableHttpUrl(link) || link;
        if (!openUrl) return;
        const native = (window.NativeAppBridge && typeof NativeAppBridge.openExternal === "function")
          || (window.AndroidAppBridge && typeof AndroidAppBridge.openExternal === "function");
        if (native) {
          e.preventDefault();
          openExternalLink(openUrl);
          return;
        }
        if (openLinkBtn.tagName !== "A") {
          e.preventDefault();
          openExternalLink(openUrl);
        }
      });
    });
  }

  function copyTextToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    } else {
      return new Promise((resolve, reject) => {
        const textArea = document.createElement("textarea");
        textArea.value = text;
        textArea.classList.add("hidden-textarea");
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        const successful = document.execCommand("copy");
        document.body.removeChild(textArea);
        if (successful) {
          resolve();
        } else {
          reject(new Error("Fallback: No se pudo copiar el texto."));
        }
      });
    }
  }

  function renderSMSMessages(messages, smsConfigPhone, emailSearched, append) {
    if (!resultsDiv) return;
    
    if (!append) {
      resultsDiv.innerHTML = '';
    }
    resultsDiv.classList.remove('d-none');
    resultsDiv.classList.add('d-block');
    
    if (!messages || messages.length === 0) {
      const noMessages = document.createElement('p');
      noMessages.textContent = 'No se encontraron mensajes.';
      noMessages.classList.add('text-center');
      noMessages.id = 'no-sms-messages';
      resultsDiv.appendChild(noMessages);
      return;
    }
    
    // Crear contenedor principal
    const container = document.createElement('div');
    container.classList.add('regex-result-container', 'text-center');
    
    // Si hay solo 1 código, mostrarlo como antes
    if (messages.length === 1) {
      const firstMessage = messages[0];
      const messageText = firstMessage.message_body || '';
      
      const codeRow = document.createElement('div');
      codeRow.classList.add('regex-result-code-row');

      const strongCode = document.createElement('strong');
      strongCode.classList.add('regex-result-code');
      strongCode.id = "regex-code";
      strongCode.textContent = messageText;
      codeRow.appendChild(strongCode);

      const copyButton = document.createElement('button');
      copyButton.classList.add('btn', 'btn-search', 'btn-rounded', 'regex-result-copy-btn', 'twofa-copy-btn');
      copyButton.id = "copyRegexBtn";
      copyButton.setAttribute("data-valor", messageText);
      copyButton.setAttribute('data-idle-label', 'Copiar');
      copyButton.setAttribute('data-done-label', 'COPIADO');
      copyButton.textContent = "Copiar";
      codeRow.appendChild(copyButton);
      container.appendChild(codeRow);
      
      // Si hay fecha, mostrarla
      if (firstMessage.created_at) {
        const pDate = document.createElement('p');
        pDate.classList.add('regex-result-date');
        // Formatear fecha: convertir "30/11/2025|01:48 AM" a "30/11/2025 01:48 AM"
        const formattedDate = firstMessage.created_at.replace('|', ' ');
        pDate.textContent = `Fecha: ${formattedDate}`;
        container.appendChild(pDate);
      }
    } else {
      // Si hay múltiples códigos (hasta 15), mostrar cada uno con código, botón copiar y fecha en la misma línea
      messages.forEach((msg, index) => {
        const messageText = msg.message_body || '';
        
        // Contenedor para cada código - flexbox para alinear en línea
        const codeContainer = document.createElement('div');
        codeContainer.classList.add('sms-code-container');
        
        // Código
        const strongCode = document.createElement('strong');
        strongCode.classList.add('regex-result-code', 'sms-code-text');
        strongCode.textContent = messageText;
        codeContainer.appendChild(strongCode);
        
        // Botón Copiar
        const copyButton = document.createElement('button');
        copyButton.classList.add('btn', 'btn-search', 'btn-rounded', 'regex-result-copy-btn', 'sms-copy-btn');
        copyButton.setAttribute("data-valor", messageText);
        copyButton.textContent = "Copiar";
        
        // Agregar listener directamente al botón usando la misma función que el botón único
        copyButton.addEventListener('click', function() {
          const valorACopiar = this.getAttribute("data-valor") || "";
          if (valorACopiar) {
            copyTextToClipboard(valorACopiar)
              .then(() => {
                const originalText = this.textContent;
                this.textContent = "COPIADO";
                this.classList.add('copied-state');
                
                setTimeout(() => {
                  this.textContent = originalText;
                  this.classList.remove('copied-state');
                }, 2000);
              })
              .catch((err) => {
                const originalText = this.textContent;
                this.textContent = "ERROR";
                this.classList.add('error-state');
                
                setTimeout(() => {
                  this.textContent = originalText;
                  this.classList.remove('error-state');
                }, 2000);
              });
          }
        });
        
        codeContainer.appendChild(copyButton);
        
        // Fecha y hora - en la misma línea
        if (msg.created_at) {
          const spanDate = document.createElement('span');
          spanDate.classList.add('regex-result-date', 'sms-date-text');
          // Formatear fecha: convertir "30/11/2025|01:48 AM" a "30/11/2025 01:48 AM"
          const formattedDate = msg.created_at.replace('|', ' ');
          spanDate.textContent = formattedDate;
          codeContainer.appendChild(spanDate);
        }
        
        container.appendChild(codeContainer);
      });
    }
    
    resultsDiv.appendChild(container);
    
    // Si solo hay un mensaje, adjuntar listener para el botón copiar
    if (messages.length === 1) {
      attachCopyButtonListener();
    }
  }

  // Función decideIconPath (movida de search.html)
  function decideIconPath(fileName){
    if (!fileName) return ''; // Añadir chequeo por si acaso
    const lower = fileName.toLowerCase();
    if (lower.startsWith("gif")) {
      return "/static/images/gifs/" + fileName;
    }
    return "/static/images/" + fileName;
  }

  // Quitar overlay de carga al terminar
  window.addEventListener("load", () => {
    const overlay = document.getElementById("loading-overlay");
    if (overlay) {
      overlay.classList.add('d-none');
      overlay.classList.remove('d-block');
    }
    document.body.classList.remove('d-none');
    document.body.classList.add('d-block');
  });

  // Verificar si la función existe antes de llamarla
  if (typeof setupVolverButton === 'function') {
    const btnVolverPanelTop = document.getElementById("btnVolverPanelTop"); 
    const btnVolverPanelBottom = document.getElementById("btnVolverPanelBottom"); 
  
    if(btnVolverPanelTop) { 
        setupVolverButton(btnVolverPanelTop);
    }
    if(btnVolverPanelBottom) { 
        setupVolverButton(btnVolverPanelBottom);
    }
  } // Fin de la verificación de setupVolverButton

  // --- Reenvío Código 2FA (Página Verificar Credenciales) ---
  const resendBtnCreds = document.getElementById("resendCodeCredsBtn");
  const resendMsgCreds = document.getElementById("resendCredsMsg");
  let resendCredsTimeout;

  if (resendBtnCreds && resendMsgCreds) {
      resendBtnCreds.addEventListener("click", function() {
          // Deshabilitar botón y limpiar mensaje anterior
          resendBtnCreds.disabled = true;
          resendMsgCreds.textContent = "Enviando...";
          resendMsgCreds.classList.add("text-waiting");
          resendMsgCreds.classList.remove("text-success-msg", "text-error-msg");
          clearTimeout(resendCredsTimeout);

          fetch("/admin/resend_2fa_code_for_creds", {
              method: "POST",
              headers: {
                  "Content-Type": "application/json",
                  "X-CSRFToken": getCsrfToken()
              },
          })
          .then(response => {
              if (!response.ok) {
                  return response.json().then(errData => { throw new Error(errData.message || `Error ${response.status}`); });
              }
              return response.json();
          })
          .then(data => {
              if (data.status === "ok") {
                  resendMsgCreds.textContent = "Código reenviado.";
                  resendMsgCreds.classList.remove("text-waiting", "text-error-msg");
                  resendMsgCreds.classList.add("text-success-msg");
                  // Iniciar cooldown (ej. 60 segundos)
                  let seconds = 60;
                  resendBtnCreds.textContent = `Reenviar (${seconds}s)`;
                  resendCredsTimeout = setInterval(() => {
                      seconds--;
                      if (seconds > 0) {
                          resendBtnCreds.textContent = `Reenviar (${seconds}s)`;
                      } else {
                          clearInterval(resendCredsTimeout);
                          resendBtnCreds.disabled = false;
                          resendBtnCreds.textContent = "Reenviar código";
                          resendMsgCreds.textContent = "";
                      }
                  }, 1000);
              } else {
                  throw new Error(data.message || "Error desconocido al reenviar");
              }
          })
          .catch(err => {
              resendMsgCreds.textContent = `Error: ${err.message}`;
              resendMsgCreds.classList.remove("text-waiting", "text-success-msg");
              resendMsgCreds.classList.add("text-error-msg");
              resendBtnCreds.disabled = false; // Habilitar de nuevo si hay error
              resendBtnCreds.textContent = "Reenviar código";
          });
      });
  }

  // --- INICIO: Navegación genérica con data-url --- 
  document.body.addEventListener('click', function(event) {
    // ⭐ CORREGIDO: Usar verificación segura para event.target.closest
    if (!event || !event.target || typeof event.target.closest !== 'function') {
      return;
    }
    
    // Busca el botón (o enlace) más cercano que tenga data-url
    const targetButton = event.target.closest('[data-url]'); 
    
    if (targetButton && targetButton.dataset.url) {
      // Prevenir comportamiento por defecto si es un enlace <a>
      if (targetButton.tagName === 'A') {
        event.preventDefault(); 
      }
      // Navegar a la URL especificada
      window.location.href = targetButton.dataset.url;
    }
  });
  // --- FIN: Navegación genérica con data-url --- 

  // --- Manejo del botón Exportar Configuración (CON FETCH y mejor manejo de errores) ---
  const btnExportConfig = document.getElementById('btnExportConfig');
  const exportSecurityCodeInput = document.getElementById('exportSecurityCode');
  const exportUrlBase = "/admin/export_config"; 

  if (btnExportConfig && exportSecurityCodeInput) {
      btnExportConfig.addEventListener('click', function() {
          const code = exportSecurityCodeInput.value.trim();
          if (!code) {
              alert('Por favor, ingresa el código de seguridad para exportar.');
              exportSecurityCodeInput.focus();
              return;
          }
          const exportUrl = `${exportUrlBase}?security_code=${encodeURIComponent(code)}`;
          
          fetch(exportUrl, {
              method: 'GET',
              headers: { }
          })
          .then(response => {
              // Si la respuesta NO es OK (ej: 401, 500, etc.)
              if (!response.ok) {
                  // Intentamos leer el cuerpo como JSON para obtener el mensaje de error
                  return response.json().then(errData => {
                      // Lanzamos un error con el mensaje del servidor o uno genérico
                      throw new Error(errData.error || `Error del servidor (${response.status})`);
                  }).catch(() => {
                      // Si el cuerpo no era JSON (ej: redirección inesperada o error HTML)
                      throw new Error(`Error del servidor (${response.status}) o respuesta inesperada.`);
                  });
              }
              // Si la respuesta ES OK (200), procedemos a descargar
              const contentType = response.headers.get("content-type");
              if (contentType && contentType.indexOf("application/json") !== -1) {
                 // Devolvemos el blob directamente para el siguiente .then()
                 return response.blob(); 
              } else {
                 throw new Error('La respuesta recibida no es JSON.');
              }
          })
          .then(blob => {
              // Este .then() solo se ejecuta si la respuesta fue OK y es JSON/blob
              const url = URL.createObjectURL(blob);
              const tempLink = document.createElement('a');
              tempLink.href = url;
              tempLink.setAttribute('download', 'proyectoimap_config.json');
              tempLink.classList.add('d-none');
              document.body.appendChild(tempLink);
              tempLink.click();
              document.body.removeChild(tempLink);
              URL.revokeObjectURL(url); 
          })
          .catch(err => {
              // Capturamos TODOS los errores (de red, de servidor, de parseo)
              // Mostramos el mensaje específico del error que lanzamos antes
              alert(`Error al exportar la configuración: ${err.message}`); 
          });
      });
  }
  // --- Fin Manejo Exportar ---

  // --- NUEVO: Listener para Limpiar Log de Activadores ---
  const btnClearLog = document.getElementById('btnClearTriggerLogBtn');
  if (btnClearLog) {
      btnClearLog.addEventListener('click', function() {
          if (!confirm('¿Estás seguro de que deseas limpiar TODO el log de activadores? Esta acción no se puede deshacer.')) {
              return;
          }
          
          const csrfToken = getCsrfToken(); 
          if (!csrfToken) {
              alert('Error: No se pudo encontrar el token CSRF.');
              return;
          }

          fetch('/admin/clear_trigger_log', {
              method: 'POST',
              headers: {
                  'Content-Type': 'application/json',
                  'X-CSRFToken': csrfToken
              },
              body: JSON.stringify({})
          })
          .then(response => {
              if (response.ok) {
                  return response.json(); 
              } else {
                  return response.json().then(errData => {
                      throw new Error(errData.message || `Error ${response.status}: ${response.statusText}`);
                  }).catch(() => {
                      throw new Error(`Error ${response.status}: ${response.statusText}`);
                  });
              }
          })
          .then(data => {
              if (data.success) {
                  if (data.deleted_count > 0) {
                      alert('Logs de activadores limpiados correctamente. Se eliminaron ' + data.deleted_count + ' registros.');
                  } else {
                      alert('Logs de activadores limpiados correctamente. No había registros para eliminar.');
                  }
              } else {
                  alert('Error al limpiar log: ' + (data.message || 'Error desconocido'));
              }
          })
          .catch(error => {
              alert('Error de red o del servidor al limpiar el log: ' + error.message);
          });
      });
  }
  // --- FIN: Listener para Limpiar Log ---

  // Validar que el valor sea un email (evitar pasar URLs por error)
  function isValidEmailFor2FA(str) {
    if (!str || typeof str !== 'string') return false;
    const s = str.trim().toLowerCase();
    if (s.startsWith('http://') || s.startsWith('https://') || s.startsWith('/')) return false;
    return s.includes('@') && s.includes('.');
  }

  // ✅ NUEVO: Función para verificar y mostrar código 2FA de IMAP2 (específico para páginas dinámicas)
  async function checkAndDisplayImap2TwoFACode(email, imapServerId, liveToken) {
    if (!email || !imapServerId || !isValidEmailFor2FA(email)) {
      return Promise.resolve(false);
    }
    
    try {
      const response = await fetch(`/api/imap2/${imapServerId}/2fa/code/${encodeURIComponent(email)}`);
      if (liveToken != null && liveToken !== searchToken) return false;
      
      // Si es 204 (No Content), significa que no hay configuración 2FA (no es un error)
      if (response.status === 204) {
        return Promise.resolve(false); // Retornar false para indicar que no hay contenido 2FA
      }
      
      // Si la respuesta no es exitosa, manejar el error
      if (!response.ok) {
        // Si es 404, también significa que no hay configuración 2FA (compatibilidad con versiones anteriores)
        if (response.status === 404) {
          return Promise.resolve(false); // Retornar false para indicar que no hay contenido 2FA
        }
        
        // Para otros errores, no mostrar nada (es página pública)
        return Promise.resolve(false);
      }
      
      const data = await response.json();
      
      if (data.success && data.code) {
        display2FACode(data.code, data.time_remaining, email);
        return Promise.resolve(true); // Retornar true para indicar que se mostró contenido (código 2FA)
      }
      return Promise.resolve(false); // No hay contenido
    } catch (error) {
      // Si hay un error de red u otro error, retornar false
      return Promise.resolve(false);
    }
  }
  
  // Función helper para verificar si el servicio seleccionado es SMS
  function selectedButtonOffersExtraConsult() {
    const serviceId = document.getElementById("selectedServiceId");
    if (!serviceId || !serviceId.value) return false;
    const selectedButton = document.querySelector(`.service-btn[data-service-id="${serviceId.value}"]`);
    if (!selectedButton || selectedButton.getAttribute("data-visibility-mode") === "sms") return false;
    return selectedButton.getAttribute("data-consult-extra") === "1";
  }

  function isSelectedServiceSMS() {
    const serviceId = document.getElementById("selectedServiceId");
    if (!serviceId || !serviceId.value) {
      return false;
    }
    const selectedServiceId = serviceId.value;
    // Buscar el botón del servicio seleccionado
    const selectedButton = document.querySelector(`.service-btn[data-service-id="${selectedServiceId}"]`);
    if (!selectedButton) {
      return false;
    }
    // Verificar si tiene data-visibility-mode="sms"
    return selectedButton.getAttribute("data-visibility-mode") === "sms";
  }

  // ✅ Función para verificar y mostrar código 2FA (SOLO para servicios SMS)
  async function checkAndDisplay2FACode(email, liveToken, serviceId) {
    if (!email) {
      return Promise.resolve();
    }
    if (!isValidEmailFor2FA(email)) {
      return Promise.resolve(false); // No hacer petición si no es un email válido (evita 404 con URLs)
    }
    
    // El botón SMS sigue igual. Los demás solo si el servidor autorizó el 2FA del botón.
    if (!isSelectedServiceSMS() && !serviceId) {
      return Promise.resolve(false);
    }
    
    try {
      let twofaUrl = `/api/2fa/code/${encodeURIComponent(email)}`;
      if (serviceId) twofaUrl += `?service_id=${encodeURIComponent(serviceId)}`;
      const response = await fetch(twofaUrl);
      if (liveToken != null && liveToken !== searchToken) return false;
      
      // Si es 204 (No Content), significa que no hay configuración 2FA (no es un error)
      if (response.status === 204) {
        return Promise.resolve(false); // Retornar false para indicar que no hay contenido 2FA
      }
      
      // Si la respuesta no es exitosa, manejar el error
      if (!response.ok) {
        // Si es 404, también significa que no hay configuración 2FA (compatibilidad con versiones anteriores)
        if (response.status === 404) {
          return Promise.resolve(false); // Retornar false para indicar que no hay contenido 2FA
        }
        
        let errorMessage = 'No tienes permiso al consultar este correo. Contacta al administrador.';
        try {
          const errorData = await response.json();
          if (errorData.error) {
            errorMessage = errorData.error;
          }
        } catch (e) {
          // Si no se puede parsear como JSON, usar el mensaje por defecto
        }

        const resultsBox = document.getElementById('search-results') || document.getElementById('results');
        const alreadyShown = resultsBox && resultsBox.children.length > 0;
        if (alreadyShown) {
          return Promise.resolve(false);
        }
        // En usuarios logueados, si no hay código, queda "No se encontraron resultados".
        // El rojo de permiso lo pone la búsqueda, no este seguimiento.
        if (!isSelectedServiceSMS()) {
          return Promise.resolve(false);
        }
        if (errorMessage !== 'No tienes permiso para consultar 2FA.') {
          return Promise.resolve(false);
        }
        if (resultsBox) {
          resultsBox.innerHTML = '';
          const errorDiv = document.createElement('p');
          errorDiv.id = 'twofa-error-message';
          errorDiv.className = 'text-danger text-center';
          errorDiv.classList.add('twofa-error-message');
          errorDiv.textContent = errorMessage;
          resultsBox.appendChild(errorDiv);
        }
        return Promise.resolve(true);
      }
      
      const data = await response.json();
      
      if (data.success && data.code) {
        display2FACode(data.code, data.time_remaining, email);
        return Promise.resolve(true); // Retornar true para indicar que se mostró contenido (código 2FA)
      } else if (data.error) {
        // Si hay un error en la respuesta, prepararlo pero NO mostrar el contenedor todavía
        // El código que llama a esta función manejará la visibilidad del contenedor
        const resultsDiv = document.getElementById('search-results') || document.getElementById('results');
        if (resultsDiv) {
          resultsDiv.innerHTML = '';
          const errorDiv = document.createElement('p');
          errorDiv.id = 'twofa-error-message';
          errorDiv.className = 'text-danger text-center';
          errorDiv.classList.add('twofa-error-message');
          errorDiv.textContent = data.error;
          resultsDiv.appendChild(errorDiv);
        }
        return Promise.resolve(true); // Retornar true para indicar que se mostró contenido (error)
      }
      return Promise.resolve(false); // No hay contenido
    } catch (error) {
      // Si hay un error de red u otro error, retornar false para permitir mostrar "No se encontraron resultados"
      return Promise.resolve(false);
    }
  }
  
  // ✅ NUEVO: Función para mostrar código 2FA con contador
  function display2FACode(code, timeRemaining, email, allCodes = null) {
    // Buscar el contenedor de resultados (puede ser 'search-results' o 'results')
    let resultsDiv = document.getElementById('search-results');
    if (!resultsDiv) {
      resultsDiv = document.getElementById('results');
    }
    if (!resultsDiv) {
      return;
    }
    
    // NO mostrar el contenedor aquí - el código que llama a esta función manejará la visibilidad
    // Solo preparar el contenido del código 2FA
    
    // Si hay un mensaje "No se encontraron mensajes", eliminarlo completamente para mostrar el código 2FA
    const noSMSMessage = document.getElementById('no-sms-messages');
    if (noSMSMessage) {
      noSMSMessage.remove();
    }
    
    // Limpiar cualquier contenedor 2FA existente y crear uno nuevo
    let twofaContainer = document.getElementById('twofa-code-container');
    if (twofaContainer) {
      twofaContainer.remove();
    }
    
    twofaContainer = document.createElement('div');
    twofaContainer.id = 'twofa-code-container';
    twofaContainer.className = 'twofa-code-display';
    twofaContainer.classList.add('twofa-code-display-block');
    
    resultsDiv.appendChild(twofaContainer);
    
    // Crear elementos usando DOM (sin innerHTML con estilos inline)
    twofaContainer.innerHTML = '';
    
    const wrapper = document.createElement('div');
    wrapper.className = 'twofa-code-wrapper';
    wrapper.classList.add('twofa-code-wrapper-flex');
    
    // Primera línea: Código y botón Copiar centrados
    const topRow = document.createElement('div');
    topRow.className = 'twofa-code-top-row';
    topRow.classList.add('twofa-code-top-row-flex');
    
    const codeValue = document.createElement('div');
    codeValue.className = 'twofa-code-value';
    codeValue.textContent = code;
    codeValue.classList.add('twofa-code-value-no-margin');
    
    const copyBtn = document.createElement('button');
    copyBtn.id = 'twofa-copy-btn';
    copyBtn.className = 'btn btn-search btn-rounded twofa-copy-btn';
    copyBtn.textContent = 'Copiar';
    
    topRow.appendChild(codeValue);
    topRow.appendChild(copyBtn);
    
    // Segunda línea: Contador centrado abajo
    const timer = document.createElement('div');
    timer.id = 'twofa-timer';
    timer.className = 'twofa-timer';
    timer.textContent = timeRemaining + 's';
    timer.classList.add('twofa-timer-centered');
    
    wrapper.appendChild(topRow);
    wrapper.appendChild(timer);

    twofaContainer.appendChild(wrapper);
    
    // Agregar listener para copiar
    copyBtn.addEventListener('click', function() {
      copyTextToClipboard(code)
        .then(() => {
          const originalText = this.textContent;
          this.textContent = "COPIADO";
          this.classList.add('copied-state');
          setTimeout(() => {
            this.textContent = originalText;
            this.classList.remove('copied-state');
          }, 2000);
        })
        .catch((err) => {
          const originalText = this.textContent;
          this.textContent = "ERROR";
          this.classList.add('error-state');
          setTimeout(() => {
            this.textContent = originalText;
            this.classList.remove('error-state');
          }, 2000);
        });
    });
    
    // Actualizar contador cada segundo
    let currentTime = timeRemaining;
    const timerInterval = setInterval(() => {
      currentTime--;
      if (currentTime <= 0) {
        currentTime = 30; // Reiniciar contador
        // Recargar código cuando llegue a 0
        // Detectar si es página dinámica de IMAP2
        const ajaxSearchForm = document.getElementById('ajax-search-form');
        const isImap2DynamicPage = ajaxSearchForm && 
                                    ajaxSearchForm.hasAttribute("data-imap-server-id") && 
                                    ajaxSearchForm.getAttribute("data-imap-server-id") !== null &&
                                    ajaxSearchForm.getAttribute("data-imap-server-id") !== "0" &&
                                    ajaxSearchForm.getAttribute("data-imap-server-id") !== "";
        
        if (isImap2DynamicPage) {
          const imapServerId = ajaxSearchForm.getAttribute("data-imap-server-id");
          checkAndDisplayImap2TwoFACode(email, parseInt(imapServerId));
        } else if (isSelectedServiceSMS() || selectedButtonOffersExtraConsult()) {
          const sidEl = document.getElementById("selectedServiceId");
          const sid = selectedButtonOffersExtraConsult() && sidEl ? sidEl.value : null;
          checkAndDisplay2FACode(email, null, sid);
        }
      }
      if (timer) {
        timer.textContent = currentTime + 's';
        if (currentTime <= 5) {
          timer.classList.add('twofa-timer-warning');
          timer.classList.remove('twofa-timer');
        } else {
          timer.classList.remove('twofa-timer-warning');
          timer.classList.add('twofa-timer');
        }
      }
    }, 1000);
    
    // Limpiar intervalo cuando se elimine el contenedor
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.removedNodes.length > 0) {
          mutation.removedNodes.forEach((node) => {
            if (node === twofaContainer || (node.contains && node.contains(twofaContainer))) {
              clearInterval(timerInterval);
              observer.disconnect();
            }
          });
        }
      });
    });
    observer.observe(resultsDiv, { childList: true, subtree: true });
  }

  // --- UX móvil (apps WebView): teclado + menús laterales ---
  (function initMobileKeyboardMenuUx() {
    var root = document.documentElement;
    var focusScrollTimer = null;

    function isCoarsePointer() {
      try {
        return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      } catch (e) {
        return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
      }
    }

    function syncKeyboardCssVar() {
      var vv = window.visualViewport;
      if (!vv) {
        root.style.setProperty('--mobile-kb', '0px');
        return;
      }
      var kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      // Ignorar ruido pequeño (barra URL, etc.)
      if (kb < 80) kb = 0;
      root.style.setProperty('--mobile-kb', kb + 'px');
      root.classList.toggle('mobile-keyboard-open', kb > 0);
    }

    function scrollFocusedFieldIntoView(el) {
      if (!el || typeof el.scrollIntoView !== 'function') return;
      try {
        el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
      } catch (e) {
        try {
          el.scrollIntoView(true);
        } catch (e2) {}
      }
      // Si el campo está dentro del menú lateral, también desplaza el menú.
      var menu = el.closest && el.closest('.mobile-menu-store');
      if (menu && typeof menu.scrollTop === 'number') {
        try {
          var rect = el.getBoundingClientRect();
          var menuRect = menu.getBoundingClientRect();
          if (rect.bottom > menuRect.bottom - 12 || rect.top < menuRect.top + 12) {
            menu.scrollTop += rect.top - menuRect.top - menu.clientHeight * 0.35;
          }
        } catch (e3) {}
      }
    }

    syncKeyboardCssVar();
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncKeyboardCssVar);
      window.visualViewport.addEventListener('scroll', syncKeyboardCssVar);
    }
    window.addEventListener('resize', syncKeyboardCssVar);

    if (!isCoarsePointer()) return;

    document.addEventListener(
      'focusin',
      function (ev) {
        var t = ev.target;
        if (!t || !t.matches) return;
        if (!t.matches('input, textarea, select, [contenteditable="true"]')) return;
        if (focusScrollTimer) window.clearTimeout(focusScrollTimer);
        focusScrollTimer = window.setTimeout(function () {
          syncKeyboardCssVar();
          scrollFocusedFieldIntoView(t);
        }, 280);
      },
      true
    );
  })();

}); // Fin DOMContentLoaded
