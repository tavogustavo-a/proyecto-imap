from pathlib import Path

path = Path(r"app/store/templates/store_front.html")
text = path.read_text(encoding="utf-8")
start = text.index('  <section id="saldoCuponProductos"')
end = text.index('  {% if store_view_only|default(false) %}', start)
replacement = r'''  <section id="saldoCuponProductos" class="store-section--productos" aria-label="Nuestros productos"
           data-create-url="{{ url_for('store_bp.api_saldo_cupon_create') }}"
           data-ready="{{ '1' if saldo_cupon_ready else '0' }}">
    <p class="saldo-cupon-intro">Bloc de notas está disponible para todos los clientes. Los productos aparecen aquí cuando quedan configurados.</p>
    <div class="store-products-wrap store-products-wrap--view-grid d-flex flex-wrap gap-1">
      <div class="card product-texture-bg product-card product-card--saldo">
        <div class="product-img-container">
          <img src="{{ url_for('static', filename='images/bloc-notas.svg') }}" alt="Bloc de notas" class="product-img">
        </div>
        <div class="product-card-name-col">
          <div class="product-name">Bloc de notas</div>
        </div>
        <div class="product-card-price-row d-flex align-items-center justify-content-center">
          <div class="product-price-col">
            <span class="product-price-cop">{% if saldo_cupon_ready %}Saldo de licencias{% else %}Sin configurar{% endif %}</span>
          </div>
        </div>
        {% if is_admin and saldo_cupon_ready %}
        <div class="product-card-actions-col">
          <div class="product-card-qty-add-row d-flex align-items-center justify-content-center">
            <button type="button" id="saldoCuponOpen" class="saldo-cupon-open" title="Crear saldo cupón" aria-label="Crear saldo cupón" aria-haspopup="dialog">
              <i class="fas fa-ticket-alt" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        {% endif %}
      </div>
    </div>
    <p class="bloc-api-url">{{ request.url_root.rstrip('/') }}/api/partner/v1</p>
    {% if is_admin and saldo_cupon_ready %}
    <div id="saldoCuponModal" class="saldo-cupon-modal" hidden>
      <div class="saldo-cupon-modal__card" role="dialog" aria-modal="true" aria-labelledby="saldoCuponTitle">
        <div class="saldo-cupon-modal__head">
          <h3 id="saldoCuponTitle" class="saldo-cupon-panel__title">Saldo cupón</h3>
          <button type="button" id="saldoCuponClose" class="saldo-cupon-close" aria-label="Cerrar">✕</button>
        </div>
        <p class="saldo-cupon-panel__note">Queda pendiente, reserva el saldo de la tienda y también queda pendiente en el bloc.</p>
        <label class="saldo-cupon-label" for="saldoCuponAmount">Saldo</label>
        <input type="number" id="saldoCuponAmount" class="search-input" min="0.01" step="0.01" placeholder="Monto" autocomplete="off">
        <label class="saldo-cupon-label" for="saldoCuponCode">Código</label>
        <input type="text" id="saldoCuponCode" class="search-input" placeholder="Opcional" autocomplete="off">
        <label class="saldo-cupon-label" for="saldoCuponUses">Usos</label>
        <input type="number" id="saldoCuponUses" class="search-input" min="1" step="1" value="1" autocomplete="off">
        <label class="saldo-cupon-label" for="saldoCuponDays">Días, opcional</label>
        <input type="number" id="saldoCuponDays" class="search-input" min="0" step="1" placeholder="Sin vencimiento" autocomplete="off">
        <button type="button" id="saldoCuponSave" class="saldo-cupon-save">Crear</button>
        <p id="saldoCuponMsg" class="saldo-cupon-msg" role="status"></p>
      </div>
    </div>
    {% endif %}
  </section>

'''
path.write_text(text[:start] + replacement + text[end:], encoding="utf-8")
print("spliced", end - start)
