# app/models/service.py

from app.extensions import db
from app.models.alias import ServiceAlias
from app.models.service_icon import ServiceIcon

# Colores base de la plantilla códigos (botones y descripciones)
CODIGOS_NORMAL_COLOR1 = "#1e3a8a"
CODIGOS_NORMAL_COLOR2 = "#2563eb"
CODIGOS_CLICK_COLOR1 = "#172554"
CODIGOS_CLICK_COLOR2 = "#1e40af"
# Tercer tono del clic: más oscuro, misma familia navy
UI_CLICK_DARK = "#0f172a"
CODIGOS_ALIAS_COLOR1 = "#1e293b"
CODIGOS_ALIAS_COLOR2 = "#334155"

# Tablas asociativas para Filter y Regex
service_regex = db.Table(
    "service_regex",
    db.Column("service_id", db.Integer, db.ForeignKey("services.id", ondelete='CASCADE'), primary_key=True),
    db.Column("regex_id", db.Integer, db.ForeignKey("regexes.id", ondelete='CASCADE'), primary_key=True)
)

service_filter = db.Table(
    "service_filter",
    db.Column("service_id", db.Integer, db.ForeignKey("services.id", ondelete='CASCADE'), primary_key=True),
    db.Column("filter_id", db.Integer, db.ForeignKey("filters.id", ondelete='CASCADE'), primary_key=True)
)


class ServiceModel(db.Model):
    __tablename__ = "services"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), unique=True, nullable=False)
    color = db.Column(db.String(50), default="black")       # Color de texto
    border_color = db.Column(db.String(50), default=CODIGOS_NORMAL_COLOR1) # Contorno
    gradient_color = db.Column(db.String(50), default=CODIGOS_NORMAL_COLOR2) # Segundo color para degradado
    click_color1 = db.Column(db.String(50), default=CODIGOS_CLICK_COLOR1) # Color 1 al hacer clic
    click_color2 = db.Column(db.String(50), default=CODIGOS_CLICK_COLOR2) # Color 2 al hacer clic
    position = db.Column(db.Integer, default=1)
    # Misma clave en otro proyecto (otra BD) con distinto id/nombre visible; enlaza regex/filtros equivalentes
    match_key = db.Column(db.String(64), nullable=True, unique=True, index=True)
    enabled = db.Column(db.Boolean, default=True)
    protected = db.Column(db.Boolean, default=False)

    # Modos: off / on-no-usuarios / on-usuarios / on-no-usuarios-no-visible / sms
    visibility_mode = db.Column(db.String(30), default="off")
    consult_sms_2fa = db.Column(db.Boolean, default=False, nullable=False)
    consult_all_2fa = db.Column(db.Boolean, default=False, nullable=False)
    consult_all_sms = db.Column(db.Boolean, default=False, nullable=False)
    # Solo válido con un único botón on-usuarios: oculta el botón en códigos y la búsqueda lo usa sola.
    hide_on_page = db.Column(db.Boolean, default=False, nullable=False)

    @staticmethod
    def count_logged_in_buttons(exclude_id=None):
        q = ServiceModel.query.filter(ServiceModel.visibility_mode == "on-usuarios")
        if exclude_id is not None:
            q = q.filter(ServiceModel.id != exclude_id)
        return q.count()

    @staticmethod
    def sync_hide_on_page_for_logged_buttons():
        """Si hay más de un botón de usuarios logueados, apaga ocultar: si no, el oculto queda aislado."""
        n = ServiceModel.count_logged_in_buttons()
        if n <= 1:
            return 0
        return ServiceModel.query.filter(
            ServiceModel.visibility_mode == "on-usuarios",
            ServiceModel.hide_on_page == True,  # noqa: E712
        ).update({ServiceModel.hide_on_page: False}, synchronize_session=False)

    linked_2fa_emails = db.relationship(
        "ServiceLinked2faEmail",
        backref="service",
        cascade="all, delete-orphan",
        lazy="dynamic",
    )
    linked_sms_emails = db.relationship(
        "ServiceLinkedSmsEmail",
        backref="service",
        cascade="all, delete-orphan",
        lazy="dynamic",
    )

    # Relación many-to-many con RegexModel y FilterModel
    regexes = db.relationship(
        "RegexModel",
        secondary=service_regex,
        backref="services"
    )
    filters = db.relationship(
        "FilterModel",
        secondary=service_filter,
        backref="services"
    )

    # Relación con ServiceAlias
    aliases = db.relationship(
        "ServiceAlias",
        back_populates="service",
        cascade="all, delete-orphan"
    )

    # Relación con ServiceIcon (1 servicio => muchos iconos)
    service_icons = db.relationship(
        "ServiceIcon",
        back_populates="service",
        cascade="all, delete-orphan"
    )

    def __repr__(self):
        return f"<Service {self.name} (id={self.id}, visibility={self.visibility_mode})>"

    def to_dict(self, include_relations=False):
        data = {
            'id': self.id,
            'name': self.name,
            'match_key': self.match_key,
            'color': self.color,
            'border_color': self.border_color,
            'gradient_color': self.gradient_color,
            'click_color1': self.click_color1,
            'click_color2': self.click_color2,
            'position': self.position,
            'enabled': self.enabled,
            'protected': self.protected,
            'visibility_mode': self.visibility_mode
        }
        if include_relations:
            data['aliases'] = [alias.to_dict(include_icons=True) for alias in self.aliases]
            # data['service_icons'] = [icon.to_dict() for icon in self.service_icons] 
            
            # --- AÑADIDO: Exportar IDs de relaciones Many-to-Many ---
            data['filter_ids'] = [f.id for f in self.filters]
            data['regex_ids'] = [r.id for r in self.regexes]
            # --- FIN AÑADIDO ---
            
            # --- NUEVO: Exportar nombres de ServiceIcon --- 
            data['service_icon_names'] = [icon.icon_name for icon in self.service_icons]
            # --- FIN NUEVO ---
        return data


class ServiceLinked2faEmail(db.Model):
    __tablename__ = "service_linked_2fa_emails"
    __table_args__ = (
        db.UniqueConstraint("service_id", "email", name="uq_service_linked_2fa_email"),
    )

    id = db.Column(db.Integer, primary_key=True)
    service_id = db.Column(db.Integer, db.ForeignKey("services.id", ondelete="CASCADE"), nullable=False, index=True)
    email = db.Column(db.String(255), nullable=False, index=True)


class ServiceLinkedSmsEmail(db.Model):
    __tablename__ = "service_linked_sms_emails"
    __table_args__ = (
        db.UniqueConstraint("service_id", "sms_config_id", "email", name="uq_service_linked_sms_email"),
    )

    id = db.Column(db.Integer, primary_key=True)
    service_id = db.Column(db.Integer, db.ForeignKey("services.id", ondelete="CASCADE"), nullable=False, index=True)
    sms_config_id = db.Column(db.Integer, db.ForeignKey("sms_configs.id", ondelete="CASCADE"), nullable=False, index=True)
    email = db.Column(db.String(255), nullable=False, index=True)
