// Variables globales para el modal de ver email
let currentEmailId = null;

// Variable global para el menú contextual
let contextMenuEmailId = null;
let contextMenu = null;

/** Envuelve HTML de correo para mostrarlo en iframe (documento completo o fragmento). */
function stripEmailCspMeta(html) {
  return String(html || '').replace(
    /<meta\b[^>]*http-equiv\s*=\s*["']Content-Security-Policy["'][^>]*>/gi,
    ''
  );
}

function youtubeWatchUrlFromEmbed(src) {
  try {
    const u = new URL(src, 'https://www.youtube.com');
    const v = u.searchParams.get('v');
    if (v) {
      return 'https://www.youtube.com/watch?v=' + encodeURIComponent(v);
    }
    const embed = u.pathname.match(/\/embed\/([^/?#]+)/i);
    if (embed && embed[1]) {
      return 'https://www.youtube.com/watch?v=' + encodeURIComponent(embed[1]);
    }
    if (u.hostname.includes('youtu.be') && u.pathname.length > 1) {
      return 'https://www.youtube.com/watch?v=' + encodeURIComponent(u.pathname.slice(1).split('/')[0]);
    }
  } catch (e) {
    /* ignore */
  }
  return src;
}

/** Evita iframes de YouTube bloqueados por CSP/sandbox; deja enlace para abrir fuera. */
function replaceYoutubeIframesForPreview(html) {
  return String(html || '').replace(
    /<iframe\b[^>]*\ssrc\s*=\s*["']([^"']*(?:youtube\.com|youtube-nocookie\.com|youtu\.be)[^"']*)["'][^>]*>(?:\s*<\/iframe>)?/gi,
    function (_full, src) {
      const watch = youtubeWatchUrlFromEmbed(src);
      const safe = escapeHtml(watch);
      return (
        '<p class="email-yt-preview-fallback">' +
        '<a class="email-yt-preview-link" href="' +
        safe +
        '" target="_blank" rel="noopener noreferrer">' +
        'Ver video en YouTube</a></p>'
      );
    }
  );
}

function sanitizeEmailHtmlForPreview(html) {
  let cleaned = stripEmailCspMeta(html);
  cleaned = replaceYoutubeIframesForPreview(cleaned);
  return cleaned;
}

const EMAIL_PREVIEW_EMPTY_DOC = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body></body></html>';

function ensureEmailPreviewDoctype(html) {
  let t = String(html || '').replace(/^\uFEFF/, '').trim();
  if (!t) return EMAIL_PREVIEW_EMPTY_DOC;
  if (/^<!DOCTYPE\s+html\s*>/i.test(t)) return t;
  t = t.replace(/^<!DOCTYPE[^>]*>/i, '').trim();
  if (/^<html[\s>]/i.test(t)) return '<!DOCTYPE html>\n' + t;
  return t;
}

function wrapEmailHtmlForIframe(html) {
  const bodyHtml = sanitizeEmailHtmlForPreview(html);
  if (!bodyHtml || !String(bodyHtml).trim()) {
    return EMAIL_PREVIEW_EMPTY_DOC;
  }
  const t = String(bodyHtml).replace(/^\uFEFF/, '').trim();
  if (/^<!DOCTYPE/i.test(t) || /^<html[\s>]/i.test(t)) {
    return ensureEmailPreviewDoctype(t);
  }
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<base target="_blank" rel="noopener noreferrer">' +
    '<style>body{margin:0;padding:16px;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:14px;line-height:1.5;color:#111;}img,table{max-width:100%;height:auto;}table{border-collapse:collapse;}.email-yt-preview-fallback{margin:12px 0;padding:10px 12px;border:1px dashed #94a3b8;border-radius:8px;background:#f8fafc;text-align:center;}.email-yt-preview-link{color:#1d4ed8;font-weight:600;text-decoration:none;}.email-yt-preview-link:hover{text-decoration:underline;}</style>' +
    '</head><body>' +
    bodyHtml +
    '</body></html>'
  );
}

function visibleBuzonEmailIds() {
  return Array.from(document.querySelectorAll('.email-list .email-item[data-email-id]')).filter(function (item) {
    return window.getComputedStyle(item).display !== 'none';
  }).map(function (item) {
    return String(item.getAttribute('data-email-id'));
  });
}

function syncBuzonEmailNav() {
  const newerBtn = document.getElementById('buzonEmailNewerBtn');
  const olderBtn = document.getElementById('buzonEmailOlderBtn');
  document.querySelectorAll('.email-list .email-item.email-item--reading').forEach(function (item) {
    item.classList.remove('email-item--reading');
  });
  if (!newerBtn || !olderBtn) return;
  const ids = visibleBuzonEmailIds();
  const index = ids.indexOf(String(currentEmailId));
  newerBtn.disabled = index <= 0;
  olderBtn.disabled = index < 0 || index >= ids.length - 1;
  if (index >= 0) {
    const current = document.querySelector('.email-list .email-item[data-email-id="' + ids[index] + '"]');
    if (current) current.classList.add('email-item--reading');
  }
}

function stepBuzonEmail(direction) {
  const ids = visibleBuzonEmailIds();
  const index = ids.indexOf(String(currentEmailId));
  if (index < 0) return;
  const nextId = ids[index + direction];
  if (!nextId) return;
  viewEmail(nextId);
}

// Funciones para el buzón de mensajes
function viewEmail(emailId) {
  currentEmailId = emailId;
  syncBuzonEmailNav();
  
  fetch(`/admin/email-buzon/view/${emailId}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  })
    .then(response => {
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return response.json();
    })
    .then(data => {
      if (data.success) {
        const email = data.email;
        
        // Llenar los campos del modal con escape HTML seguro
        document.getElementById('emailFrom').textContent = email.from_email || '';
        document.getElementById('emailTo').textContent = email.to_email_display || email.to_email || '';
        document.getElementById('emailSubject').textContent = email.subject || '(Sin asunto)';
        document.getElementById('emailDate').textContent = email.received_at || '';
        
        // Mostrar etiquetas si las hay
        const tagsContainer = document.getElementById('emailTagsContainer');
        const tagsDiv = document.getElementById('emailTags');
        if (email.tags && email.tags.length > 0) {
          tagsDiv.innerHTML = email.tags.map(tag => {
            const tagName = escapeHtml(tag.name);
            const tagColor = escapeHtml(tag.color);
            return `<span class="email-tag" data-color="${tagColor}">${tagName}</span>`;
          }).join('');
          tagsContainer.style.display = 'block';
        } else {
          tagsContainer.style.display = 'none';
        }
        
        const textEl = document.getElementById('emailContentText');
        const htmlPane = document.getElementById('emailContentHtml');
        const htmlFrame = document.getElementById('emailContentHtmlFrame');

        const textContent = (email.content_text && email.content_text.trim())
          ? email.content_text
          : '';
        const hasHtml = email.content_html && String(email.content_html).trim();

        textEl.classList.add('hidden');
        textEl.setAttribute('aria-hidden', 'true');
        htmlPane.classList.add('hidden');
        htmlPane.setAttribute('aria-hidden', 'true');

        if (hasHtml) {
          if (htmlFrame) {
            htmlFrame.srcdoc = wrapEmailHtmlForIframe(email.content_html);
          }
          htmlPane.classList.remove('hidden');
          htmlPane.classList.add('active');
          htmlPane.setAttribute('aria-hidden', 'false');
        } else {
          if (htmlFrame) {
            htmlFrame.srcdoc = '';
          }
          textEl.innerHTML = linkifyEmailPlainText(textContent || 'Sin contenido');
          textEl.classList.remove('hidden');
          textEl.classList.add('active');
          textEl.setAttribute('aria-hidden', 'false');
        }
        
        // Configurar botones según el estado del email
        const moveToTrashBtn = document.getElementById('moveToTrashBtn');
        
        if (email.deleted) {
          moveToTrashBtn.innerHTML = '<i class="fas fa-undo"></i> Restaurar';
          moveToTrashBtn.onclick = () => restoreEmailFromTrash();
          
          // Mostrar botón de eliminar permanentemente
          const deletePermanentBtn = document.getElementById('deletePermanentBtn');
          deletePermanentBtn.classList.remove('hidden');
        } else {
          moveToTrashBtn.innerHTML = '<i class="fas fa-trash"></i> Mover a Papelera';
          moveToTrashBtn.onclick = () => moveEmailToTrash();
          
          // Ocultar botón de eliminar permanentemente
          const deletePermanentBtn = document.getElementById('deletePermanentBtn');
          deletePermanentBtn.classList.add('hidden');
        }
        
        // Mostrar modal
        showElement('viewEmailModal');
        
        // Aplicar colores dinámicos a las etiquetas
        applyDynamicColors();
        
        // MARCAR COMO LEÍDO AUTOMÁTICAMENTE AL ABRIR
        markEmailAsReadWhenViewed(emailId);
      } else {
        alert('Error cargando email: ' + (data.error || 'Error desconocido'));
      }
    })
    .catch(error => {
      console.error('Error:', error);
      alert('Error cargando email: ' + error.message);
    });
}

// Función para marcar email como leído automáticamente al verlo
function markEmailAsReadWhenViewed(emailId) {
  fetch(`/admin/email-buzon/mark-processed/${emailId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      const emailItem = document.querySelector(`[data-email-id="${emailId}"]`);
      if (emailItem) {
        emailItem.classList.remove('unread');
      }
    }
  })
  .catch(error => {
    console.error('Error marcando email como leído:', error);
  });
}

// Funciones para el menú contextual
function showContextMenu(event, emailId) {
  event.preventDefault();
  
  contextMenuEmailId = emailId;
  contextMenu = document.getElementById('contextMenu');
  
  if (!contextMenu) {
    return;
  }
  
  // Posicionar el menú en la posición del cursor
  const x = event.pageX;
  const y = event.pageY;
  
  // Asegurar que el menú no se salga de la pantalla
  const menuWidth = 180;
  const menuHeight = 300; // Altura aproximada
  const windowWidth = window.innerWidth;
  const windowHeight = window.innerHeight;
  
  let finalX = x;
  let finalY = y;
  
  if (x + menuWidth > windowWidth) {
    finalX = x - menuWidth;
  }
  
  if (y + menuHeight > windowHeight) {
    finalY = y - menuHeight;
  }
  
  contextMenu.style.left = finalX + 'px';
  contextMenu.style.top = finalY + 'px';
  
  // Mostrar el menú
  contextMenu.classList.remove('hidden');
  
  // Actualizar texto del botón "Eliminar" según el contexto
  const currentUrl = window.location.pathname;
  const isInTrashPage = currentUrl.includes('/trash');
  const contextDeleteText = document.getElementById('contextDeleteText');
  const contextDeleteIcon = document.querySelector('#contextDeleteItem i');
  
  if (isInTrashPage) {
    if (contextDeleteText) contextDeleteText.textContent = 'Eliminar Permanentemente';
    if (contextDeleteIcon) contextDeleteIcon.className = 'fas fa-times-circle';
  } else {
    if (contextDeleteText) contextDeleteText.textContent = 'Eliminar';
    if (contextDeleteIcon) contextDeleteIcon.className = 'fas fa-trash';
  }
  
  // Aplicar colores dinámicos a las etiquetas del menú
  applyDynamicColors();
  
  // Agregar event listener para cerrar al hacer clic fuera
  document.addEventListener('click', hideContextMenu);
}

function hideContextMenu() {
  if (contextMenu) {
    contextMenu.classList.add('hidden');
    document.removeEventListener('click', hideContextMenu);
  }
}

// Funciones para las acciones del menú contextual
function contextReply() {
  if (!contextMenuEmailId) return;
  
  // Obtener los datos del email actual
  fetch(`/admin/email-buzon/view/${contextMenuEmailId}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      const email = data.email;
      
      // Llenar el modal de respuesta
      document.getElementById('replyEmailId').value = contextMenuEmailId;
      document.getElementById('replyTo').value = email.from_email;
      document.getElementById('replySubject').value = `Re: ${email.subject}`;
      
      // Limpiar campos editables
      document.getElementById('replyFrom').value = '';
      document.getElementById('replyMessage').value = '';
      
      // Mostrar modal
      showElement('replyEmailModal');
    } else {
      alert('Error cargando datos del email para responder');
    }
  })
  .catch(error => {
    console.error('Error:', error);
    alert('Error cargando email: ' + error.message);
  });
  
  hideContextMenu();
}

// Función para cerrar el modal de respuesta
function closeReplyModal() {
  hideElement('replyEmailModal');
  // Limpiar formulario
  document.getElementById('replyEmailForm').reset();
}

// Función para cerrar el modal de reenvío
function closeForwardModal() {
  hideElement('forwardEmailModal');
  // Limpiar formulario
  document.getElementById('forwardEmailForm').reset();
}

// Función para manejar el envío de la respuesta
function handleReplySubmit(event) {
  event.preventDefault();
  
  const formData = new FormData(event.target);
  const replyData = {
    email_id: formData.get('email_id'),
    reply_to: formData.get('reply_to'),
    reply_from: formData.get('reply_from'),
    reply_subject: formData.get('reply_subject'),
    reply_message: formData.get('reply_message')
  };
  
  // Validar campos requeridos
  if (!replyData.reply_from || !replyData.reply_message) {
    alert('Por favor completa todos los campos requeridos');
    return;
  }
  
  // Enviar respuesta
  fetch('/admin/email-buzon/reply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_reply').value
    },
    body: JSON.stringify(replyData)
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      alert('Respuesta enviada exitosamente');
      closeReplyModal();
    } else {
      alert('Error enviando respuesta: ' + (data.error || 'Error desconocido'));
    }
  })
  .catch(error => {
    console.error('Error:', error);
    alert('Error enviando respuesta: ' + error.message);
  });
}

// Función para manejar el envío del reenvío
function handleForwardSubmit(event) {
  event.preventDefault();
  
  const formData = new FormData(event.target);
  const forwardData = {
    email_id: formData.get('email_id'),
    forward_to: formData.get('forward_to'),
    forward_from: formData.get('forward_from'),
    forward_subject: formData.get('forward_subject'),
    forward_message: formData.get('forward_message')
  };
  
  // Validar campos requeridos
  if (!forwardData.forward_to || !forwardData.forward_from) {
    alert('Por favor completa los campos "Para" y "De"');
    return;
  }
  
  // Enviar reenvío
  fetch('/admin/email-buzon/forward', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_forward').value
    },
    body: JSON.stringify(forwardData)
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      alert('Email reenviado exitosamente');
      closeForwardModal();
    } else {
      alert('Error reenviando email: ' + (data.error || 'Error desconocido'));
    }
  })
  .catch(error => {
    console.error('Error:', error);
    alert('Error reenviando email: ' + error.message);
  });
}

function contextForward() {
  if (!contextMenuEmailId) return;
  
  // Obtener los datos del email actual
  fetch(`/admin/email-buzon/view/${contextMenuEmailId}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      const email = data.email;
      
      // Llenar el modal de reenvío
      document.getElementById('forwardEmailId').value = contextMenuEmailId;
      document.getElementById('forwardSubject').value = `Fwd: ${email.subject}`;
      
      // Limpiar campos editables
      document.getElementById('forwardTo').value = '';
      document.getElementById('forwardFrom').value = '';
      document.getElementById('forwardMessage').value = '';
      
      // Mostrar modal
      showElement('forwardEmailModal');
    } else {
      alert('Error cargando datos del email para reenviar');
    }
  })
  .catch(error => {
    console.error('Error:', error);
    alert('Error cargando email: ' + error.message);
  });
  
  hideContextMenu();
}

