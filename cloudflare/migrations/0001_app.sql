-- Veri: tables used by the existing application. Photos are stored in R2;
-- the columns here keep their object keys and review metadata.
CREATE TABLE personas (
  codigo TEXT PRIMARY KEY NOT NULL,
  nombre TEXT NOT NULL DEFAULT '',
  rol TEXT,
  pin_hash TEXT,
  avatar_emoji TEXT,
  avatar_config TEXT,
  tool_access TEXT,
  profile_photo_url TEXT
);

CREATE TABLE config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  admin_password TEXT,
  groq_api_key TEXT,
  base_2025_updated_at TEXT,
  base_2026_updated_at TEXT,
  terminos_version TEXT NOT NULL DEFAULT '1.0',
  tools_visibility TEXT,
  coadmin_can_notify INTEGER NOT NULL DEFAULT 0
);
INSERT INTO config (id) VALUES (1);

CREATE TABLE productos (
  base TEXT NOT NULL CHECK (base IN ('2025', '2026')),
  codigo TEXT NOT NULL,
  nombre TEXT NOT NULL DEFAULT '',
  categoria TEXT,
  id_producto TEXT
);
CREATE INDEX productos_base_codigo ON productos (base, codigo);

CREATE TABLE supermercados (
  codigo TEXT PRIMARY KEY NOT NULL,
  nombre TEXT NOT NULL,
  cadena TEXT
);

CREATE TABLE repeticiones (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  codigo_producto TEXT,
  nombre_producto TEXT,
  categoria TEXT,
  fotografo TEXT,
  codigo_barras TEXT,
  motivo TEXT,
  estado TEXT NOT NULL DEFAULT 'pending',
  archivado INTEGER NOT NULL DEFAULT 0,
  fecha INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  foto_path TEXT,
  foto_subida_en TEXT,
  revision_estado TEXT DEFAULT 'pendiente',
  revision_motivo TEXT,
  revision_por TEXT,
  revision_fecha TEXT,
  en_proceso_por TEXT,
  en_proceso_desde TEXT
);
CREATE INDEX repeticiones_fecha ON repeticiones (fecha DESC);
CREATE INDEX repeticiones_foto_path ON repeticiones (foto_path) WHERE foto_path IS NOT NULL;

CREATE TABLE repeticion_fotos (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  repeticion_id TEXT NOT NULL REFERENCES repeticiones (id) ON DELETE CASCADE,
  nombre_archivo TEXT,
  ruta_archivo TEXT,
  foto_path TEXT,
  estado_revision TEXT,
  motivo_devolucion TEXT,
  subido_por TEXT,
  fecha_subida TEXT,
  estado TEXT,
  subida_en TEXT,
  revisada_por TEXT,
  revisado_por TEXT,
  revisada_en TEXT,
  fecha_revision TEXT,
  aprobada_en TEXT,
  eliminar_despues_de TEXT
);
CREATE INDEX repeticion_fotos_repeticion ON repeticion_fotos (repeticion_id);
CREATE INDEX repeticion_fotos_fecha ON repeticion_fotos (fecha_subida);
CREATE INDEX repeticion_fotos_ruta ON repeticion_fotos (ruta_archivo) WHERE ruta_archivo IS NOT NULL;
CREATE INDEX repeticion_fotos_foto_path ON repeticion_fotos (foto_path) WHERE foto_path IS NOT NULL;
CREATE UNIQUE INDEX repeticion_fotos_nueva_r2 ON repeticion_fotos (foto_path)
  WHERE foto_path LIKE 'r2:repetitions/%';

CREATE TABLE photo_deletions (
  path TEXT PRIMARY KEY NOT NULL,
  queued_at INTEGER NOT NULL
);

CREATE TABLE preferencias_usuario (
  codigo TEXT PRIMARY KEY NOT NULL,
  prefs TEXT NOT NULL
);

CREATE TABLE terminos_aceptaciones (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  codigo_persona TEXT NOT NULL,
  version TEXT NOT NULL,
  aceptado_en TEXT NOT NULL,
  UNIQUE (codigo_persona, version)
);

CREATE TABLE nombrados_diarios (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  codigo_persona TEXT NOT NULL,
  fecha TEXT NOT NULL,
  codigo TEXT,
  nombre TEXT,
  duplicado INTEGER NOT NULL DEFAULT 0,
  duplicado_codigo TEXT,
  duplicado_nombre TEXT,
  duplicado_tipo TEXT,
  duplicado_sesion INTEGER NOT NULL DEFAULT 0,
  duplicado_sesion_con TEXT,
  creado_en INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  tienda TEXT
);
CREATE INDEX nombrados_persona_fecha ON nombrados_diarios (codigo_persona, fecha, creado_en);
CREATE INDEX nombrados_creado ON nombrados_diarios (creado_en DESC);
CREATE INDEX nombrados_fecha ON nombrados_diarios (fecha DESC);

