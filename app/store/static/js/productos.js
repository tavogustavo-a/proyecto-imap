// Paginación y búsqueda mejoradas para productos

document.addEventListener('DOMContentLoaded', function() {
  const tableBody = document.getElementById('products-table-body');
  const rows = Array.from(tableBody.querySelectorAll('tr[data-product-name]'));
  const showCountSelect = document.getElementById('showCount');
  const prevBtn = document.getElementById('prevPageBtn');
  const nextBtn = document.getElementById('nextPageBtn');
  const searchInput = document.getElementById('searchProductInput');
  let currentPage = 1;
  let perPage = parseInt(showCountSelect.value) || 20;

  function getFilteredRows() {
    return rows.filter(row => !row.classList.contains('filtered-out'));
  }

  function renderPage() {
    const filteredRows = getFilteredRows();
    const totalRows = filteredRows.length;
    const totalPages = showCountSelect.value === 'all' ? 1 : Math.ceil(totalRows / perPage);
    let start = showCountSelect.value === 'all' ? 0 : (currentPage - 1) * perPage;
    let end = showCountSelect.value === 'all' ? totalRows : start + perPage;
    let idx = 0;
    filteredRows.forEach((row, i) => {
      if (showCountSelect.value === 'all' || (i >= start && i < end)) {
        row.classList.remove('d-none');
      } else {
        row.classList.add('d-none');
      }
    });
    
    rows.forEach(row => {
      if (row.classList.contains('filtered-out')) {
        row.classList.add('d-none');
      }
    });
    prevBtn.disabled = currentPage <= 1;
    nextBtn.disabled = currentPage >= totalPages;
  }

  function filterRows() {
    const searchTerm = searchInput.value.toLowerCase();
    rows.forEach(row => {
      const productName = row.getAttribute('data-product-name');
      if (!searchTerm || productName.includes(searchTerm)) {
        row.classList.remove('filtered-out');
      } else {
        row.classList.add('filtered-out');
      }
    });
    currentPage = 1;
    renderPage();
  }

  showCountSelect.addEventListener('change', function() {
    perPage = this.value === 'all' ? rows.length : parseInt(this.value);
    currentPage = 1;
    renderPage();
  });

  prevBtn.addEventListener('click', function() {
    if (currentPage > 1) {
      currentPage--;
      renderPage();
    }
  });

  nextBtn.addEventListener('click', function() {
    const filteredRows = getFilteredRows();
    const totalPages = showCountSelect.value === 'all' ? 1 : Math.ceil(filteredRows.length / perPage);
    if (currentPage < totalPages) {
      currentPage++;
      renderPage();
    }
  });

  searchInput.addEventListener('input', filterRows);
  
  // Manejar el evento de limpiar (cuando se presiona la 'x' nativa)
  searchInput.addEventListener('search', function() {
    // Si el campo está vacío, filtrar todas las filas
    if (this.value === '') {
      filterRows();
    }
  });

  // Inicializa la paginación correctamente al cargar
  filterRows();

  const editModal = document.getElementById('editProductModal');
  const editForm = document.getElementById('editProductForm');
  const editError = document.getElementById('editProductError');
  const catalogNode = document.getElementById('productsEditCatalog');
  if (!editModal || !editForm || !catalogNode) return;

  let catalog = [];
  try {
    catalog = JSON.parse(catalogNode.textContent || '[]');
  } catch (e) {
    catalog = [];
  }
  const byId = new Map(catalog.map((item) => [String(item.id), item]));
  const imagesBase = editModal.getAttribute('data-images-base') || '/static/images/';
  const nameInput = document.getElementById('editProductName');
  const copInput = document.getElementById('editProductPriceCop');
  const usdInput = document.getElementById('editProductPriceUsd');
  const imageSelect = document.getElementById('editProductImageSelect');
  const imageTrigger = document.getElementById('editProductImageTrigger');
  const imageGrid = document.getElementById('editProductImageGrid');
  const imageOverlay = document.getElementById('editProductImageOverlay');
  const preview = document.getElementById('editProductPreview');
  const descriptionInput = document.getElementById('editProductDescription');
  const copLabel = (document.getElementById('products-table') || {}).dataset
    ? document.getElementById('products-table').dataset.copLabel || 'COP'
    : 'COP';
  let editingId = null;

  function showEditError(message) {
    if (!editError) return;
    if (!message) {
      editError.hidden = true;
      editError.textContent = '';
      return;
    }
    editError.hidden = false;
    editError.textContent = message;
  }

  function closeImageGrid() {
    if (imageGrid) imageGrid.style.display = 'none';
    if (imageOverlay) imageOverlay.style.display = 'none';
  }

  function syncPreview() {
    const file = imageSelect ? imageSelect.value : 'none';
    if (preview) {
      preview.src = file && file !== 'none' ? imagesBase + file : imagesBase + 'stream1.png';
    }
  }

  function closeEditModal() {
    closeImageGrid();
    editModal.classList.add('d-none');
    editingId = null;
    showEditError('');
  }

  function openEditModal(id) {
    const item = byId.get(String(id));
    if (!item) return;
    editingId = String(id);
    nameInput.value = item.name || '';
    nameInput.readOnly = !!item.is_preset;
    copInput.value = item.price_cop;
    usdInput.value = item.price_usd;
    descriptionInput.value = item.description || '';
    if (imageSelect) {
      const image = item.image_filename || 'none';
      imageSelect.value = Array.from(imageSelect.options).some((opt) => opt.value === image) ? image : 'none';
    }
    syncPreview();
    showEditError('');
    closeImageGrid();
    editModal.classList.remove('d-none');
    nameInput.focus();
  }

  document.querySelectorAll('.js-edit-product').forEach((btn) => {
    btn.addEventListener('click', function () {
      openEditModal(this.getAttribute('data-product-id'));
    });
  });

  document.getElementById('editProductCancel').addEventListener('click', closeEditModal);
  editModal.addEventListener('click', function (event) {
    if (event.target === editModal) closeEditModal();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && !editModal.classList.contains('d-none')) closeEditModal();
  });

  if (imageSelect) imageSelect.addEventListener('change', syncPreview);
  if (imageTrigger && imageGrid && imageSelect) {
    imageTrigger.addEventListener('click', function (event) {
      event.stopPropagation();
      if (imageGrid.style.display === 'grid') {
        closeImageGrid();
        return;
      }
      imageGrid.innerHTML = '';
      Array.from(imageSelect.options).forEach((opt) => {
        if (!opt.value || opt.value === 'none') return;
        const imgEl = document.createElement('img');
        imgEl.src = imagesBase + opt.value;
        imgEl.alt = opt.value;
        imgEl.addEventListener('click', function (e) {
          e.stopPropagation();
          imageSelect.value = opt.value;
          syncPreview();
          closeImageGrid();
        });
        imageGrid.appendChild(imgEl);
      });
      imageGrid.style.display = 'grid';
      if (imageOverlay) imageOverlay.style.display = 'block';
    });
    if (imageOverlay) imageOverlay.addEventListener('click', closeImageGrid);
  }

  function applyProductToRow(product) {
    byId.set(String(product.id), product);
    const row = document.getElementById('product-row-' + product.id);
    if (!row) return;
    row.setAttribute('data-product-name', String(product.name || '').toLowerCase());
    const nameNode = row.querySelector('.product-name-clamp') || row.querySelector('.name-col');
    if (nameNode) nameNode.textContent = product.name || '';
    const imageCell = row.querySelector('.image-col');
    if (imageCell) {
      imageCell.textContent = '';
      if (product.image_filename && product.image_filename !== 'none') {
        const img = document.createElement('img');
        img.src = imagesBase + product.image_filename;
        img.alt = product.name || '';
        img.className = 'product-image';
        imageCell.appendChild(img);
      } else {
        const empty = document.createElement('span');
        empty.className = 'no-image-placeholder';
        empty.textContent = '-';
        imageCell.appendChild(empty);
      }
    }
    const prices = row.querySelectorAll('.product-price-line');
    if (prices[0]) prices[0].textContent = '$' + product.price_cop + ' ' + copLabel;
    if (prices[1]) {
      prices[1].textContent = '$' + product.price_usd + ' USD';
      prices[1].classList.add('productos-usd-color');
    }
    const toggle = row.querySelector('button.user-switch');
    if (toggle && typeof paintStateSwitch === 'function') paintStateSwitch(toggle, !!product.enabled);
    document.querySelectorAll('.product-checkbox-name[data-product-id="' + product.id + '"]').forEach((node) => {
      node.textContent = product.name || '';
    });
  }

  editForm.addEventListener('submit', function (event) {
    event.preventDefault();
    if (!editingId) return;
    const source = document.querySelector('.js-edit-product[data-product-id="' + editingId + '"]');
    const url = source ? source.getAttribute('data-edit-url') : '';
    if (!url) return;
    const csrfMeta = document.querySelector('meta[name="csrf_token"]');
    const csrf = csrfMeta ? csrfMeta.getAttribute('content') : '';
    const submitBtn = editForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    showEditError('');
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': csrf
      },
      body: JSON.stringify({
        name: nameInput.value,
        price_cop: copInput.value,
        price_usd: usdInput.value,
        image_filename: imageSelect ? imageSelect.value : 'none',
        description: descriptionInput.value,
        enabled: !!(byId.get(editingId) && byId.get(editingId).enabled)
      })
    })
      .then((response) => response.json().then((data) => ({ ok: response.ok, data })))
      .then(({ ok, data }) => {
        if (!ok || !data.success) {
          showEditError((data && data.error) || 'No se pudo actualizar el producto.');
          return;
        }
        applyProductToRow(data.product);
        closeEditModal();
      })
      .catch(() => {
        showEditError('No se pudo actualizar el producto.');
      })
      .finally(() => {
        if (submitBtn) submitBtn.disabled = false;
      });
  });
});

function createProduct() {
  const form = document.getElementById('newProductForm');
  const formData = new FormData(form);

  fetch('/admin/productos', {
    method: 'POST',
    body: formData
  })
  .then(response => response.json())
  .then(data => {
    if (data.success) {
      alert('Producto creado exitosamente');
      form.reset();
      loadProducts(); // Recargar la lista
    } else {
      alert('Error al crear el producto: ' + data.error);
    }
  })
  .catch(error => {
    alert('Error al crear el producto');
  });
} 