function contextMarkAsRead() {
  if (!contextMenuEmailId) return;
  
  fetch(`/admin/email-buzon/mark-processed/${contextMenuEmailId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => {
    if (response.ok) {
      // Actualizar la interfaz para mostrar como leído
      const emailElement = document.querySelector(`[data-email-id="${contextMenuEmailId}"]`);
      if (emailElement) {
        emailElement.classList.remove('unread');
      }
    }
  })
  .catch(error => console.error('Error:', error));
  
  hideContextMenu();
}

function contextMoveToInbox() {
  if (!contextMenuEmailId) return;
  
  // Para mover a recibidos, necesitamos restaurar el email y quitar todas las etiquetas
  fetch(`/admin/email-buzon/restore-from-trash/${contextMenuEmailId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      location.reload();
    } else {
      alert('Error al mover a recibidos: ' + data.error);
    }
  })
  .catch(error => {
    console.error('Error:', error);
    alert('Error al mover a recibidos');
  });
  
  hideContextMenu();
}

function contextMoveToTrash() {
  if (!contextMenuEmailId) return;
  
  
  // Verificar si estamos en la página de papelera
  const currentUrl = window.location.pathname;
  const isInTrashPage = currentUrl.includes('/trash');
  
  if (isInTrashPage) {
    // Si estamos en papelera, eliminar permanentemente
    if (confirm('⚠️ ¿Eliminar permanentemente este email?\n\n❌ Esta acción NO se puede deshacer\n\n¿Continuar?')) {
      fetch(`/admin/email-buzon/permanently-delete/${contextMenuEmailId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': document.querySelector('#csrf_token').value
        }
      })
      .then(response => {
        return response.json();
      })
      .then(data => {
        if (data.success) {
          location.reload();
        } else {
          alert('Error al eliminar permanentemente: ' + data.error);
        }
      })
      .catch(error => {
        console.error('Error en eliminación permanente:', error);
        alert('Error al eliminar permanentemente');
      });
    }
  } else {
    // Si no estamos en papelera, mover a papelera
    fetch(`/admin/email-buzon/move-to-trash/${contextMenuEmailId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': document.querySelector('#csrf_token').value
      }
    })
    .then(response => {
      return response.json();
    })
    .then(data => {
      if (data.success) {
        location.reload();
      } else {
        alert('Error al mover a papelera: ' + data.error);
      }
    })
    .catch(error => {
      console.error('Error en contextMoveToTrash:', error);
      alert('Error al mover a papelera');
    });
  }
  
  hideContextMenu();
}

function contextMoveToSpam() {
  if (!contextMenuEmailId) return;
  
  // Mover a spam agregando la etiqueta 'spam'
  fetch(`/admin/email-buzon/move-to-spam/${contextMenuEmailId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      location.reload();
    } else {
      alert('Error al mover a spam: ' + data.error);
    }
  })
  .catch(error => {
    console.error('Error:', error);
    alert('Error al mover a spam');
  });
  
  hideContextMenu();
}

function contextMoveToTag(tagId) {
  if (!contextMenuEmailId) return;
  
  // Mover a etiqueta específica
  fetch(`/admin/email-buzon/move-to-tag/${contextMenuEmailId}/${tagId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      location.reload();
    } else {
      alert('Error al mover a etiqueta: ' + data.error);
    }
  })
  .catch(error => {
    console.error('Error:', error);
    alert('Error al mover a etiqueta');
  });
  
  hideContextMenu();
}

function contextDelete() {
  if (!contextMenuEmailId) return;
  
  if (confirm('¿Estás seguro de que quieres eliminar este correo?')) {
    contextMoveToTrash();
  } else {
    hideContextMenu();
  }
}

// Función para escapar HTML
/** Convierte URLs http(s) del texto plano en enlaces (incl. confirmación Gmail /mail/vf-...). */
function linkifyEmailPlainText(text) {
  const raw = String(text || '');
  if (!raw) return '';
  // Permite %XX y caracteres típicos de vf- de Gmail; corta puntuación final suelta.
  const urlRe = /https?:\/\/[^\s<>"']+/gi;
  let out = '';
  let last = 0;
  let match;
  while ((match = urlRe.exec(raw)) !== null) {
    out += escapeHtml(raw.slice(last, match.index));
    let url = match[0];
    // Quitar puntuación de cierre habitual pegada al final
    let trailing = '';
    while (/[.,;:!?)]+$/.test(url) && !/%[0-9A-Fa-f]{2}$/.test(url)) {
      trailing = url.slice(-1) + trailing;
      url = url.slice(0, -1);
    }
    // Paréntesis/corchetes de cierre sin apertura en la URL
    while (
      (url.endsWith(')') && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) ||
      (url.endsWith(']') && (url.match(/\[/g) || []).length < (url.match(/\]/g) || []).length)
    ) {
      trailing = url.slice(-1) + trailing;
      url = url.slice(0, -1);
    }
    const safeHref = escapeHtml(url);
    out +=
      '<a href="' +
      safeHref +
      '" target="_blank" rel="noopener noreferrer" class="email-plain-link">' +
      safeHref +
      '</a>';
    out += escapeHtml(trailing);
    last = match.index + match[0].length;
  }
  out += escapeHtml(raw.slice(last));
  // El panel usa white-space: pre-wrap; no hace falta <br>
  return out;
}

function escapeHtml(text) {
  if (!text) return '';
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function closeViewEmailModal() {
  const frame = document.getElementById('emailContentHtmlFrame');
  if (frame) {
    frame.srcdoc = '';
  }
  hideElement('viewEmailModal');
  currentEmailId = null;
  syncBuzonEmailNav();
}

function showEmailTab(tabType, clickedButton) {
  const modal = document.getElementById('viewEmailModal');
  if (!modal) return;

  modal.querySelectorAll('.email-content-tabs .tab-btn').forEach((btn) => btn.classList.remove('active'));
  modal.querySelectorAll('.email-tab-content').forEach((content) => {
    content.classList.remove('active');
    content.classList.add('hidden');
    content.setAttribute('aria-hidden', 'true');
  });

  const trigger = clickedButton || modal.querySelector(`.email-content-tabs .tab-btn[data-tab="${tabType}"]`);
  if (trigger) {
    trigger.classList.add('active');
  }

  if (tabType === 'html') {
    const htmlPane = document.getElementById('emailContentHtml');
    if (htmlPane) {
      htmlPane.classList.remove('hidden');
      htmlPane.classList.add('active');
      htmlPane.setAttribute('aria-hidden', 'false');
    }
  } else {
    const textPane = document.getElementById('emailContentText');
    if (textPane) {
      textPane.classList.remove('hidden');
      textPane.classList.add('active');
      textPane.setAttribute('aria-hidden', 'false');
    }
  }
}

function markEmailAsProcessed() {
  if (!currentEmailId) return;
  
  fetch(`/admin/email-buzon/mark-processed/${currentEmailId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      closeViewEmailModal();
      location.reload();
    } else {
      alert('Error: ' + data.error);
    }
  })
  .catch(error => {
    alert('Error: ' + error);
  });
}

function moveEmailToTrash() {
  if (!currentEmailId) return;
  
  
  // Verificar si el email ya está en papelera (botón dice "Restaurar")
  const moveToTrashBtn = document.getElementById('moveToTrashBtn');
  const isInTrash = moveToTrashBtn && moveToTrashBtn.innerHTML.includes('Restaurar');
  
  if (isInTrash) {
    // Si está en papelera, no debería usar esta función
    // Esta función es solo para mover A papelera, no para eliminar DE papelera
    return;
  }
  
  fetch(`/admin/email-buzon/move-to-trash/${currentEmailId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => {
    return response.json();
  })
  .then(data => {
    if (data.success) {
      closeViewEmailModal();
      location.reload();
    } else {
      alert('Error: ' + data.error);
    }
  })
  .catch(error => {
    console.error('Error en moveEmailToTrash:', error);
    alert('Error: ' + error);
  });
}

function restoreEmailFromTrash() {
  if (!currentEmailId) return;
  
  fetch(`/admin/email-buzon/restore-from-trash/${currentEmailId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      closeViewEmailModal();
      location.reload();
    } else {
      alert('Error: ' + data.error);
    }
  })
  .catch(error => {
    alert('Error: ' + error);
  });
}

function deleteEmailPermanently() {
  if (!currentEmailId) return;
  
  if (confirm('⚠️ ATENCIÓN: ¿Estás seguro de que quieres eliminar permanentemente este email?\n\n❌ Esta acción NO se puede deshacer\n\nEl email será eliminado completamente de la base de datos.\n\n¿Continuar?')) {
    fetch(`/admin/email-buzon/permanently-delete/${currentEmailId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': document.querySelector('#csrf_token').value
      }
    })
    .then(response => response.json())
    .then(data => {
      if (data.success) {
        closeViewEmailModal();
        location.reload();
      } else {
        alert('Error: ' + data.error);
      }
    })
    .catch(error => {
      console.error('Error:', error);
      alert('Error eliminando email permanentemente');
    });
  }
}