CREATE TABLE nombrado_compartido_sesiones (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  host_codigo TEXT NOT NULL,
  host_nombre TEXT,
  fecha TEXT NOT NULL,
  activa INTEGER NOT NULL DEFAULT 1,
  creado_en INTEGER NOT NULL,
  heartbeat INTEGER NOT NULL,
  base INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX nombrado_compartido_activa ON nombrado_compartido_sesiones (activa, fecha, heartbeat);

CREATE TABLE nombrado_compartido_participantes (
  sesion_id TEXT NOT NULL REFERENCES nombrado_compartido_sesiones (id) ON DELETE CASCADE,
  codigo_persona TEXT NOT NULL,
  nombre TEXT,
  heartbeat INTEGER NOT NULL,
  PRIMARY KEY (sesion_id, codigo_persona)
);

CREATE TABLE nombrado_compartido_puestos (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  sesion_id TEXT NOT NULL REFERENCES nombrado_compartido_sesiones (id) ON DELETE CASCADE,
  posicion INTEGER NOT NULL,
  codigo_persona TEXT NOT NULL,
  nombre_persona TEXT,
  estado TEXT NOT NULL DEFAULT 'reservado',
  codigo TEXT,
  nombre TEXT,
  creado_en INTEGER NOT NULL,
  actualizado_en INTEGER NOT NULL,
  UNIQUE (sesion_id, posicion)
);

CREATE TABLE carrito (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  codigo_producto TEXT NOT NULL,
  nombre_producto TEXT,
  base TEXT,
  codigo_persona TEXT NOT NULL,
  nombre_persona TEXT,
  fecha TEXT NOT NULL,
  excepcion INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX carrito_fecha ON carrito (fecha DESC);

CREATE TABLE carrito_grupos (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  nombre TEXT NOT NULL,
  miembros TEXT NOT NULL DEFAULT '[]',
  creado_por TEXT,
  creado_en INTEGER NOT NULL,
  tienda TEXT
);

CREATE TABLE carrito_tiendas (
  codigo_persona TEXT PRIMARY KEY NOT NULL,
  tienda TEXT NOT NULL,
  actualizado_en INTEGER NOT NULL
);

CREATE TABLE escaneos (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  codigo_persona TEXT NOT NULL,
  codigo_escaneado TEXT,
  codigo_producto TEXT,
  nombre_producto TEXT,
  base TEXT,
  estado TEXT,
  fecha TEXT NOT NULL
);
CREATE INDEX escaneos_fecha ON escaneos (fecha DESC);

CREATE TABLE feedback (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  codigo_persona TEXT NOT NULL,
  tipo TEXT NOT NULL,
  mensaje TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pending',
  fecha INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE INDEX feedback_fecha ON feedback (fecha DESC);

CREATE TABLE notificaciones (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  titulo TEXT NOT NULL,
  mensaje TEXT NOT NULL,
  tipo TEXT NOT NULL,
  autor_codigo TEXT NOT NULL,
  autor_nombre TEXT,
  autor_rol TEXT,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX notificaciones_fecha ON notificaciones (creado_en DESC);

CREATE TABLE presupuesto_grupos (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  nombre TEXT NOT NULL,
  presupuesto INTEGER NOT NULL,
  creado_por TEXT,
  creado_en INTEGER NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE presupuesto_miembros (
  grupo_id TEXT NOT NULL REFERENCES presupuesto_grupos (id) ON DELETE CASCADE,
  codigo_persona TEXT NOT NULL,
  asignacion INTEGER,
  PRIMARY KEY (grupo_id, codigo_persona)
);
CREATE INDEX presupuesto_miembros_persona ON presupuesto_miembros (codigo_persona, grupo_id);

CREATE TABLE presupuesto_gastos (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  grupo_id TEXT NOT NULL REFERENCES presupuesto_grupos (id) ON DELETE CASCADE,
  concepto TEXT NOT NULL,
  monto INTEGER NOT NULL,
  fecha TEXT NOT NULL,
  categoria TEXT,
  pagado_por TEXT,
  modo TEXT,
  comprobante_tipo TEXT,
  comprobante_path TEXT,
  consecutivo INTEGER,
  proveedor TEXT,
  notas TEXT,
  creado_por TEXT NOT NULL,
  creado_en INTEGER NOT NULL,
  anulado INTEGER NOT NULL DEFAULT 0,
  medio_pago TEXT,
  UNIQUE (grupo_id, consecutivo)
);
CREATE INDEX presupuesto_gastos_grupo_fecha ON presupuesto_gastos (grupo_id, fecha DESC, creado_en DESC);

CREATE TABLE presupuesto_partes (
  gasto_id TEXT NOT NULL REFERENCES presupuesto_gastos (id) ON DELETE CASCADE,
  codigo_persona TEXT NOT NULL,
  porcentaje REAL NOT NULL,
  monto INTEGER NOT NULL,
  PRIMARY KEY (gasto_id, codigo_persona)
);

CREATE TABLE presupuesto_solicitudes (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  gasto_id TEXT NOT NULL REFERENCES presupuesto_gastos (id) ON DELETE CASCADE,
  grupo_id TEXT NOT NULL REFERENCES presupuesto_grupos (id) ON DELETE CASCADE,
  solicitado_por TEXT NOT NULL,
  solicitado_nombre TEXT,
  motivo TEXT,
  estado TEXT NOT NULL DEFAULT 'pendiente',
  creado_en INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  resuelto_por TEXT,
  resuelto_en INTEGER
);
CREATE INDEX presupuesto_solicitudes_grupo ON presupuesto_solicitudes (grupo_id, creado_en DESC);

-- Queue keys in the same transaction as the metadata change. The Worker
-- checks for remaining references before deleting the R2 object.
CREATE TRIGGER repeticion_reemplaza_foto AFTER UPDATE OF foto_path ON repeticiones
WHEN OLD.foto_path IS NOT NULL AND OLD.foto_path <> '' AND OLD.foto_path IS NOT NEW.foto_path
BEGIN
  INSERT OR IGNORE INTO photo_deletions (path, queued_at) VALUES (OLD.foto_path, unixepoch() * 1000);
END;

CREATE TRIGGER repeticion_borra_foto AFTER DELETE ON repeticiones
WHEN OLD.foto_path IS NOT NULL AND OLD.foto_path <> ''
BEGIN
  INSERT OR IGNORE INTO photo_deletions (path, queued_at) VALUES (OLD.foto_path, unixepoch() * 1000);
END;

CREATE TRIGGER repeticion_foto_reemplaza_paths AFTER UPDATE OF foto_path, ruta_archivo ON repeticion_fotos
BEGIN
  INSERT OR IGNORE INTO photo_deletions (path, queued_at) SELECT OLD.foto_path, unixepoch() * 1000
    WHERE OLD.foto_path IS NOT NULL AND OLD.foto_path <> '' AND OLD.foto_path IS NOT NEW.foto_path;
  INSERT OR IGNORE INTO photo_deletions (path, queued_at) SELECT OLD.ruta_archivo, unixepoch() * 1000
    WHERE OLD.ruta_archivo IS NOT NULL AND OLD.ruta_archivo <> '' AND OLD.ruta_archivo IS NOT NEW.ruta_archivo;
END;

CREATE TRIGGER repeticion_foto_borra_paths AFTER DELETE ON repeticion_fotos
BEGIN
  INSERT OR IGNORE INTO photo_deletions (path, queued_at) SELECT OLD.foto_path, unixepoch() * 1000
    WHERE OLD.foto_path IS NOT NULL AND OLD.foto_path <> '';
  INSERT OR IGNORE INTO photo_deletions (path, queued_at) SELECT OLD.ruta_archivo, unixepoch() * 1000
    WHERE OLD.ruta_archivo IS NOT NULL AND OLD.ruta_archivo <> '';
END;

CREATE TRIGGER presupuesto_reemplaza_comprobante AFTER UPDATE OF comprobante_path ON presupuesto_gastos
WHEN OLD.comprobante_path IS NOT NULL AND OLD.comprobante_path <> '' AND OLD.comprobante_path IS NOT NEW.comprobante_path
BEGIN
  INSERT OR IGNORE INTO photo_deletions (path, queued_at) VALUES ('receipt:' || OLD.comprobante_path, unixepoch() * 1000);
END;

CREATE TRIGGER presupuesto_borra_comprobante AFTER DELETE ON presupuesto_gastos
WHEN OLD.comprobante_path IS NOT NULL AND OLD.comprobante_path <> ''
BEGIN
  INSERT OR IGNORE INTO photo_deletions (path, queued_at) VALUES ('receipt:' || OLD.comprobante_path, unixepoch() * 1000);
END;