// Cerrar modal al hacer clic fuera (mejorado para Chrome)
document.addEventListener('DOMContentLoaded', function() {
  const modal = document.getElementById('viewEmailModal');
  
  // Función para manejar clic en modal (compatible con Chrome)
  function handleModalClick(e) {
    if (e.target === modal || e.target.id === 'viewEmailModal') {
      e.preventDefault();
      e.stopPropagation();
      closeViewEmailModal();
      return false;
    }
  }
  
  if (modal) {
    // Múltiples formas de capturar el evento para compatibilidad con Chrome
    modal.addEventListener('click', handleModalClick, true); // Capture phase
    modal.addEventListener('mousedown', function(e) {
      // También capturar mousedown para mejor compatibilidad
      if (e.target === modal || e.target.id === 'viewEmailModal') {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    
    // Prevenir que el contenido del modal cierre el modal cuando se hace clic dentro
    const modalContent = modal.querySelector('.edit-modal-content, .modal-content');
    if (modalContent) {
      modalContent.addEventListener('click', function(e) {
        e.stopPropagation();
      });
      modalContent.addEventListener('mousedown', function(e) {
        e.stopPropagation();
      });
    }
  }
});

function markAsProcessed(emailId) {
  fetch(`/admin/email-buzon/mark-processed/${emailId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      location.reload();
    } else {
      alert('Error: ' + data.error);
    }
  })
  .catch(error => {
    alert('Error: ' + error);
  });
}

function markAllAsProcessed() {
  if (confirm('¿Marcar todos los emails como procesados?')) {
    const checkboxes = document.querySelectorAll('.email-checkbox:checked');
    checkboxes.forEach(checkbox => {
      const emailId = checkbox.closest('.email-item').dataset.emailId;
      if (emailId) {
        markAsProcessed(emailId);
      }
    });
  }
}

function deleteSelected() {
  if (confirm('¿Eliminar los emails seleccionados?')) {
    const checkboxes = document.querySelectorAll('.email-checkbox:checked');
    checkboxes.forEach(checkbox => {
      const emailId = checkbox.closest('.email-item').dataset.emailId;
      if (emailId) {
      }
    });
  }
}


function getCurrentBuzonViewContext() {
  const activeFolder = document.querySelector('.email-folder.active[data-filter]');
  if (!activeFolder) {
    return { view: 'inbox', tagId: null };
  }
  const filter = String(activeFolder.dataset.filter || 'all').toLowerCase();
  if (filter === 'trash') {
    return { view: 'trash', tagId: null };
  }
  if (filter === 'spam') {
    return { view: 'spam', tagId: null };
  }
  if (filter === 'tag') {
    return { view: 'tag', tagId: activeFolder.dataset.tagId || null };
  }
  return { view: 'inbox', tagId: null };
}

function bindEmailListItemEvents() {
  document.querySelectorAll('[data-action="view-email"]').forEach(function (item) {
    if (item.dataset.buzonBound === '1') {
      return;
    }
    item.dataset.buzonBound = '1';
    item.addEventListener('click', function (event) {
      if (event.target.closest('.email-checkbox')) {
        return;
      }
      const emailId = this.getAttribute('data-email-id');
      viewEmail(emailId);
    });
    item.addEventListener('contextmenu', function (event) {
      event.preventDefault();
      const emailId = this.getAttribute('data-email-id');
      showContextMenu(event, emailId);
      return false;
    });
  });
}

function reloadCurrentBuzonList() {
  const activeFolder = document.querySelector('.email-folder.active[data-filter]');
  if (!activeFolder) {
    window.location.reload();
    return;
  }
  const filter = activeFolder.dataset.filter;
  if (filter === 'trash') {
    filterEmailsTrash();
    return;
  }
  if (filter === 'tag' && activeFolder.dataset.tagId) {
    filterEmailsByTag(activeFolder.dataset.tagId);
    return;
  }
  const url = activeFolder.getAttribute('data-url');
  if (url) {
    window.location.href = url;
    return;
  }
  window.location.reload();
}

let buzonSearchRequestId = 0;

function filterEmailItemsLocally(query) {
  const q = String(query || '').trim().toLowerCase();
  const emailItems = document.querySelectorAll('.email-item');
  emailItems.forEach(function (item) {
    if (!q) {
      item.style.display = 'flex';
      return;
    }
    const fromEmail = String(item.dataset.fromEmail || '').toLowerCase();
    const toEmail = String(item.dataset.toEmail || '').toLowerCase();
    const originalTo = String(item.dataset.originalToEmail || '').toLowerCase();
    const text = item.textContent.toLowerCase();
    const matches =
      fromEmail.includes(q) ||
      toEmail.includes(q) ||
      originalTo.includes(q) ||
      text.includes(q);
    item.style.display = matches ? 'flex' : 'none';
  });
}

function searchEmails(query) {
  const q = String(query || '').trim();
  if (!q) {
    reloadCurrentBuzonList();
    return;
  }

  const ctx = getCurrentBuzonViewContext();
  const params = new URLSearchParams({ q: q, view: ctx.view });
  if (ctx.tagId) {
    params.set('tag_id', ctx.tagId);
  }

  const requestId = ++buzonSearchRequestId;

  fetch('/admin/email-buzon/search?' + params.toString(), {
    headers: { Accept: 'application/json' }
  })
    .then(function (response) {
      return response.json();
    })
    .then(function (data) {
      if (requestId !== buzonSearchRequestId) {
        return;
      }
      if (!data.success) {
        filterEmailItemsLocally(q);
        return;
      }
      const curWrapper = document.querySelector('.email-list-wrapper');
      if (curWrapper) {
        curWrapper.innerHTML = data.html;
        bindEmailListItemEvents();
      }
    })
    .catch(function () {
      if (requestId === buzonSearchRequestId) {
        filterEmailItemsLocally(q);
      }
    });
}

// Funciones para el modal de edición
function openEditModal(serverId, domain, port, maxEmails, enabled) {
  document.getElementById('editDomain').value = domain;
  document.getElementById('editPort').value = port;
  document.getElementById('editMaxEmails').value = maxEmails;
  document.getElementById('editEnabled').checked = enabled;
  document.getElementById('editForm').action = `/admin/email-buzon/edit-buzon/${serverId}`;
  document.getElementById('editModal').classList.add('show');
}

function closeEditModal() {
  document.getElementById('editModal').classList.remove('show');
}

// Funciones para manejo de etiquetas
let currentTagId = null;

function openEditTagModal(tagId, name, color) {
  currentTagId = tagId;
  document.getElementById('editTagName').value = name;
  document.getElementById('editTagColor').value = color;
  document.getElementById('editTagForm').action = `/admin/email-buzon/tags/update/${tagId}`;
  showElement('editTagModal');
}

function closeEditTagModal() {
  hideElement('editTagModal');
  currentTagId = null;
}

function confirmDeleteTag() {
  if (!currentTagId) {
    alert('Error: No se ha seleccionado ninguna etiqueta');
    return;
  }
  
  const tagName = document.getElementById('editTagName').value;
  
  if (confirm(`⚠️ ATENCIÓN: ¿Estás seguro de que deseas eliminar la etiqueta "${tagName}"?\n\nEsta acción ELIMINARÁ PERMANENTEMENTE:\n• La etiqueta "${tagName}"\n• TODOS los correos que tienen esta etiqueta\n• Los filtros asociados quedarán "Sin asignar"\n\n❌ Esta acción NO se puede deshacer\n\n¿Continuar con la eliminación?`)) {
    deleteTag(currentTagId);
  }
}

function deleteTag(tagId) {
  const csrfToken = document.querySelector('input[name="_csrf_token"]').value;
  
  fetch(`/admin/email-buzon/tags/delete/${tagId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': csrfToken
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      // Cerrar modal
      closeEditTagModal();
      
      // Mostrar mensaje de éxito
      alert(data.message || 'Etiqueta eliminada exitosamente');
      
      // Redirigir a la página principal del buzón en lugar de recargar
      window.location.href = '/admin/email-buzon';
    } else {
      alert('Error eliminando etiqueta: ' + (data.message || 'Error desconocido'));
    }
  })
  .catch(error => {
    console.error('Error:', error);
    alert('Error de conexión al eliminar etiqueta');
  });
}

// Funciones para el modal de filtros
function openFilterModal(tagId, tagName, filterFromEmail = '', filterToEmail = '', filterSubjectContains = '', filterContentContains = '') {
  document.getElementById('filterTagName').textContent = tagName;
  document.getElementById('filterFromEmail').value = filterFromEmail;
  document.getElementById('filterToEmail').value = filterToEmail;
  document.getElementById('filterSubjectContains').value = filterSubjectContains;
  document.getElementById('filterContentContains').value = filterContentContains;
  document.getElementById('filterForm').action = `/admin/email-buzon/tags/update-filters/${tagId}`;
  showElement('filterModal');
}

function closeFilterModal() {
  hideElement('filterModal');
}

// Funciones para el modal de crear etiqueta
function openCreateTagModal() {
  showElement('createTagModal');
}

function closeCreateTagModal() {
  hideElement('createTagModal');
}

// Event listeners para los modales
document.addEventListener('DOMContentLoaded', function() {
  // Botones de cerrar modales
  const closeCreateTagBtn = document.getElementById('closeCreateTagModal');
  const cancelCreateTagBtn = document.getElementById('cancelCreateTagModal');
  const closeEditTagBtn = document.getElementById('closeEditTagModal');
  const cancelEditTagBtn = document.getElementById('cancelEditTagModal');
  
  if (closeCreateTagBtn) {
    closeCreateTagBtn.addEventListener('click', closeCreateTagModal);
  }
  
  if (cancelCreateTagBtn) {
    cancelCreateTagBtn.addEventListener('click', closeCreateTagModal);
  }
  
  if (closeEditTagBtn) {
    closeEditTagBtn.addEventListener('click', closeEditTagModal);
  }
  
  if (cancelEditTagBtn) {
    cancelEditTagBtn.addEventListener('click', closeEditTagModal);
  }
});


function filterEmailsByTag(tagId) {
  // Cargar emails por etiqueta con AJAX
  fetch(`/admin/email-buzon/filter-by-tag/${tagId}`)
    .then(response => response.text())
    .then(html => {
      // Crear un elemento temporal para parsear el HTML
      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = html;
      
      // Extraer solo el contenido de la lista de emails
      const newWrapper = tempDiv.querySelector('.email-list-wrapper');
      const curWrapper = document.querySelector('.email-list-wrapper');
      
      if (newWrapper && curWrapper) {
        curWrapper.innerHTML = newWrapper.innerHTML;
        bindEmailListItemEvents();
        
        // Actualizar el sidebar para marcar la etiqueta como activa
        document.querySelectorAll('.email-folder').forEach(folder => {
          folder.classList.remove('active');
        });
        document.querySelector(`.email-folder[data-tag-id="${tagId}"]`).classList.add('active');
        
        // Actualizar la toolbar
        updateToolbarForView('tag');
      }
    })
    .catch(error => {
      console.error('Error cargando emails por etiqueta:', error);
    });
}

function filterEmailsUntagged() {
  // Filtrar emails sin etiquetas (implementar lógica local)
  const emailItems = document.querySelectorAll('.email-item');
  emailItems.forEach(item => {
    const hasTags = item.querySelector('.email-tags') && item.querySelector('.email-tags').children.length > 0;
    item.style.display = hasTags ? 'none' : 'flex';
  });
}

function showAllEmails() {
  // Mostrar todos los emails
  const emailItems = document.querySelectorAll('.email-item');
  emailItems.forEach(item => {
    item.style.display = 'flex';
  });
  updateToolbarForView('all');
}

function filterEmailsTrash() {
  // Cargar emails de papelera con AJAX
  fetch('/admin/email-buzon/trash')
    .then(response => response.text())
    .then(html => {
      // Crear un elemento temporal para parsear el HTML
      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = html;
      
      // Extraer solo el contenido de la lista de emails
      const newWrapper = tempDiv.querySelector('.email-list-wrapper');
      const newSidebar = tempDiv.querySelector('.email-sidebar');
      
      if (newWrapper && newSidebar) {
        const curWrapper = document.querySelector('.email-list-wrapper');
        if (curWrapper) {
          curWrapper.innerHTML = newWrapper.innerHTML;
          bindEmailListItemEvents();
        }
        
        // Actualizar el sidebar para marcar Papelera como activa
        document.querySelectorAll('.email-folder').forEach(folder => {
          folder.classList.remove('active');
        });
        document.querySelector('.email-folder[data-filter="trash"]').classList.add('active');
        
        // Actualizar la toolbar para mostrar el botón de limpiar papelera
        updateToolbarForView('trash');
      }
    })
    .catch(error => {
      console.error('Error cargando papelera:', error);
    });
}

function moveToTrash(emailId) {
  if (confirm('¿Mover este email a la papelera?')) {
    fetch(`/admin/email-buzon/move-to-trash/${emailId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': document.querySelector('#csrf_token').value
      }
    })
    .then(response => response.json())
    .then(data => {
      if (data.success) {
        location.reload();
      } else {
        alert('Error: ' + data.error);
      }
    })
    .catch(error => {
      alert('Error: ' + error);
    });
  }
}

function restoreFromTrash(emailId) {
  if (confirm('¿Restaurar este email desde la papelera?')) {
    fetch(`/admin/email-buzon/restore-from-trash/${emailId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': document.querySelector('#csrf_token').value
      }
    })
    .then(response => response.json())
    .then(data => {
      if (data.success) {
        location.reload();
      } else {
        alert('Error: ' + data.error);
      }
    })
    .catch(error => {
      alert('Error: ' + error);
    });
  }
}

function permanentlyDelete(emailId) {
  if (confirm('¿Eliminar permanentemente este email? Esta acción no se puede deshacer.')) {
    fetch(`/admin/email-buzon/permanently-delete/${emailId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': document.querySelector('#csrf_token').value
      }
    })
    .then(response => response.json())
    .then(data => {
      if (data.success) {
        location.reload();
      } else {
        alert('Error: ' + data.error);
      }
    })
    .catch(error => {
      alert('Error: ' + error);
    });
  }
}

function updateToolbarForView(view) {
  const cleanupBtn = document.getElementById('cleanupTrashBtn');
  if (cleanupBtn) {
    if (view === 'trash') {
      cleanupBtn.classList.add('show');
    } else {
      cleanupBtn.classList.remove('show');
    }
  }
}

function addTagToEmail(emailId, tagId) {
  fetch(`/admin/email-buzon/add-tag/${emailId}/${tagId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      location.reload();
    } else {
      alert('Error: ' + data.error);
    }
  })
  .catch(error => {
    alert('Error: ' + error);
  });
}

function removeTagFromEmail(emailId, tagId) {
  fetch(`/admin/email-buzon/remove-tag/${emailId}/${tagId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      location.reload();
    } else {
      alert('Error: ' + data.error);
    }
  })
  .catch(error => {
    alert('Error: ' + error);
  });
}

// Auto-refresh completamente eliminado

// Inicialización cuando el DOM esté listo
document.addEventListener('DOMContentLoaded', function() {
  // Event listeners para botones de la toolbar
  const refreshBtn = document.getElementById('refreshBtn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', function() {
      location.reload();
    });
  }

  const markAllBtn = document.getElementById('markAllBtn');
  if (markAllBtn) {
    markAllBtn.addEventListener('click', markAllAsProcessed);
  }

  const deleteBtn = document.getElementById('deleteBtn');
  if (deleteBtn) {
    deleteBtn.addEventListener('click', deleteSelected);
  }

  // Event listener para búsqueda automática
  const searchInput = document.getElementById('searchInput');
  const clearSearchBtn = document.getElementById('clearSearchBtn');
  
  if (searchInput) {
    let searchTimeout = null;
    
    // Función de búsqueda reutilizable con debounce
    function performEmailSearch() {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        searchEmails(searchInput.value);
        // Mostrar/ocultar botón X según si hay texto
        if (clearSearchBtn) {
          clearSearchBtn.style.display = searchInput.value.length > 0 ? 'flex' : 'none';
        }
      }, 150); // Timeout reducido para mejor respuesta
    }
    
    // Múltiples listeners para compatibilidad con Chrome y otros navegadores
    searchInput.addEventListener('input', performEmailSearch);
    searchInput.addEventListener('keyup', function(e) {
      // Evitar búsqueda en teclas especiales
      if (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Tab') {
        return;
      }
      performEmailSearch();
    });
    // Para campos type="search" en Chrome
    searchInput.addEventListener('search', performEmailSearch);
  }
  
  // Event listener para botón X de limpiar búsqueda
  if (clearSearchBtn) {
    clearSearchBtn.addEventListener('click', function() {
      if (searchInput) {
        searchInput.value = '';
        reloadCurrentBuzonList();
        this.style.display = 'none'; // Ocultar botón X
        searchInput.focus(); // Mantener foco en el input
      }
    });
    
  // Inicialmente ocultar el botón X
  clearSearchBtn.style.display = 'none';
}

// Función para toggle de servidor vía AJAX
function toggleServer(serverId) {
  const toggleBtn = document.querySelector(`[data-server-id="${serverId}"].server-toggle-btn`);
  if (!toggleBtn) {
    return;
  }
  
  // Deshabilitar botón temporalmente
  toggleBtn.disabled = true;
  toggleBtn.style.opacity = '0.6';
  
  fetch(`/admin/email-buzon/toggle-buzon/${serverId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      // Actualizar el botón según el nuevo estado
      const isEnabled = data.enabled;
      toggleBtn.setAttribute('data-enabled', isEnabled ? 'true' : 'false');
      paintStateSwitch(toggleBtn, !!isEnabled);
      
      // El estado ahora se muestra solo con el botón ON/OFF
      
    } else {
      alert('Error al cambiar estado del servidor: ' + (data.message || 'Error desconocido'));
    }
  })
  .catch(error => {
    alert('Error de conexión al cambiar estado del servidor');
  })
  .finally(() => {
    // Rehabilitar el botón
    toggleBtn.disabled = false;
    toggleBtn.style.opacity = '1';
  });
}

// Función para toggle de reenvío vía AJAX
function toggleForwarding(forwardingId) {
  const toggleBtn = document.querySelector(`[data-forwarding-id="${forwardingId}"].forwarding-toggle-btn`);
  if (!toggleBtn) {
    return;
  }
  
  // Deshabilitar botón temporalmente
  toggleBtn.disabled = true;
  toggleBtn.style.opacity = '0.6';
  
  fetch(`/admin/email-buzon/toggle-forwarding/${forwardingId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': document.querySelector('#csrf_token').value
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      // Actualizar el botón según el nuevo estado
      const isEnabled = data.enabled;
      toggleBtn.setAttribute('data-enabled', isEnabled ? 'true' : 'false');
      paintStateSwitch(toggleBtn, !!isEnabled);
      
    } else {
      alert('Error al cambiar estado del reenvío: ' + (data.message || 'Error desconocido'));
    }
  })
  .catch(error => {
    alert('Error de conexión al cambiar estado del reenvío');
  })
  .finally(() => {
    // Rehabilitar el botón
    toggleBtn.disabled = false;
    toggleBtn.style.opacity = '1';
  });
}

  // Event listeners para emails
  const emailItems = document.querySelectorAll('.email-item');
  emailItems.forEach(item => {
    item.addEventListener('click', function(event) {
      if (event.target.closest('.email-checkbox')) {
        return;
      }
      const emailId = this.dataset.emailId;
      viewEmail(emailId);
    });
  });

  const emailCheckboxes = document.querySelectorAll('.email-checkbox');
  emailCheckboxes.forEach(checkbox => {
    checkbox.addEventListener('click', function(e) {
      e.stopPropagation();
    });
  });

  // Event listeners para botones de editar servidor - DESHABILITADO
  // const editServerBtns = document.querySelectorAll('.edit-server-btn');

// Event listeners para formularios de eliminación
const deleteServerForms = document.querySelectorAll('.delete-server-form');
deleteServerForms.forEach(form => {
  form.addEventListener('submit', function(e) {
    e.preventDefault();
    if (confirm('¿Eliminar este servidor?')) {
      const formData = new FormData(form);
      const serverId = form.action.split('/').pop();
      
      fetch(form.action, {
        method: 'POST',
        body: formData,
        headers: {
          'X-CSRFToken': formData.get('_csrf_token')
        }
      })
      .then(response => {
        if (response.ok) {
          // Remover el elemento del servidor del DOM
          const serverItem = form.closest('.server-item');
          serverItem.remove();
          
          // Mostrar mensaje de éxito
          showNotification('Servidor eliminado exitosamente', 'success');
        } else {
          showNotification('Error al eliminar el servidor', 'error');
        }
      })
      .catch(error => {
        showNotification('Error al eliminar el servidor', 'error');
      });
    }
  });
});

// Event listeners para toggle de servidores
const toggleServerForms = document.querySelectorAll('form[action*="toggle_buzon"]');
toggleServerForms.forEach(form => {
  form.addEventListener('submit', function(e) {
    e.preventDefault();
    const formData = new FormData(form);
    const serverId = form.action.split('/').pop();
    
    fetch(form.action, {
      method: 'POST',
      body: formData,
      headers: {
        'X-CSRFToken': formData.get('_csrf_token')
      }
    })
    .then(response => {
      if (response.ok) {
        // Actualizar el botón toggle
        const toggleBtn = form.querySelector('.server-toggle-btn');
        const serverStatus = form.closest('.server-item') && form.closest('.server-item').querySelector('.server-status');
        
        const wasOn = toggleBtn && toggleBtn.classList.contains('is-on');
        if (toggleBtn) paintStateSwitch(toggleBtn, !wasOn);
        if (serverStatus) {
          serverStatus.textContent = wasOn ? 'Inactivo' : 'Activo';
          serverStatus.style.color = wasOn ? '#e74c3c' : '#27ae60';
        }
        
        const statusText = wasOn ? 'desactivado' : 'activado';
        showNotification(`Servidor ${statusText} exitosamente`, 'success');
      } else {
        showNotification('Error al cambiar el estado del servidor', 'error');
      }
    })
    .catch(error => {
      showNotification('Error al cambiar el estado del servidor', 'error');
    });
  });
});

// Función para mostrar notificaciones
function showNotification(message, type) {
  // Crear elemento de notificación
  const notification = document.createElement('div');
  notification.className = `notification notification-${type}`;
  notification.textContent = message;
  
  // Estilos para la notificación
  notification.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    padding: 12px 20px;
    border-radius: 4px;
    color: white;
    font-weight: bold;
    z-index: 10000;
    opacity: 0;
    transition: opacity 0.3s ease;
    max-width: 300px;
    word-wrap: break-word;
  `;
  
  // Color según el tipo
  if (type === 'success') {
    notification.style.backgroundColor = '#27ae60';
  } else if (type === 'error') {
    notification.style.backgroundColor = '#e74c3c';
  }
  
  // Agregar al DOM
  document.body.appendChild(notification);
  
  // Mostrar con animación
  setTimeout(() => {
    notification.style.opacity = '1';
  }, 100);
  
  // Remover después de 3 segundos
  setTimeout(() => {
    notification.style.opacity = '0';
    setTimeout(() => {
      if (notification.parentNode) {
        notification.parentNode.removeChild(notification);
      }
    }, 300);
  }, 3000);
}

  // Event listeners para el modal
  // Event listeners para el modal de edición (mejorado para Chrome)
  const editModal = document.getElementById('editModal');
  if (editModal) {
    // Función para manejar clic en modal (compatible con Chrome)
    function handleEditModalClick(e) {
      if (e.target === editModal || e.target.id === 'editModal') {
        e.preventDefault();
        e.stopPropagation();
        closeEditModal();
        return false;
      }
    }
    
    editModal.addEventListener('click', handleEditModalClick, true); // Capture phase
    editModal.addEventListener('mousedown', function(e) {
      if (e.target === editModal || e.target.id === 'editModal') {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    
    // Prevenir que el contenido del modal cierre el modal
    const editModalContent = editModal.querySelector('.edit-modal-content, .modal-content');
    if (editModalContent) {
      editModalContent.addEventListener('click', function(e) {
        e.stopPropagation();
      });
      editModalContent.addEventListener('mousedown', function(e) {
        e.stopPropagation();
      });
    }
  }

  const closeEditModalBtn = document.getElementById('closeEditModal');
  if (closeEditModalBtn) {
    closeEditModalBtn.addEventListener('click', closeEditModal);
  }

  const cancelEditModalBtn = document.getElementById('cancelEditModal');
  if (cancelEditModalBtn) {
    cancelEditModalBtn.addEventListener('click', closeEditModal);
  }

  // Event listeners para filtros de etiquetas
  const emailFolders = document.querySelectorAll('.email-folder[data-filter]');
  emailFolders.forEach(folder => {
    folder.addEventListener('click', function() {
      // Remover clase active de todas las carpetas
      emailFolders.forEach(f => f.classList.remove('active'));
      // Agregar clase active a la carpeta clickeada
      this.classList.add('active');
      
      const filter = this.dataset.filter;
      if (filter === 'tag') {
        const tagId = this.dataset.tagId;
        filterEmailsByTag(tagId);
      } else if (filter === 'untagged') {
        filterEmailsUntagged();
      } else if (filter === 'trash') {
        filterEmailsTrash();
      } else if (filter === 'all') {
        showAllEmails();
      }
    });
  });

  // Event listeners para el modal de etiquetas (mejorado para Chrome)
  const editTagModal = document.getElementById('editTagModal');
  if (editTagModal) {
    // Función para manejar clic en modal (compatible con Chrome)
    function handleEditTagModalClick(e) {
      if (e.target === editTagModal || e.target.id === 'editTagModal') {
        e.preventDefault();
        e.stopPropagation();
        closeEditTagModal();
        return false;
      }
    }
    
    editTagModal.addEventListener('click', handleEditTagModalClick, true); // Capture phase
    editTagModal.addEventListener('mousedown', function(e) {
      if (e.target === editTagModal || e.target.id === 'editTagModal') {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    
    // Prevenir que el contenido del modal cierre el modal
    const editTagModalContent = editTagModal.querySelector('.edit-modal-content');
    if (editTagModalContent) {
      editTagModalContent.addEventListener('click', function(e) {
        e.stopPropagation();
      });
      editTagModalContent.addEventListener('mousedown', function(e) {
        e.stopPropagation();
      });
    }
  }

  const closeEditTagModalBtn = document.getElementById('closeEditTagModal');
  if (closeEditTagModalBtn) {
    closeEditTagModalBtn.addEventListener('click', closeEditTagModal);
  }

  const cancelEditTagModalBtn = document.getElementById('cancelEditTagModal');
  if (cancelEditTagModalBtn) {
    cancelEditTagModalBtn.addEventListener('click', closeEditTagModal);
  }

  // Event listeners para el modal de filtros (mejorado para Chrome)
  const filterModal = document.getElementById('filterModal');
  if (filterModal) {
    // Función para manejar clic en modal (compatible con Chrome)
    function handleFilterModalClick(e) {
      if (e.target === filterModal || e.target.id === 'filterModal') {
        e.preventDefault();
        e.stopPropagation();
        closeFilterModal();
        return false;
      }
    }
    
    filterModal.addEventListener('click', handleFilterModalClick, true); // Capture phase
    filterModal.addEventListener('mousedown', function(e) {
      if (e.target === filterModal || e.target.id === 'filterModal') {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    
    // Prevenir que el contenido del modal cierre el modal
    const filterModalContent = filterModal.querySelector('.edit-modal-content');
    if (filterModalContent) {
      filterModalContent.addEventListener('click', function(e) {
        e.stopPropagation();
      });
      filterModalContent.addEventListener('mousedown', function(e) {
        e.stopPropagation();
      });
    }
  }

  const closeFilterModalBtn = document.getElementById('closeFilterModal');
  if (closeFilterModalBtn) {
    closeFilterModalBtn.addEventListener('click', closeFilterModal);
  }

  const cancelFilterModalBtn = document.getElementById('cancelFilterModal');
  if (cancelFilterModalBtn) {
    cancelFilterModalBtn.addEventListener('click', closeFilterModal);
  }

  // Event listeners para el modal de crear etiqueta (mejorado para Chrome)
  const createTagModal = document.getElementById('createTagModal');
  if (createTagModal) {
    // Función para manejar clic en modal (compatible con Chrome)
    function handleCreateTagModalClick(e) {
      if (e.target === createTagModal || e.target.id === 'createTagModal') {
        e.preventDefault();
        e.stopPropagation();
        closeCreateTagModal();
        return false;
      }
    }
    
    createTagModal.addEventListener('click', handleCreateTagModalClick, true); // Capture phase
    createTagModal.addEventListener('mousedown', function(e) {
      if (e.target === createTagModal || e.target.id === 'createTagModal') {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    
    // Prevenir que el contenido del modal cierre el modal
    const createTagModalContent = createTagModal.querySelector('.edit-modal-content');
    if (createTagModalContent) {
      createTagModalContent.addEventListener('click', function(e) {
        e.stopPropagation();
      });
      createTagModalContent.addEventListener('mousedown', function(e) {
        e.stopPropagation();
      });
    }
  }

  const closeCreateTagModalBtn = document.getElementById('closeCreateTagModal');
  if (closeCreateTagModalBtn) {
    closeCreateTagModalBtn.addEventListener('click', closeCreateTagModal);
  }

  const cancelCreateTagModalBtn = document.getElementById('cancelCreateTagModal');
  if (cancelCreateTagModalBtn) {
    cancelCreateTagModalBtn.addEventListener('click', closeCreateTagModal);
  }


  // Event listener para limpiar papelera
  const cleanupTrashBtn = document.getElementById('cleanupTrashBtn');
  if (cleanupTrashBtn) {
    cleanupTrashBtn.addEventListener('click', function() {
      if (confirm('⚠️ ¿Vaciar completamente la papelera?\n\nEsta acción eliminará PERMANENTEMENTE todos los emails de la papelera.\n\n❌ Esta acción NO se puede deshacer.\n\n¿Continuar?')) {
        fetch('/admin/email-buzon/cleanup-trash', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': document.querySelector('#csrf_token').value
          }
        })
        .then(response => {
          return response.json();
        })
        .then(data => {
          if (data.success) {
            alert(data.message || 'Papelera vaciada exitosamente');
            location.reload();
          } else {
            alert('Error: ' + data.error);
          }
        })
        .catch(error => {
          console.error('Error al vaciar papelera:', error);
          alert('Error: ' + error);
        });
      }
    });
  }

  // Detectar si estamos en la vista de papelera
  const currentPath = window.location.pathname;
  if (currentPath.includes('/trash')) {
    updateToolbarForView('trash');
  } else {
    // Por defecto, ocultar el botón de limpiar papelera
    updateToolbarForView('all');
  }

  // Event listeners para botones de toggle de servidor - DESHABILITADO
  // const serverToggleBtns = document.querySelectorAll('.server-toggle-btn');

  function buzonCsrfToken() {
    const el = document.querySelector('#csrf_token');
    if (el && el.value) return el.value;
    const formTok = document.querySelector('#csrf_create_cleanup, input[name="_csrf_token"]');
    return formTok ? formTok.value : '';
  }

  function showBuzonFormNote(form, ok, message) {
    if (!form) return;
    let note = form.querySelector('.buzon-ajax-note');
    if (!note) {
      note = document.createElement('p');
      note.className = 'buzon-ajax-note';
      form.appendChild(note);
    }
    note.textContent = message || '';
    note.classList.toggle('is-error', !ok);
    clearTimeout(note._hideTimer);
    note._hideTimer = setTimeout(function() { note.remove(); }, ok ? 2200 : 4200);
  }

  function bindForwardingRow(row, forwarding) {
    const editBtn = row.querySelector('.edit-forwarding-btn');
    if (editBtn) {
      editBtn.addEventListener('click', function() {
        openEditForwardingModal(editBtn);
      });
    }
    const toggleBtn = row.querySelector('.forwarding-toggle-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function() {
        toggleForwarding(forwarding.id);
      });
    }
    const deleteForm = row.querySelector('.delete-forwarding-form');
    if (deleteForm) {
      deleteForm.addEventListener('submit', function(e) {
        e.preventDefault();
        deleteForwardingAjax(deleteForm);
      });
    }
  }

  function ensureEmptyForwardingNote() {
    const list = document.getElementById('smtpAddressList');
    if (!list) return;
    const rows = list.querySelectorAll(':scope > .forwarding-item');
    let empty = list.querySelector('.no-forwardings');
    if (rows.length) {
      if (empty) empty.remove();
      return;
    }
    if (!empty) {
      empty = document.createElement('p');
      empty.className = 'no-forwardings';
      empty.textContent = 'No hay reenvíos configurados.';
      list.appendChild(empty);
    }
  }

  function deleteForwardingAjax(form) {
    if (!form) return;
    const row = form.closest('.forwarding-item');
    const label = row ? row.querySelector('.forwarding-info strong') : null;
    const name = label ? label.textContent : 'esta dirección';
    if (!confirm('¿Eliminar el reenvío para ' + name + '?\n\nTambién se borrarán del buzón los correos asociados a esta dirección.')) {
      return;
    }
    const btn = form.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    fetch(form.action, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        'X-CSRFToken': buzonCsrfToken(),
        'Accept': 'application/json'
      },
      body: new FormData(form)
    })
    .then(function(res) { return res.json().then(function(data) { return { ok: res.ok, data: data }; }); })
    .then(function(result) {
      if (result.data && result.data.success) {
        if (row) row.remove();
        ensureEmptyForwardingNote();
        if (typeof refreshSmtpAddressList === 'function') refreshSmtpAddressList();
        showNotification(result.data.message || 'Dirección eliminada.', 'success');
      } else {
        showNotification((result.data && result.data.message) || 'No se pudo eliminar.', 'error');
        if (btn) btn.disabled = false;
      }
    })
    .catch(function() {
      showNotification('Error de conexión al eliminar.', 'error');
      if (btn) btn.disabled = false;
    });
  }
  window.deleteForwardingAjax = deleteForwardingAjax;

  function refreshSmtpAddressList() {
    const list = document.getElementById('smtpAddressList');
    const tools = document.getElementById('smtpAddressTools');
    const pager = document.getElementById('smtpAddressPagination');
    const info = document.getElementById('smtpAddressPageInfo');
    const prev = document.getElementById('smtpAddressPrev');
    const next = document.getElementById('smtpAddressNext');
    const search = document.getElementById('smtpAddressSearch');
    if (!list) return;
    const pageSize = 10;
    const rows = [...list.querySelectorAll(':scope > .forwarding-item')];
    const showSearch = rows.length > pageSize;
    if (tools) tools.hidden = !showSearch;
    const query = showSearch && search ? search.value.trim().toLowerCase() : '';
    const matched = rows.filter(function(row) {
      if (!query) return true;
      return row.innerText.toLowerCase().indexOf(query) !== -1;
    });
    const pages = Math.max(1, Math.ceil(matched.length / pageSize));
    if (window.smtpAddressPage > pages) window.smtpAddressPage = pages;
    if (!window.smtpAddressPage || window.smtpAddressPage < 1) window.smtpAddressPage = 1;
    const start = (window.smtpAddressPage - 1) * pageSize;
    const pageRows = matched.slice(start, start + pageSize);
    const visible = new Set(pageRows);
    rows.forEach(function(row) {
      row.hidden = !visible.has(row);
    });
    let emptyNote = list.querySelector('.smtp-address-no-match');
    if (query && !matched.length) {
      if (!emptyNote) {
        emptyNote = document.createElement('p');
        emptyNote.className = 'smtp-address-no-match';
        emptyNote.textContent = 'No hay direcciones que coincidan.';
        list.appendChild(emptyNote);
      }
      emptyNote.hidden = false;
    } else if (emptyNote) {
      emptyNote.hidden = true;
    }
    const showPager = matched.length > pageSize;
    if (pager) pager.hidden = !showPager;
    if (showPager && info && prev && next) {
      const from = start + 1;
      const to = Math.min(start + pageSize, matched.length);
      info.textContent = from + '–' + to + ' de ' + matched.length;
      prev.disabled = window.smtpAddressPage <= 1;
      next.disabled = window.smtpAddressPage >= pages;
      prev.classList.toggle('email-pagination-btn-disabled', prev.disabled);
      next.classList.toggle('email-pagination-btn-disabled', next.disabled);
    }
  }
  window.refreshSmtpAddressList = refreshSmtpAddressList;

  function appendForwardingRow(forwarding) {
    const content = document.getElementById('email-forwarding-content');
    const form = document.querySelector('.smtp-address-add');
    if (!content || !form || !forwarding) return;
    const empty = content.querySelector('.no-forwardings');
    if (empty) empty.remove();

    const row = document.createElement('div');
    row.className = 'forwarding-item';

    const info = document.createElement('div');
    info.className = 'forwarding-info';
    const strong = document.createElement('strong');
    strong.textContent = forwarding.source_email || forwarding.destination_email || '';
    info.appendChild(strong);
    if (forwarding.title) {
      const title = document.createElement('small');
      title.className = 'forwarding-title';
      title.textContent = forwarding.title;
      info.appendChild(title);
    }

    const actions = document.createElement('div');
    actions.className = 'forwarding-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-orange edit-forwarding-btn row-icon-btn';
    editBtn.setAttribute('data-forwarding-id', forwarding.id);
    editBtn.setAttribute('data-source', forwarding.source_email || '');
    editBtn.setAttribute('data-destination', forwarding.destination_email || '');
    editBtn.setAttribute('data-enabled', forwarding.enabled ? 'true' : 'false');
    editBtn.setAttribute('data-title', forwarding.title || '');
    editBtn.setAttribute('data-folders', JSON.stringify(forwarding.folders || []));
    editBtn.title = 'Editar';
    editBtn.setAttribute('aria-label', 'Editar');
    const pen = document.createElement('i');
    pen.className = 'fas fa-pen';
    pen.setAttribute('aria-hidden', 'true');
    editBtn.appendChild(pen);

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'user-switch forwarding-toggle-btn' + (forwarding.enabled ? ' is-on' : '');
    toggleBtn.setAttribute('data-forwarding-id', forwarding.id);
    toggleBtn.setAttribute('data-enabled', forwarding.enabled ? 'true' : 'false');
    toggleBtn.setAttribute('aria-pressed', forwarding.enabled ? 'true' : 'false');
    const track = document.createElement('span');
    track.className = 'user-switch-track';
    track.setAttribute('aria-hidden', 'true');
    const knob = document.createElement('span');
    knob.className = 'user-switch-knob';
    track.appendChild(knob);
    toggleBtn.appendChild(track);
    if (window.paintStateSwitch) paintStateSwitch(toggleBtn, !!forwarding.enabled);

    const deleteForm = document.createElement('form');
    deleteForm.method = 'POST';
    deleteForm.action = '/admin/email-buzon/delete-forwarding/' + forwarding.id;
    deleteForm.className = 'inline-form delete-forwarding-form';
    const csrf = document.createElement('input');
    csrf.type = 'hidden';
    csrf.name = '_csrf_token';
    csrf.value = buzonCsrfToken();
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'submit';
    deleteBtn.className = 'btn btn-red delete-forwarding-btn';
    deleteBtn.title = 'Eliminar reenvío';
    deleteBtn.setAttribute('aria-label', 'Eliminar reenvío de correo');
    const trash = document.createElement('i');
    trash.className = 'fas fa-trash';
    deleteBtn.appendChild(trash);
    deleteForm.appendChild(csrf);
    deleteForm.appendChild(deleteBtn);

    actions.appendChild(editBtn);
    actions.appendChild(toggleBtn);
    actions.appendChild(deleteForm);
    row.appendChild(info);
    row.appendChild(actions);
    const list = document.getElementById('smtpAddressList');
    if (list) list.appendChild(row);
    else content.insertBefore(row, form);
    bindForwardingRow(row, forwarding);
    window.smtpAddressPage = 9999;
    refreshSmtpAddressList();
  }

  function bindCleanupRow(row, cleanup) {
    const editBtn = row.querySelector('.edit-cleanup-btn');
    if (editBtn) {
      editBtn.addEventListener('click', function() {
        openEditCleanupModal(cleanup.id, cleanup.time_24h, cleanup.folders);
      });
    }
    const toggleBtn = row.querySelector('.cleanup-toggle-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function() {
        toggleCleanup(cleanup.id);
      });
    }
    const deleteForm = row.querySelector('.delete-cleanup-form');
    if (deleteForm) {
      deleteForm.addEventListener('submit', function(e) {
        e.preventDefault();
        deleteCleanupAjax(deleteForm);
      });
    }
  }

  function deleteCleanupAjax(form) {
    if (!form) return;
    const row = form.closest('.forwarding-item');
    if (!confirm('¿Eliminar esta limpieza automática?')) return;
    const btn = form.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    fetch(form.action, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        'X-CSRFToken': buzonCsrfToken(),
        'Accept': 'application/json'
      },
      body: new FormData(form)
    })
    .then(function(res) { return res.json().then(function(data) { return { ok: res.ok, data: data }; }); })
    .then(function(result) {
      if (result.data && result.data.success) {
        if (row) row.remove();
        const content = document.getElementById('email-cleanup-content');
        if (content && !content.querySelector('.forwarding-item')) {
          let empty = content.querySelector('.no-forwardings');
          if (!empty) {
            empty = document.createElement('p');
            empty.className = 'no-forwardings';
            empty.textContent = 'No hay limpiezas automáticas configuradas.';
            const formEl = content.querySelector('form.create-server-form');
            if (formEl) content.insertBefore(empty, formEl);
            else content.appendChild(empty);
          }
        }
        showNotification(result.data.message || 'Limpieza eliminada.', 'success');
      } else {
        showNotification((result.data && result.data.message) || 'No se pudo eliminar.', 'error');
        if (btn) btn.disabled = false;
      }
    })
    .catch(function() {
      showNotification('Error de conexión al eliminar.', 'error');
      if (btn) btn.disabled = false;
    });
  }

  function appendCleanupRow(cleanup) {
    const content = document.getElementById('email-cleanup-content');
    const form = content ? content.querySelector('form.create-server-form') : null;
    if (!content || !form || !cleanup) return;
    const empty = content.querySelector('.no-forwardings');
    if (empty) empty.remove();

    const row = document.createElement('div');
    row.className = 'forwarding-item';

    const info = document.createElement('div');
    info.className = 'forwarding-info';
    const strong = document.createElement('strong');
    strong.textContent = (cleanup.time_12h || '') + ' - ' + (cleanup.folder_name || '');
    info.appendChild(strong);

    const actions = document.createElement('div');
    actions.className = 'forwarding-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-orange edit-cleanup-btn row-icon-btn';
    editBtn.setAttribute('data-cleanup-id', cleanup.id);
    editBtn.setAttribute('data-cleanup-time', cleanup.time_24h || '');
    editBtn.setAttribute('data-folders', JSON.stringify(cleanup.folders || ['inbox']));
    editBtn.title = 'Editar';
    editBtn.setAttribute('aria-label', 'Editar');
    const pen = document.createElement('i');
    pen.className = 'fas fa-pen';
    pen.setAttribute('aria-hidden', 'true');
    editBtn.appendChild(pen);

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'user-switch cleanup-toggle-btn' + (cleanup.enabled ? ' is-on' : '');
    toggleBtn.setAttribute('data-cleanup-id', cleanup.id);
    toggleBtn.setAttribute('data-enabled', cleanup.enabled ? 'true' : 'false');
    toggleBtn.setAttribute('aria-pressed', cleanup.enabled ? 'true' : 'false');
    const track = document.createElement('span');
    track.className = 'user-switch-track';
    track.setAttribute('aria-hidden', 'true');
    const knob = document.createElement('span');
    knob.className = 'user-switch-knob';
    track.appendChild(knob);
    toggleBtn.appendChild(track);
    if (window.paintStateSwitch) paintStateSwitch(toggleBtn, !!cleanup.enabled);

    const deleteForm = document.createElement('form');
    deleteForm.method = 'POST';
    deleteForm.action = '/admin/email-buzon/cleanup/delete/' + cleanup.id;
    deleteForm.className = 'inline-form delete-cleanup-form';
    const csrf = document.createElement('input');
    csrf.type = 'hidden';
    csrf.name = '_csrf_token';
    csrf.value = buzonCsrfToken();
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'submit';
    deleteBtn.className = 'btn btn-red delete-cleanup-btn';
    deleteBtn.title = 'Eliminar limpieza automática';
    deleteBtn.setAttribute('aria-label', 'Eliminar limpieza automática');
    const trash = document.createElement('i');
    trash.className = 'fas fa-trash';
    deleteBtn.appendChild(trash);
    deleteForm.appendChild(csrf);
    deleteForm.appendChild(deleteBtn);

    actions.appendChild(editBtn);
    actions.appendChild(toggleBtn);
    actions.appendChild(deleteForm);
    row.appendChild(info);
    row.appendChild(actions);
    content.insertBefore(row, form);
    bindCleanupRow(row, cleanup);
  }

  const smtpAddressForm = document.querySelector('.smtp-address-add');
  if (smtpAddressForm) {
    smtpAddressForm.addEventListener('submit', function(e) {
      e.preventDefault();
      const submitBtn = smtpAddressForm.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      fetch(smtpAddressForm.action, {
        method: 'POST',
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
          'X-CSRFToken': buzonCsrfToken(),
          'Accept': 'application/json'
        },
        body: new FormData(smtpAddressForm)
      })
      .then(function(res) { return res.json().then(function(data) { return { ok: res.ok, data: data }; }); })
      .then(function(result) {
        if (result.data && result.data.success && result.data.forwarding) {
          appendForwardingRow(result.data.forwarding);
          smtpAddressForm.reset();
          showBuzonFormNote(smtpAddressForm, true, result.data.message || 'Dirección agregada.');
        } else {
          showBuzonFormNote(smtpAddressForm, false, (result.data && result.data.message) || 'No se pudo agregar la dirección.');
        }
      })
      .catch(function() {
        showBuzonFormNote(smtpAddressForm, false, 'No se pudo agregar la dirección.');
      })
      .finally(function() {
        if (submitBtn) submitBtn.disabled = false;
      });
    });
  }

  const cleanupCreateForm = document.querySelector('#email-cleanup-content form.create-server-form');
  if (cleanupCreateForm) {
    cleanupCreateForm.addEventListener('submit', function(e) {
      e.preventDefault();
      const submitBtn = cleanupCreateForm.querySelector('button[type="submit"]');
      const timeInput = cleanupCreateForm.querySelector('#cleanupTime');
      if (timeInput && timeInput.value) {
        timeInput.value = String(timeInput.value).slice(0, 5);
      }
      const foldersHid = document.getElementById('cleanupFoldersValue');
      if (foldersHid && !String(foldersHid.value || '').trim()) {
        foldersHid.value = '["inbox"]';
      }
      if (submitBtn) submitBtn.disabled = true;
      fetch(cleanupCreateForm.action, {
        method: 'POST',
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
          'X-CSRFToken': buzonCsrfToken(),
          'Accept': 'application/json'
        },
        body: new FormData(cleanupCreateForm)
      })
      .then(function(res) { return res.json().then(function(data) { return { ok: res.ok, data: data }; }); })
      .then(function(result) {
        if (result.data && result.data.success && result.data.cleanup) {
          try {
            appendCleanupRow(result.data.cleanup);
          } catch (err) { /* la fila quedó en el servidor */ }
          cleanupCreateForm.reset();
          if (foldersHid) foldersHid.value = '["inbox"]';
          renderFolderChips('cleanupFoldersValue', 'cleanupFolderChips');
          showBuzonFormNote(cleanupCreateForm, true, result.data.message || 'Limpieza creada.');
        } else {
          showBuzonFormNote(cleanupCreateForm, false, (result.data && result.data.message) || 'No se pudo crear la limpieza.');
        }
      })
      .catch(function() {
        showBuzonFormNote(cleanupCreateForm, false, 'No se pudo crear la limpieza.');
      })
      .finally(function() {
        if (submitBtn) submitBtn.disabled = false;
      });
    });
  }

  // Event listeners para botones de toggle de reenvío
  const forwardingToggleBtns = document.querySelectorAll('.forwarding-toggle-btn');
  forwardingToggleBtns.forEach(btn => {
    btn.addEventListener('click', function() {
      const forwardingId = this.getAttribute('data-forwarding-id');
      if (forwardingId) {
        toggleForwarding(forwardingId);
      }
    });
  });

  // Eliminar reenvío vía AJAX (sin recargar)
  document.querySelectorAll('.delete-forwarding-form').forEach(function(form) {
    form.addEventListener('submit', function(e) {
      e.preventDefault();
      deleteForwardingAjax(form);
    });
  });

  document.querySelectorAll('.delete-cleanup-form').forEach(function(form) {
    form.addEventListener('submit', function(e) {
      e.preventDefault();
      deleteCleanupAjax(form);
    });
  });

  // Event listeners para botones de editar reenvío
  const editForwardingBtns = document.querySelectorAll('.edit-forwarding-btn');
  editForwardingBtns.forEach(btn => {
    btn.addEventListener('click', function() {
      if (this.getAttribute('data-forwarding-id')) {
        openEditForwardingModal(this);
      }
    });
  });

  // Event listener para cerrar modal de forwarding al hacer clic fuera (mejorado para Chrome)
  const editForwardingModal = document.getElementById('editForwardingModal');
  if (editForwardingModal) {
    // Función para manejar clic en modal (compatible con Chrome)
    function handleEditForwardingModalClick(e) {
      if (e.target === editForwardingModal || e.target.id === 'editForwardingModal') {
        e.preventDefault();
        e.stopPropagation();
        closeEditForwardingModal();
        return false;
      }
    }
    
    editForwardingModal.addEventListener('click', handleEditForwardingModalClick, true); // Capture phase
    editForwardingModal.addEventListener('mousedown', function(e) {
      if (e.target === editForwardingModal || e.target.id === 'editForwardingModal') {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    
    // Prevenir que el contenido del modal cierre el modal
    const editForwardingModalContent = editForwardingModal.querySelector('.edit-modal-content');
    if (editForwardingModalContent) {
      editForwardingModalContent.addEventListener('click', function(e) {
        e.stopPropagation();
      });
      editForwardingModalContent.addEventListener('mousedown', function(e) {
        e.stopPropagation();
      });
    }
  }

  // Event listeners para botones de limpieza automática
  const editCleanupBtns = document.querySelectorAll('.edit-cleanup-btn');
  editCleanupBtns.forEach(btn => {
    btn.addEventListener('click', function() {
      const cleanupId = this.getAttribute('data-cleanup-id');
      const cleanupTime = this.getAttribute('data-cleanup-time');
      const cleanupFolders = parseFolderKeys(this.getAttribute('data-folders'));
      
      if (cleanupId) {
        openEditCleanupModal(cleanupId, cleanupTime, cleanupFolders);
      }
    });
  });

  // Event listeners para botones de toggle de limpieza
  const cleanupToggleBtns = document.querySelectorAll('.cleanup-toggle-btn');
  cleanupToggleBtns.forEach(btn => {
    btn.addEventListener('click', function() {
      const cleanupId = this.getAttribute('data-cleanup-id');
      if (cleanupId) {
        toggleCleanup(cleanupId);
      }
    });
  });

  // Eliminar limpieza: solo AJAX (el listener de .delete-cleanup-form más arriba).
  // No volver a this.submit(): disparaba un segundo confirm y recargaba la página.

  // Event listener para cerrar modal de cleanup al hacer clic fuera (mejorado para Chrome)
  const editCleanupModal = document.getElementById('editCleanupModal');
  if (editCleanupModal) {
    // Función para manejar clic en modal (compatible con Chrome)
    function handleEditCleanupModalClick(e) {
      if (e.target === editCleanupModal || e.target.id === 'editCleanupModal') {
        e.preventDefault();
        e.stopPropagation();
        closeEditCleanupModal();
        return false;
      }
    }
    
    editCleanupModal.addEventListener('click', handleEditCleanupModalClick, true); // Capture phase
    editCleanupModal.addEventListener('mousedown', function(e) {
      if (e.target === editCleanupModal || e.target.id === 'editCleanupModal') {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    
    // Prevenir que el contenido del modal cierre el modal
    const editCleanupModalContent = editCleanupModal.querySelector('.edit-modal-content');
    if (editCleanupModalContent) {
      editCleanupModalContent.addEventListener('click', function(e) {
        e.stopPropagation();
      });
      editCleanupModalContent.addEventListener('mousedown', function(e) {
        e.stopPropagation();
      });
    }
  }
});

// Funciones para el modal de edición de reenvío
function parseFolderKeys(raw) {
  function isValidFolderKey(key) {
    if (!key) return false;
    if (key === 'inbox' || key === 'trash' || key === 'spam') return true;
    return /^tag:\d+$/.test(key);
  }
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map(function(item) { return String(item || '').trim(); }).filter(isValidFolderKey);
  }
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map(function(item) { return String(item || '').trim(); }).filter(isValidFolderKey);
    }
  } catch (e) {
    /* fallback abajo */
  }
  return String(raw).split(',').map(function(part) { return part.trim(); }).filter(isValidFolderKey);
}

function smtpFolderCatalog() {
  const node = document.getElementById('smtpFolderCatalog');
  if (!node) return [{value: 'inbox', label: 'Recibidos'}];
  try {
    const data = JSON.parse(node.textContent || '[]');
    return Array.isArray(data) && data.length ? data : [{value: 'inbox', label: 'Recibidos'}];
  } catch (e) {
    return [{value: 'inbox', label: 'Recibidos'}];
  }
}

function folderLabel(value) {
  const found = smtpFolderCatalog().find(function(item) { return item.value === value; });
  return found ? found.label : value;
}

function folderSummary(keys) {
  const shown = (keys && keys.length) ? keys : ['inbox'];
  const first = folderLabel(shown[0]) || 'Recibidos';
  return shown.length > 1 ? first + ' ' + shown.length : first;
}

function renderFolderChips(inputId, chipsId) {
  const input = document.getElementById(inputId);
  const chips = document.getElementById(chipsId);
  if (!input || !chips) return;
  const keys = parseFolderKeys(input.value);
  const shown = keys.length ? keys : ['inbox'];
  chips.textContent = folderSummary(shown);
  chips.title = shown.map(folderLabel).join(', ');
}

function openEditForwardingModal(btn) {
  if (!btn) return;
  const forwardingId = btn.getAttribute('data-forwarding-id');
  const sourceEmail = btn.getAttribute('data-source');
  const destinationEmail = btn.getAttribute('data-destination');
  const el = document.getElementById('editSourceEmail');
  if (el) {
    const s = sourceEmail && sourceEmail !== 'null' && sourceEmail !== '' ? sourceEmail : null;
    el.value = s || destinationEmail || '';
  }
  const titleInput = document.getElementById('editForwardingTitle');
  if (titleInput) titleInput.value = btn.getAttribute('data-title') || '';
  const foldersInput = document.getElementById('editFoldersValue');
  if (foldersInput) foldersInput.value = btn.getAttribute('data-folders') || '';
  renderFolderChips('editFoldersValue', 'editFolderChips');
  document.getElementById('editForwardingForm').action = `/admin/email-buzon/edit-forwarding/${forwardingId}`;
  showElement('editForwardingModal');
}

function closeEditForwardingModal() {
  hideElement('editForwardingModal');
}

// Funciones para el modal de edición de limpieza automática
function openEditCleanupModal(cleanupId, cleanupTime, folders) {
  document.getElementById('editCleanupTime').value = cleanupTime || '';
  const input = document.getElementById('editCleanupFolders');
  const keys = (folders && folders.length) ? folders : ['inbox'];
  if (input) input.value = JSON.stringify(keys);
  renderFolderChips('editCleanupFolders', 'editCleanupFolderChips');
  document.getElementById('editCleanupForm').action = `/admin/email-buzon/cleanup/edit/${cleanupId}`;
  showElement('editCleanupModal');
}

function closeEditCleanupModal() {
  hideElement('editCleanupModal');
}

// Función para toggle de limpieza automática
function toggleCleanup(cleanupId) {
  const csrfToken = document.querySelector('input[name="_csrf_token"]').value;
  
  fetch(`/admin/email-buzon/cleanup/toggle/${cleanupId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': csrfToken
    }
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      // Actualizar el botón
      const toggleBtn = document.querySelector(`[data-cleanup-id="${cleanupId}"].cleanup-toggle-btn`);
      if (toggleBtn) {
        paintStateSwitch(toggleBtn, !!data.enabled);
      }
    } else {
      alert('Error al cambiar estado de limpieza: ' + (data.message || 'Error desconocido'));
    }
  })
  .catch(error => {
    console.error('Error:', error);
    alert('Error de conexión al cambiar estado de limpieza');
  });
}

// Event listeners para manejar data attributes en lugar de onclick
document.addEventListener('DOMContentLoaded', function() {
  // Navegación de carpetas
  document.querySelectorAll('[data-action="navigate"]').forEach(element => {
    element.addEventListener('click', function() {
      const url = this.getAttribute('data-url');
      if (url) {
        location.href = url;
      }
    });
  });

  // Seleccionar todos los checkboxes
  document.querySelectorAll('[data-action="select-all"]').forEach(button => {
    button.addEventListener('click', function() {
      const checkboxes = document.querySelectorAll('.email-checkbox');
      const allChecked = Array.from(checkboxes).every(cb => cb.checked);
      
      // Si todos están seleccionados, deseleccionar todos; sino, seleccionar todos
      checkboxes.forEach(checkbox => {
        checkbox.checked = !allChecked;
      });
      
      // Cambiar el icono del botón
      const icon = this.querySelector('i');
      if (allChecked) {
        icon.className = 'fas fa-check-square';
        this.title = 'Seleccionar Todos';
        this.setAttribute('aria-label', 'Seleccionar todos los correos');
      } else {
        icon.className = 'fas fa-square';
        this.title = 'Deseleccionar Todos';
        this.setAttribute('aria-label', 'Deseleccionar todos los correos');
      }
    });
  });

  // Eliminar correos seleccionados
  document.querySelectorAll('[data-action="delete-selected"]').forEach(button => {
    button.addEventListener('click', function() {
      const selectedCheckboxes = document.querySelectorAll('.email-checkbox:checked');
      
      if (selectedCheckboxes.length === 0) {
        alert('Por favor selecciona al menos un correo para eliminar.');
        return;
      }
      
      const emailIds = Array.from(selectedCheckboxes).map(cb => cb.value);
      
      // Verificar si estamos en la página de papelera
      const currentUrl = window.location.pathname;
      const isInTrashPage = currentUrl.includes('/trash');
      
      let confirmMessage, fetchUrl;
      
      if (isInTrashPage) {
        confirmMessage = `⚠️ ¿Eliminar PERMANENTEMENTE ${emailIds.length} correo(s)?\n\n❌ Esta acción NO se puede deshacer\n\n¿Continuar?`;
        fetchUrl = '/admin/email-buzon/permanently-delete/';
      } else {
        confirmMessage = `¿Estás seguro de que quieres mover a papelera ${emailIds.length} correo(s) seleccionado(s)?`;
        fetchUrl = '/admin/email-buzon/move-to-trash/';
      }
      
      if (confirm(confirmMessage)) {
        // Procesar cada email seleccionado
        Promise.all(emailIds.map(emailId => {
          return fetch(`${fetchUrl}${emailId}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRFToken': document.querySelector('#csrf_token').value
            }
          }).then(response => response.json());
        }))
        .then(responses => {
          // Verificar que todas las respuestas sean exitosas
          const allSuccessful = responses.every(response => response.success);
          if (allSuccessful) {
            // Recargar la página para mostrar los cambios
            location.reload();
          } else {
            const action = isInTrashPage ? 'eliminar permanentemente' : 'mover a papelera';
            alert(`Error al ${action} algunos correos. Por favor intenta de nuevo.`);
          }
        })
        .catch(error => {
          console.error('Error:', error);
          const action = isInTrashPage ? 'eliminar permanentemente' : 'mover a papelera';
          alert(`Error al ${action} los correos seleccionados.`);
        });
      }
    });
  });

  // Event listeners para el modal de respuesta
  document.querySelectorAll('[data-action="close-reply-modal"]').forEach(button => {
    button.addEventListener('click', closeReplyModal);
  });

  // Event listeners para el modal de reenvío
  document.querySelectorAll('[data-action="close-forward-modal"]').forEach(button => {
    button.addEventListener('click', closeForwardModal);
  });

  // Event listener para el formulario de respuesta
  const replyForm = document.getElementById('replyEmailForm');
  if (replyForm) {
    replyForm.addEventListener('submit', handleReplySubmit);
  }

  // Event listener para el formulario de reenvío
  const forwardForm = document.getElementById('forwardEmailForm');
  if (forwardForm) {
    forwardForm.addEventListener('submit', handleForwardSubmit);
  }

  // Event listener para cerrar modal de respuesta al hacer clic fuera (mejorado para Chrome)
  const replyModal = document.getElementById('replyEmailModal');
  if (replyModal) {
    // Función para manejar clic en modal (compatible con Chrome)
    function handleReplyModalClick(e) {
      if (e.target === replyModal || e.target.id === 'replyEmailModal') {
        e.preventDefault();
        e.stopPropagation();
        closeReplyModal();
        return false;
      }
    }
    
    replyModal.addEventListener('click', handleReplyModalClick, true); // Capture phase
    replyModal.addEventListener('mousedown', function(e) {
      if (e.target === replyModal || e.target.id === 'replyEmailModal') {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    
    // Prevenir que el contenido del modal cierre el modal
    const replyModalContent = replyModal.querySelector('.edit-modal-content, .modal-content');
    if (replyModalContent) {
      replyModalContent.addEventListener('click', function(e) {
        e.stopPropagation();
      });
      replyModalContent.addEventListener('mousedown', function(e) {
        e.stopPropagation();
      });
    }
  }

  // Event listener para cerrar modal de reenvío al hacer clic fuera (mejorado para Chrome)
  const forwardModal = document.getElementById('forwardEmailModal');
  if (forwardModal) {
    // Función para manejar clic en modal (compatible con Chrome)
    function handleForwardModalClick(e) {
      if (e.target === forwardModal || e.target.id === 'forwardEmailModal') {
        e.preventDefault();
        e.stopPropagation();
        closeForwardModal();
        return false;
      }
    }
    
    forwardModal.addEventListener('click', handleForwardModalClick, true); // Capture phase
    forwardModal.addEventListener('mousedown', function(e) {
      if (e.target === forwardModal || e.target.id === 'forwardEmailModal') {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    
    // Prevenir que el contenido del modal cierre el modal
    const forwardModalContent = forwardModal.querySelector('.edit-modal-content, .modal-content');
    if (forwardModalContent) {
      forwardModalContent.addEventListener('click', function(e) {
        e.stopPropagation();
      });
      forwardModalContent.addEventListener('mousedown', function(e) {
        e.stopPropagation();
      });
    }
  }

  // Event listeners para el menú contextual
  document.querySelectorAll('[data-action="context-reply"]').forEach(item => {
    item.addEventListener('click', contextReply);
  });

  document.querySelectorAll('[data-action="context-forward"]').forEach(item => {
    item.addEventListener('click', contextForward);
  });

  document.querySelectorAll('[data-action="context-mark-read"]').forEach(item => {
    item.addEventListener('click', contextMarkAsRead);
  });

  document.querySelectorAll('[data-action="move-to-inbox"]').forEach(item => {
    item.addEventListener('click', contextMoveToInbox);
  });

  document.querySelectorAll('[data-action="move-to-trash"]').forEach(item => {
    item.addEventListener('click', contextMoveToTrash);
  });

  document.querySelectorAll('[data-action="move-to-spam"]').forEach(item => {
    item.addEventListener('click', contextMoveToSpam);
  });

  document.querySelectorAll('[data-action="move-to-tag"]').forEach(item => {
    item.addEventListener('click', function() {
      const tagId = this.getAttribute('data-tag-id');
      contextMoveToTag(tagId);
    });
  });

  document.querySelectorAll('[data-action="context-delete"]').forEach(item => {
    item.addEventListener('click', contextDelete);
  });

  // Acordeón desplegable
  document.querySelectorAll('[data-action="toggle-accordion"]').forEach(header => {
    header.addEventListener('click', function(e) {
      if (e.target.closest('#smtpDomainInfoBtn')) return;
      const targetId = this.getAttribute('data-target');
      const content = document.getElementById(targetId);
      
      if (content) {
        // Toggle contenido
        if (content.classList.contains('hidden')) {
          content.classList.remove('hidden');
          this.classList.add('active');
        } else {
          content.classList.add('hidden');
          this.classList.remove('active');
        }
      }
    });
  });

  const smtpDomainInfoBtn = document.getElementById('smtpDomainInfoBtn');
  const smtpDomainInfoModal = document.getElementById('smtpDomainInfoModal');
  const closeSmtpDomainInfoBtn = document.getElementById('closeSmtpDomainInfoBtn');
  const okSmtpDomainInfoBtn = document.getElementById('okSmtpDomainInfoBtn');

  function openSmtpDomainInfoModal() {
    if (!smtpDomainInfoModal) return;
    smtpDomainInfoModal.removeAttribute('hidden');
    smtpDomainInfoModal.classList.remove('popup-hide');
    smtpDomainInfoModal.classList.add('popup-show');
  }

  function closeSmtpDomainInfoModal() {
    if (!smtpDomainInfoModal) return;
    smtpDomainInfoModal.classList.remove('popup-show');
    smtpDomainInfoModal.classList.add('popup-hide');
    smtpDomainInfoModal.setAttribute('hidden', '');
  }

  if (smtpDomainInfoBtn) {
    smtpDomainInfoBtn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      openSmtpDomainInfoModal();
    });
  }
  if (closeSmtpDomainInfoBtn) closeSmtpDomainInfoBtn.addEventListener('click', closeSmtpDomainInfoModal);
  if (okSmtpDomainInfoBtn) okSmtpDomainInfoBtn.addEventListener('click', closeSmtpDomainInfoModal);
  document.addEventListener('mousedown', function(e) {
    if (!smtpDomainInfoModal || !smtpDomainInfoModal.classList.contains('popup-show')) return;
    if (smtpDomainInfoModal.contains(e.target)) return;
    if (smtpDomainInfoBtn && smtpDomainInfoBtn.contains(e.target)) return;
    closeSmtpDomainInfoModal();
  });

  // Botones de configuración de etiquetas
  document.querySelectorAll('[data-action="tag-settings"]').forEach(button => {
    button.addEventListener('click', function(event) {
      event.stopPropagation(); // Evitar que se active el click de la carpeta
      const tagId = this.getAttribute('data-tag-id');
      const tagName = this.getAttribute('data-tag-name');
      const tagColor = this.getAttribute('data-tag-color');
      openEditTagModal(tagId, tagName, tagColor);
    });
  });

  // Items de email clickeables
  bindEmailListItemEvents();

  // Botones de acción de emails
  document.querySelectorAll('[data-action="restore"]').forEach(button => {
    button.addEventListener('click', function(event) {
      event.stopPropagation();
      const emailId = this.getAttribute('data-email-id');
      restoreFromTrash(emailId);
    });
  });

  document.querySelectorAll('[data-action="delete-permanent"]').forEach(button => {
    button.addEventListener('click', function(event) {
      event.stopPropagation();
      const emailId = this.getAttribute('data-email-id');
      permanentlyDelete(emailId);
    });
  });

  document.querySelectorAll('[data-action="move-trash"]').forEach(button => {
    button.addEventListener('click', function(event) {
      event.stopPropagation();
      const emailId = this.getAttribute('data-email-id');
      moveToTrash(emailId);
    });
  });

  // Botones de creación de etiquetas
  document.querySelectorAll('[data-action="create-tag"]').forEach(button => {
    button.addEventListener('click', function() {
      openCreateTagModal();
    });
  });

  // Checkboxes con stop propagation
  document.querySelectorAll('[data-action="stop-propagation"]').forEach(element => {
    element.addEventListener('click', function(event) {
      event.stopPropagation();
    });
  });

  // Botones de confirmación de eliminación de etiquetas
  document.querySelectorAll('[data-action="confirm-delete-tag"]').forEach(button => {
    button.addEventListener('click', function() {
      confirmDeleteTag();
    });
  });

  // Botones de cerrar modales
  document.querySelectorAll('[data-action="close-forwarding-modal"]').forEach(button => {
    button.addEventListener('click', function() {
      closeEditForwardingModal();
    });
  });

  document.querySelectorAll('[data-action="close-cleanup-modal"]').forEach(button => {
    button.addEventListener('click', function() {
      closeEditCleanupModal();
    });
  });

  document.querySelectorAll('[data-action="close-view-modal"]').forEach(button => {
    button.addEventListener('click', function() {
      closeViewEmailModal();
    });
  });

  const newerMailBtn = document.getElementById('buzonEmailNewerBtn');
  const olderMailBtn = document.getElementById('buzonEmailOlderBtn');
  if (newerMailBtn) {
    newerMailBtn.addEventListener('click', function () {
      stepBuzonEmail(-1);
    });
  }
  if (olderMailBtn) {
    olderMailBtn.addEventListener('click', function () {
      stepBuzonEmail(1);
    });
  }
  document.addEventListener('keydown', function (event) {
    const modal = document.getElementById('viewEmailModal');
    if (!modal || modal.classList.contains('hidden')) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      stepBuzonEmail(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      stepBuzonEmail(1);
    }
  });

  // Botones de tabs de email
  document.querySelectorAll('[data-action="show-tab"]').forEach(button => {
    button.addEventListener('click', function() {
      const tab = this.getAttribute('data-tab');
      showEmailTab(tab, this);
    });
  });

  document.querySelectorAll('[data-action="move-to-trash"]').forEach(button => {
    button.addEventListener('click', function() {
      moveEmailToTrash();
    });
  });

  document.querySelectorAll('[data-action="delete-permanent"]').forEach(button => {
    button.addEventListener('click', function() {
      deleteEmailPermanently();
    });
  });

  // Aplicar colores dinámicos a etiquetas
  applyDynamicColors();
});

// Función para aplicar colores dinámicos
function applyDynamicColors() {
  // Aplicar colores a iconos de etiquetas
  document.querySelectorAll('.email-folder.tag-folder').forEach(tagFolder => {
    const icon = tagFolder.querySelector('i.fa-tag');
    const button = tagFolder.querySelector('button[data-tag-color]');
    if (icon && button) {
      const color = button.getAttribute('data-tag-color');
      if (color) {
        icon.style.color = color;
      }
    }
  });

  // Aplicar colores a email tags
  document.querySelectorAll('.email-tag[data-color]').forEach(element => {
    const color = element.getAttribute('data-color');
    element.style.backgroundColor = color;
  });

  // Aplicar colores a iconos del menú contextual
  document.querySelectorAll('.context-menu-item i.fa-tag[data-color]').forEach(icon => {
    const color = icon.getAttribute('data-color');
    if (color) {
      icon.style.color = color;
    }
  });
}

// Funciones auxiliares para manejar visibilidad con clases CSS
function showElement(element) {
  if (typeof element === 'string') {
    element = document.getElementById(element);
  }
  if (element) {
    element.classList.remove('hidden');
    // Para modales que usan .edit-modal, agregar clase show
    if (element.classList.contains('edit-modal')) {
      element.classList.add('show');
    }
  }
}

function hideElement(element) {
  if (typeof element === 'string') {
    element = document.getElementById(element);
  }
  if (element) {
    element.classList.add('hidden');
    // Para modales que usan .edit-modal, remover clase show
    if (element.classList.contains('edit-modal')) {
      element.classList.remove('show');
    }
  }
}

function toggleElement(element) {
  if (typeof element === 'string') {
    element = document.getElementById(element);
  }
  if (element) {
    element.classList.toggle('hidden');
  }
}

document.addEventListener('DOMContentLoaded', function () {
  var perPage = document.getElementById('buzonPerPageSelect');
  if (perPage && perPage.form) {
    perPage.addEventListener('change', function () {
      perPage.form.submit();
    });
  }

  renderFolderChips('smtpFoldersValue', 'smtpFolderChips');
  renderFolderChips('cleanupFoldersValue', 'cleanupFolderChips');
  if (window.refreshSmtpAddressList) window.refreshSmtpAddressList();
  const smtpAddressSearch = document.getElementById('smtpAddressSearch');
  if (smtpAddressSearch) {
    smtpAddressSearch.addEventListener('input', function() {
      window.smtpAddressPage = 1;
      if (window.refreshSmtpAddressList) window.refreshSmtpAddressList();
    });
  }
  const smtpAddressPrev = document.getElementById('smtpAddressPrev');
  const smtpAddressNext = document.getElementById('smtpAddressNext');
  if (smtpAddressPrev) {
    smtpAddressPrev.addEventListener('click', function() {
      window.smtpAddressPage = Math.max(1, (window.smtpAddressPage || 1) - 1);
      if (window.refreshSmtpAddressList) window.refreshSmtpAddressList();
    });
  }
  if (smtpAddressNext) {
    smtpAddressNext.addEventListener('click', function() {
      window.smtpAddressPage = (window.smtpAddressPage || 1) + 1;
      if (window.refreshSmtpAddressList) window.refreshSmtpAddressList();
    });
  }

  let folderInput = null;
  let folderChips = null;

  function openSmtpFolderModal(inputId, chipsId) {
    folderInput = document.getElementById(inputId);
    folderChips = document.getElementById(chipsId);
    const selected = parseFolderKeys(folderInput ? folderInput.value : '');
    const active = selected.length ? selected : ['inbox'];
    const box = document.getElementById('smtpFolderChoices');
    if (!box) return;
    box.textContent = '';
    const search = document.getElementById('smtpFolderSearch');
    if (search) search.value = '';
    smtpFolderCatalog().forEach(function(item) {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = item.value;
      checkbox.checked = active.indexOf(item.value) !== -1;
      label.appendChild(checkbox);
      label.appendChild(document.createTextNode(' ' + item.label));
      box.appendChild(label);
    });
    showElement('smtpFoldersModal');
  }

  function closeSmtpFolderModal() {
    hideElement('smtpFoldersModal');
  }

  document.querySelectorAll('.smtp-folders-open').forEach(function(btn) {
    btn.addEventListener('click', function() {
      openSmtpFolderModal(btn.getAttribute('data-folders-target'), btn.getAttribute('data-chips-target'));
    });
  });

  const smtpFolderSearch = document.getElementById('smtpFolderSearch');
  if (smtpFolderSearch) {
    smtpFolderSearch.addEventListener('input', function() {
      const query = smtpFolderSearch.value.trim().toLowerCase();
      const box = document.getElementById('smtpFolderChoices');
      if (!box) return;
      box.querySelectorAll('label').forEach(function(label) {
        const name = label.textContent.trim().toLowerCase();
        label.hidden = !!(query && name.indexOf(query) === -1);
      });
    });
  }

  const okFolders = document.getElementById('okSmtpFoldersModal');
  if (okFolders) {
    okFolders.addEventListener('click', function() {
      const box = document.getElementById('smtpFolderChoices');
      const keys = box ? [...box.querySelectorAll('input:checked')].map(function(input) { return input.value; }) : [];
      if (folderInput) folderInput.value = JSON.stringify(keys.length ? keys : ['inbox']);
      if (folderInput && folderChips) renderFolderChips(folderInput.id, folderChips.id);
      closeSmtpFolderModal();
    });
  }
  ['closeSmtpFoldersModal'].forEach(function(id) {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', closeSmtpFolderModal);
  });

  const smtpFoldersModal = document.getElementById('smtpFoldersModal');
  if (smtpFoldersModal) {
    smtpFoldersModal.addEventListener('click', function(e) {
      if (e.target === smtpFoldersModal) closeSmtpFolderModal();
    });
    const smtpFoldersContent = smtpFoldersModal.querySelector('.edit-modal-content');
    if (smtpFoldersContent) {
      smtpFoldersContent.addEventListener('click', function(e) {
        e.stopPropagation();
      });
    }
  }

  const editForwardingForm = document.getElementById('editForwardingForm');
  if (editForwardingForm) {
    editForwardingForm.addEventListener('submit', function(e) {
      e.preventDefault();
      const submitBtn = editForwardingForm.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      const tokenEl = document.querySelector('#csrf_token');
      fetch(editForwardingForm.action, {
        method: 'POST',
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
          'X-CSRFToken': tokenEl ? tokenEl.value : '',
          'Accept': 'application/json'
        },
        body: new FormData(editForwardingForm)
      })
      .then(function(res) { return res.json(); })
      .then(function(data) {
        if (!data || !data.success || !data.forwarding) {
          alert((data && data.message) || 'No se pudo guardar el correo.');
          return;
        }
        const forwarding = data.forwarding;
        const editBtn = document.querySelector('.edit-forwarding-btn[data-forwarding-id="' + forwarding.id + '"]');
        if (editBtn) {
          editBtn.setAttribute('data-source', forwarding.source_email || '');
          editBtn.setAttribute('data-destination', forwarding.destination_email || '');
          editBtn.setAttribute('data-title', forwarding.title || '');
          editBtn.setAttribute('data-folders', JSON.stringify(forwarding.folders || []));
          const info = editBtn.closest('.forwarding-item').querySelector('.forwarding-info');
          const strong = info.querySelector('strong');
          if (strong) strong.textContent = forwarding.source_email || forwarding.destination_email || '';
          let title = info.querySelector('.forwarding-title');
          if (forwarding.title) {
            if (!title) {
              title = document.createElement('small');
              title.className = 'forwarding-title';
              info.appendChild(title);
            }
            title.textContent = forwarding.title;
          } else if (title) {
            title.remove();
          }
        }
        closeEditForwardingModal();
        if (window.refreshSmtpAddressList) window.refreshSmtpAddressList();
      })
      .catch(function() {
        alert('No se pudo guardar el correo.');
      })
      .finally(function() {
        if (submitBtn) submitBtn.disabled = false;
      });
    });
  }
});
