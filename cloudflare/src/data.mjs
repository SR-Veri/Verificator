import { verifyCartKey } from './auth.mjs';

const schemas = {
  personas: 'codigo nombre rol pin_hash avatar_emoji avatar_config tool_access profile_photo_url',
  config: 'id admin_password groq_api_key base_2025_updated_at base_2026_updated_at terminos_version tools_visibility coadmin_can_notify',
  productos: 'base codigo nombre categoria id_producto',
  supermercados: 'codigo nombre cadena',
  repeticiones: 'id codigo_producto nombre_producto categoria fotografo codigo_barras motivo estado archivado fecha foto_path foto_subida_en revision_estado revision_motivo revision_por revision_fecha en_proceso_por en_proceso_desde',
  repeticion_fotos: 'id repeticion_id nombre_archivo ruta_archivo foto_path estado_revision motivo_devolucion subido_por fecha_subida estado subida_en revisada_por revisado_por revisada_en fecha_revision aprobada_en eliminar_despues_de',
  preferencias_usuario: 'codigo prefs',
  terminos_aceptaciones: 'id codigo_persona version aceptado_en',
  nombrados_diarios: 'id codigo_persona fecha codigo nombre duplicado duplicado_codigo duplicado_nombre duplicado_tipo duplicado_sesion duplicado_sesion_con creado_en tienda',
  nombrado_compartido_sesiones: 'id host_codigo host_nombre fecha activa creado_en heartbeat base',
  nombrado_compartido_participantes: 'sesion_id codigo_persona nombre heartbeat',
  nombrado_compartido_puestos: 'id sesion_id posicion codigo_persona nombre_persona estado codigo nombre creado_en actualizado_en',
  carrito: 'id codigo_producto nombre_producto base codigo_persona nombre_persona fecha excepcion',
  carrito_grupos: 'id nombre miembros creado_por creado_en tienda',
  carrito_tiendas: 'codigo_persona tienda actualizado_en',
  escaneos: 'id codigo_persona codigo_escaneado codigo_producto nombre_producto base estado fecha',
  feedback: 'id codigo_persona tipo mensaje estado fecha',
  notificaciones: 'id titulo mensaje tipo autor_codigo autor_nombre autor_rol creado_en',
  presupuesto_grupos: 'id nombre presupuesto creado_por creado_en activo',
  presupuesto_miembros: 'grupo_id codigo_persona asignacion',
  presupuesto_gastos: 'id grupo_id concepto monto fecha categoria pagado_por modo comprobante_tipo comprobante_path consecutivo proveedor notas creado_por creado_en anulado medio_pago',
  presupuesto_partes: 'gasto_id codigo_persona porcentaje monto',
  presupuesto_solicitudes: 'id gasto_id grupo_id solicitado_por solicitado_nombre motivo estado creado_en resuelto_por resuelto_en',
};
export const dataTables = Object.fromEntries(Object.entries(schemas).map(([name, fields]) => [name, fields.split(' ')]));

const bools = new Set(['coadmin_can_notify', 'archivado', 'duplicado', 'duplicado_sesion', 'activa', 'excepcion', 'activo', 'anulado', 'has_pin', 'groq_api_key_configured']);
const jsonFields = new Set(['prefs', 'tool_access', 'tools_visibility', 'miembros', 'presupuesto_partes']);
const secretFields = new Set(['pin_hash', 'admin_password', 'groq_api_key']);
const numericFields = new Set(['posicion', 'heartbeat', 'consecutivo', 'monto', 'presupuesto', 'asignacion', 'porcentaje']);
const upsertKeys = {
  personas: ['codigo'],
  preferencias_usuario: ['codigo'],
  nombrado_compartido_participantes: ['sesion_id', 'codigo_persona'],
  carrito_tiendas: ['codigo_persona'],
  presupuesto_miembros: ['grupo_id', 'codigo_persona'],
};

class DataError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const invalid = message => { throw new DataError(400, message); };
const deny = () => { throw new DataError(403, 'No tienes permiso para esta operación.'); };
const quote = field => `"${field}"`;
const sqlTable = table => `${quote(table)}`;
const fieldRef = (table, field) => `${sqlTable(table)}.${quote(field)}`;
const has = (row, field) => Object.hasOwn(row, field);
const isAdmin = user => ['admin', 'administrador'].includes(String(user.rol || '').toLowerCase());
const isReviewer = user => isAdmin(user) || ['coadmin', 'coadministrador', 'co-admin'].includes(String(user.rol || '').toLowerCase());

function checkedField(table, field) {
  if (!dataTables[table].includes(field) || secretFields.has(field)) invalid(`Campo inválido: ${field}.`);
  return field;
}

function decoded(row) {
  for (const field of Object.keys(row)) {
    if (row[field] == null) continue;
    if (bools.has(field)) row[field] = row[field] === true || row[field] === 1 || row[field] === '1';
    if (jsonFields.has(field) && typeof row[field] === 'string') {
      try { row[field] = JSON.parse(row[field]); } catch { /* Older imports can retain plain text values. */ }
    }
  }
  return row;
}

function selected(table, select = '*', allowNested = true) {
  const fields = new Set(select.split(','));
  if (fields.has('*')) {
    fields.delete('*');
    for (const field of dataTables[table]) if (!secretFields.has(field)) fields.add(field);
    if (table === 'personas') fields.add('has_pin');
    if (table === 'config') fields.add('groq_api_key_configured');
  }
  return [...fields].map(field => {
    if (field === 'has_pin' && table === 'personas') return `(length(pin_hash) > 0) IS TRUE AS ${quote(field)}`;
    if (field === 'groq_api_key_configured' && table === 'config') return `(length(groq_api_key) > 0) IS TRUE AS ${quote(field)}`;
    if (field === 'profile_photo_url' && table === 'personas') return `CASE WHEN substr(profile_photo_url, 1, 18) = '/api/auth/profile?' THEN profile_photo_url END AS ${quote(field)}`;
    if (secretFields.has(field) && dataTables[table].includes(field)) return `NULL AS ${quote(field)}`;
    if (field === 'presupuesto_partes(*)' && table === 'presupuesto_gastos' && allowNested) {
      return `(SELECT json_group_array(json_object('gasto_id', p.gasto_id, 'codigo_persona', p.codigo_persona,
        'porcentaje', p.porcentaje, 'monto', p.monto)) FROM presupuesto_partes AS p
        WHERE p.gasto_id = presupuesto_gastos.id) AS presupuesto_partes`;
    }
    return allowNested ? fieldRef(table, checkedField(table, field)) : quote(checkedField(table, field));
  }).join(', ');
}

function filterValue(table, field, value) {
  if (bools.has(field)) {
    if (value === 'true') return 1;
    if (value === 'false') return 0;
    invalid('Filtro booleano inválido.');
  }
  const numeric = numericFields.has(field) || (field === 'id' && table === 'config') ||
    (field === 'creado_en' && table !== 'notificaciones') || (field === 'fecha' && ['feedback', 'repeticiones'].includes(table));
  if (!numeric) return value;
  if (!value || !Number.isFinite(Number(value))) invalid('Filtro numérico inválido.');
  return Number(value);
}

function valuesList(list) {
  if (!list.startsWith('(') || !list.endsWith(')')) invalid('Filtro de lista inválido.');
  const content = list.slice(1, -1);
  const tokens = content.match(/"(?:\\.|[^"\\])*"|[^,]+/g) || [];
  if (tokens.join(',') !== content || tokens.length > 2000) invalid('Filtro de lista inválido.');
  return tokens.map(value => {
    if (!value.startsWith('"')) return value;
    try { return JSON.parse(value); } catch { invalid('Filtro de lista inválido.'); }
  });
}

const filterOperators = { eq: '=', neq: '<>', gte: '>=', gt: '>', lte: '<=', lt: '<' };
const controls = new Set(['select', 'order', 'limit', 'offset', 'on_conflict']);

function filter(table, field, expression, bindings) {
  const reference = fieldRef(table, checkedField(table, field));
  if (expression === 'is.null') return `${reference} IS NULL`;
  if (expression === 'not.is.null') return `${reference} IS NOT NULL`;
  const dot = expression.indexOf('.');
  if (dot === -1) invalid('Filtro inválido.');
  const operator = expression.slice(0, dot);
  const value = expression.slice(dot + 1);
  if (operator === 'in') {
    bindings.push(JSON.stringify(valuesList(value).map(item => filterValue(table, field, item))));
    return `${reference} IN (SELECT value FROM json_each(?))`;
  }
  if (!has(filterOperators, operator)) invalid('Operador de filtro inválido.');
  bindings.push(filterValue(table, field, value));
  return `${reference} ${filterOperators[operator]} ?`;
}

function clientFilters(table, params, bindings) {
  const conditions = [];
  for (const [field, value] of params) {
    if (controls.has(field)) continue;
    if (field === 'or') {
      const group = valuesList(value);
      if (!group.length) invalid('Filtro vacío.');
      conditions.push('(' + group.map(item => {
        const dot = item.indexOf('.');
        if (dot === -1) invalid('Filtro inválido.');
        return filter(table, item.slice(0, dot), item.slice(dot + 1), bindings);
      }).join(' OR ') + ')');
    } else {
      conditions.push(filter(table, field, value, bindings));
    }
  }
  if (bindings.length > 60) invalid('Hay demasiados filtros.');
  return conditions;
}

function orderBy(table, order) {
  if (!order) return '';
  const columns = order.split(',').map(part => {
    const [field, direction, ...rest] = part.split('.');
    if (rest.length || (direction !== 'asc' && direction !== 'desc')) invalid('Orden inválido.');
    return `${fieldRef(table, checkedField(table, field))} ${direction.toUpperCase()}`;
  });
  return ' ORDER BY ' + [...columns, `${sqlTable(table)}.rowid ASC`].join(', ');
}

function pagination(request, params) {
  const range = request.headers.get('range');
  const integer = value => {
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) invalid('Paginación inválida.');
    return Number(value);
  };
  if (range) {
    const match = /^(?:items=)?(\d+)-(\d+)$/.exec(range);
    if (!match) invalid('Rango inválido.');
    const offset = integer(match[1]);
    const limit = integer(match[2]) - offset + 1;
    if (limit < 1 || limit > 10000) invalid('Rango inválido.');
    return { offset, limit };
  }
  return { offset: integer(params.get('offset') || '0'), limit: Math.min(integer(params.get('limit') || '10000'), 10000) };
}

function response(body, status = 200, extra = {}) {
  const headers = { 'Cache-Control': 'no-store', ...extra };
  return body == null ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
}

function mustUse(row, columns) {
  if (Object.keys(row).some(column => !columns.includes(column))) deny();
}

function asActor(row, field, user) {
  if (has(row, field) && row[field] !== user.codigo) deny();
  row[field] = user.codigo;
}

function membership(groupRef) {
  return `EXISTS (SELECT 1 FROM presupuesto_miembros AS m WHERE m.grupo_id = ${groupRef} AND m.codigo_persona = ?)`;
}

function expenseMember(expenseRef, adjustShares = false) {
  const partOwner = fieldRef('presupuesto_partes', 'codigo_persona');
  const allowedOwner = adjustShares ? ` AND (? = g.creado_por OR g.pagado_por = ${partOwner} OR ? = ${partOwner})` : '';
  return `EXISTS (SELECT 1 FROM presupuesto_gastos AS g JOIN presupuesto_miembros AS m ON m.grupo_id = g.grupo_id
    WHERE g.id = ${expenseRef} AND m.codigo_persona = ?${allowedOwner})`;
}

function readScope(table, user, add) {
  if (['preferencias_usuario', 'terminos_aceptaciones'].includes(table)) {
    const name = table === 'preferencias_usuario' ? 'codigo' : 'codigo_persona';
    add(`${fieldRef(table, name)} = ?`, user.codigo);
  }
  if (['escaneos', 'feedback'].includes(table) && !isReviewer(user)) add(`${fieldRef(table, 'codigo_persona')} = ?`, user.codigo);
  if (!isReviewer(user) && table.startsWith('presupuesto_')) {
    if (table === 'presupuesto_partes') add(expenseMember(fieldRef(table, 'gasto_id')), user.codigo);
    else add(membership(fieldRef(table, table === 'presupuesto_grupos' ? 'id' : 'grupo_id')), user.codigo);
  }
}

function pendingRepetition(row) {
  mustUse(row, ['codigo_producto', 'nombre_producto', 'categoria', 'fotografo', 'codigo_barras', 'motivo', 'estado', 'archivado', 'fecha']);
  if ((has(row, 'estado') && row.estado !== 'pending') || row.archivado) deny();
}

function repetitionPath(path, actor, id) {
  if (typeof path !== 'string') return false;
  const prefix = `r2:repetitions/${encodeURIComponent(actor)}/${encodeURIComponent(id)}/`;
  return path.startsWith(prefix) && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\.[a-z\d]{2,8}$/i.test(path.slice(prefix.length));
}

function exactId(params, field = 'id') {
  const eq = params.get(field) || '';
  if (!eq.startsWith('eq.') || eq.length <= 3) invalid('Falta el identificador.');
  return eq.slice(3);
}

async function insertPolicy(table, row, env, user) {
  const admin = isAdmin(user);
  const reviewer = isReviewer(user);
  const db = env.DB;
  if (table === 'config' || has(row, 'id')) deny();
  if (['personas', 'supermercados'].includes(table) && !admin) deny();
  if (table === 'personas') mustUse(row, ['codigo', 'nombre']);
  if (['productos', 'carrito_grupos', 'presupuesto_grupos', 'presupuesto_miembros'].includes(table) && !reviewer) deny();
  if (['terminos_aceptaciones', 'nombrados_diarios', 'carrito', 'escaneos', 'feedback'].includes(table)) asActor(row, 'codigo_persona', user);
  if (['carrito_grupos', 'presupuesto_grupos', 'presupuesto_gastos'].includes(table)) asActor(row, 'creado_por', user);
  if (table === 'carrito_tiendas' && !reviewer) asActor(row, 'codigo_persona', user);
  if (table === 'preferencias_usuario') asActor(row, 'codigo', user);
  if (table === 'nombrado_compartido_sesiones') asActor(row, 'host_codigo', user);
  if (['nombrado_compartido_participantes', 'nombrado_compartido_puestos'].includes(table)) {
    asActor(row, 'codigo_persona', user);
    if (table.endsWith('_puestos')) {
      mustUse(row, ['sesion_id', 'posicion', 'codigo_persona', 'nombre_persona', 'estado', 'codigo', 'creado_en', 'actualizado_en']);
      if (row.estado !== 'reservado') deny();
      const session = await db.prepare(`SELECT 1 FROM nombrado_compartido_sesiones AS s WHERE s.id = ? AND s.activa
        AND (s.host_codigo = ? OR EXISTS (SELECT 1 FROM nombrado_compartido_participantes AS p
        WHERE p.sesion_id = s.id AND p.codigo_persona = ?))`).bind(row.sesion_id, user.codigo, user.codigo).first();
      if (!session) deny();
    }
  }
  if (table === 'repeticiones') {
    pendingRepetition(row);
    if (!reviewer) asActor(row, 'fotografo', user);
  }
  if (table === 'repeticion_fotos') {
    asActor(row, 'subido_por', user);
    mustUse(row, ['repeticion_id', 'nombre_archivo', 'ruta_archivo', 'foto_path', 'estado_revision', 'motivo_devolucion', 'subido_por', 'fecha_subida', 'estado', 'subida_en']);
    if (row.estado !== 'pendiente' || row.estado_revision !== 'pendiente' || row.foto_path !== row.ruta_archivo ||
        !repetitionPath(row.foto_path, user.codigo, row.repeticion_id)) deny();
    if (!reviewer) {
      const allowed = await db.prepare(`SELECT 1 FROM repeticiones WHERE id = ? AND NOT archivado
        AND (en_proceso_por = ? OR (en_proceso_por IS NULL AND fotografo = ? AND coalesce(revision_estado, '') <> 'aprobada'))`)
        .bind(row.repeticion_id, user.codigo, user.codigo).first();
      if (!allowed) deny();
    }
  }
  if (table === 'feedback' && has(row, 'estado') && row.estado !== 'pending') deny();
  if (table === 'presupuesto_gastos') {
    mustUse(row, ['grupo_id', 'concepto', 'monto', 'fecha', 'categoria', 'pagado_por', 'modo', 'comprobante_tipo',
      'consecutivo', 'proveedor', 'notas', 'creado_por', 'creado_en', 'anulado', 'medio_pago']);
    if (row.anulado) deny();
  }
  if (table === 'notificaciones') {
    if (!reviewer) deny();
    if (!admin) {
      const config = await db.prepare('SELECT coadmin_can_notify FROM config WHERE id = 1').first();
      if (!config?.coadmin_can_notify) deny();
    }
    asActor(row, 'autor_codigo', user);
    row.autor_rol = admin ? 'admin' : 'coadmin';
    row.autor_nombre = user.nombre || user.codigo;
  }
  if (table === 'presupuesto_solicitudes') {
    mustUse(row, ['gasto_id', 'grupo_id', 'solicitado_por', 'solicitado_nombre', 'motivo', 'estado', 'creado_en']);
    asActor(row, 'solicitado_por', user);
    if (has(row, 'estado') && row.estado !== 'pendiente') deny();
    const expense = await db.prepare('SELECT 1 FROM presupuesto_gastos WHERE id = ? AND grupo_id = ?').bind(row.gasto_id, row.grupo_id).first();
    if (!expense) deny();
  }
  if (!reviewer && ['presupuesto_gastos', 'presupuesto_solicitudes'].includes(table)) {
    if (!await db.prepare('SELECT 1 FROM presupuesto_miembros WHERE grupo_id = ? AND codigo_persona = ?').bind(row.grupo_id, user.codigo).first()) deny();
  }
  if (!reviewer && table === 'presupuesto_partes') {
    const expense = await db.prepare(`SELECT g.creado_por, g.pagado_por FROM presupuesto_gastos AS g
      JOIN presupuesto_miembros AS m ON m.grupo_id = g.grupo_id WHERE g.id = ? AND m.codigo_persona = ?`)
      .bind(row.gasto_id, user.codigo).first();
    if (!expense || (user.codigo !== expense.creado_por && row.codigo_persona !== user.codigo && row.codigo_persona !== expense.pagado_por)) deny();
  }
}

async function updatePolicy(table, payload, params, env, user, request, add) {
  const admin = isAdmin(user);
  const reviewer = isReviewer(user);
  const remove = request.method === 'DELETE';
  const db = env.DB;
  const mine = name => add(`${fieldRef(table, name)} = ?`, user.codigo);
  const anotherAdmin = `EXISTS (SELECT 1 FROM personas AS p WHERE lower(coalesce(p.rol, '')) IN ('admin', 'administrador')
    AND p.codigo <> personas.codigo)`;

  switch (table) {
    case 'personas': {
      if (remove && !admin) deny();
      if (!admin) mine('codigo');
      mustUse(payload, admin ? ['nombre', 'avatar_emoji', 'avatar_config', 'tool_access', 'rol'] : ['nombre', 'avatar_emoji', 'avatar_config']);
      if (has(payload, 'rol') && ![null, '', 'admin', 'coadmin', 'photographer'].includes(payload.rol)) invalid('Rol inválido.');
      if (remove || has(payload, 'rol')) {
        exactId(params, 'codigo');
        if (remove || payload.rol !== 'admin') add(`(lower(coalesce(personas.rol, '')) NOT IN ('admin', 'administrador') OR ${anotherAdmin})`);
      }
      break;
    }
    case 'config':
      if (remove || !reviewer) deny();
      mustUse(payload, admin ? ['base_2025_updated_at', 'base_2026_updated_at', 'groq_api_key', 'tools_visibility', 'terminos_version', 'coadmin_can_notify'] : ['base_2025_updated_at', 'base_2026_updated_at']);
      break;
    case 'productos':
      if (!reviewer || !remove || !params.has('base')) deny();
      break;
    case 'supermercados':
    case 'feedback':
      if (!admin) deny();
      if (table === 'feedback') mustUse(payload, ['estado']);
      break;
    case 'repeticiones': {
      if (reviewer) {
        if (remove && params.get('id') === 'not.is.null' && !admin) deny();
        return;
      }
      if (remove) deny();
      const id = exactId(params);
      mustUse(payload, ['estado', 'en_proceso_por', 'en_proceso_desde', 'archivado', 'foto_path', 'foto_subida_en', 'revision_estado', 'revision_motivo', 'revision_por', 'revision_fecha']);
      if (payload.archivado || (has(payload, 'revision_estado') && payload.revision_estado !== 'pendiente') || payload.revision_motivo || payload.revision_por || payload.revision_fecha) deny();
      if (payload.estado === 'done' && payload.en_proceso_por === user.codigo) {
        mustUse(payload, ['estado', 'en_proceso_por', 'en_proceso_desde']);
        payload.en_proceso_desde = new Date().toISOString();
        add(`NOT archivado AND (estado = 'pending' OR (estado = 'done' AND
          (en_proceso_por IS NULL OR en_proceso_por = ? OR julianday(en_proceso_desde) < julianday('now', '-3 hours'))))`, user.codigo);
      } else if (payload.estado === 'pending' && payload.en_proceso_por === null) {
        mustUse(payload, ['estado', 'en_proceso_por', 'en_proceso_desde']);
        mine('en_proceso_por');
      } else if (payload.estado === 'sent' && repetitionPath(payload.foto_path, user.codigo, id)) {
        if (payload.en_proceso_por) deny();
        add(`NOT archivado AND (en_proceso_por = ? OR (en_proceso_por IS NULL AND fotografo = ? AND coalesce(revision_estado, '') <> 'aprobada'))`, user.codigo, user.codigo);
      } else deny();
      break;
    }
    case 'repeticion_fotos': {
      if (reviewer) {
        if (remove && params.get('id') === 'not.is.null' && !admin) deny();
        return;
      }
      if (remove) deny();
      const id = exactId(params);
      mustUse(payload, ['foto_path', 'ruta_archivo', 'nombre_archivo', 'estado', 'estado_revision', 'subida_en', 'fecha_subida', 'revisada_en', 'fecha_revision', 'revisada_por', 'revisado_por', 'aprobada_en', 'eliminar_despues_de']);
      if (payload.estado !== 'pendiente' || payload.estado_revision !== 'pendiente' || payload.ruta_archivo !== payload.foto_path ||
          payload.revisada_en || payload.fecha_revision || payload.revisada_por || payload.revisado_por || payload.aprobada_en || payload.eliminar_despues_de) deny();
      const existing = await db.prepare('SELECT repeticion_id FROM repeticion_fotos WHERE id = ?').bind(id).first();
      if (!existing || !repetitionPath(payload.foto_path, user.codigo, existing.repeticion_id)) deny();
      payload.subido_por = user.codigo;
      add(`(coalesce(estado, estado_revision) = 'repetir' OR (foto_path = ? AND subido_por = ?)) AND EXISTS
        (SELECT 1 FROM repeticiones AS r WHERE r.id = repeticion_fotos.repeticion_id AND NOT r.archivado
        AND (r.en_proceso_por = ? OR (r.en_proceso_por IS NULL AND r.fotografo = ? AND coalesce(r.revision_estado, '') <> 'aprobada')))`,
      payload.foto_path, user.codigo, user.codigo, user.codigo);
      break;
    }
    case 'nombrados_diarios':
      mine('codigo_persona');
      mustUse(payload, ['fecha', 'codigo', 'nombre', 'duplicado', 'duplicado_codigo', 'duplicado_nombre', 'duplicado_tipo', 'duplicado_sesion', 'duplicado_sesion_con', 'tienda']);
      break;
    case 'nombrado_compartido_sesiones':
      mine('host_codigo');
      mustUse(payload, ['activa', 'heartbeat']);
      break;
    case 'nombrado_compartido_participantes':
      mine('codigo_persona');
      mustUse(payload, ['heartbeat', 'nombre']);
      break;
    case 'nombrado_compartido_puestos':
      if (remove) add(`codigo_persona = ? OR EXISTS (SELECT 1 FROM nombrado_compartido_sesiones AS s
        WHERE s.id = nombrado_compartido_puestos.sesion_id AND s.host_codigo = ?)`, user.codigo, user.codigo);
      else mine('codigo_persona');
      mustUse(payload, ['estado', 'codigo', 'nombre', 'actualizado_en']);
      break;
    case 'carrito':
      if (!remove || (!params.has('id') && !params.has('fecha'))) deny();
      if (!admin && !await verifyCartKey(request, env, user)) {
        if (!params.has('id')) deny();
        mine('codigo_persona');
      }
      break;
    case 'carrito_grupos':
      if (!reviewer) deny();
      mustUse(payload, ['nombre', 'miembros', 'tienda']);
      break;
    case 'carrito_tiendas':
      if (!reviewer) mine('codigo_persona');
      mustUse(payload, ['tienda', 'actualizado_en']);
      break;
    case 'notificaciones':
      if (!remove || !reviewer) deny();
      if (!admin) mine('autor_codigo');
      break;
    case 'presupuesto_grupos':
    case 'presupuesto_miembros':
    case 'presupuesto_solicitudes':
      if (!reviewer) deny();
      if (table === 'presupuesto_grupos') mustUse(payload, ['nombre', 'presupuesto', 'activo']);
      if (table === 'presupuesto_miembros') mustUse(payload, ['asignacion']);
      if (table === 'presupuesto_solicitudes') mustUse(payload, ['estado', 'resuelto_por', 'resuelto_en']);
      break;
    case 'presupuesto_gastos': {
      mustUse(payload, ['concepto', 'monto', 'medio_pago', 'comprobante_path', 'comprobante_tipo', 'anulado']);
      if (!reviewer) {
        if (has(payload, 'anulado')) deny();
        mine('creado_por');
        add(membership(fieldRef(table, 'grupo_id')), user.codigo);
      }
      if (payload.comprobante_path) {
        const id = exactId(params);
        const group = await db.prepare('SELECT grupo_id FROM presupuesto_gastos WHERE id = ?').bind(id).first();
        if (!group || typeof payload.comprobante_path !== 'string' ||
          !payload.comprobante_path.startsWith(`${group.grupo_id}/${id}/`)) deny();
      }
      break;
    }
    case 'presupuesto_partes':
      if (!remove) deny();
      if (!reviewer) add(expenseMember(fieldRef(table, 'gasto_id'), true), user.codigo, user.codigo, user.codigo);
      break;
    default:
      deny();
  }
}

function encoded(field, value) {
  if (value == null) return null;
  if (bools.has(field)) {
    if (value === true || value === 1) return 1;
    if (value === false || value === 0) return 0;
    invalid(`Valor booleano inválido para ${field}.`);
  }
  if (jsonFields.has(field)) return typeof value === 'string' ? value : JSON.stringify(value);
  if (typeof value === 'string' || typeof value === 'number') return value;
  invalid(`Tipo inválido para ${field}.`);
}

function inputRow(table, row, method) {
  if (!row || Array.isArray(row) || typeof row !== 'object' || !Object.keys(row).length) invalid('Registro inválido.');
  for (const field of Object.keys(row)) {
    if (field === 'groq_api_key' && table === 'config' && method === 'PATCH') continue;
    if (field === 'profile_photo_url') deny();
    checkedField(table, field);
  }
  return row;
}

function orderedRows(result, rows) {
  for (const row of result.results || []) rows.push(decoded(row));
}

async function insertMany(table, params, body, env, user, prefer) {
  const data = Array.isArray(body) ? body : [body];
  if (data.length > 500) throw new DataError(413, 'Envía hasta 500 registros por solicitud.');
  const groups = new Map();
  for (const raw of data) {
    const row = inputRow(table, raw, 'POST');
    await insertPolicy(table, row, env, user);
    const sorted = Object.keys(row).sort();
    const key = sorted.join(',');
    if (!groups.has(key)) groups.set(key, { fields: sorted, rows: [] });
    groups.get(key).rows.push(Object.fromEntries(sorted.map(field => [field, encoded(field, row[field])])));
  }
  const represent = prefer.includes('return=representation');
  const merge = prefer.includes('resolution=merge-duplicates');
  const sql = [];
  for (const group of groups.values()) {
    const fields = group.fields;
    const signature = fields.map(quote).join(', ');
    const values = fields.map(field => `json_extract(value, '$.${field}')`).join(', ');
    let conflict = '';
    if (merge) {
      const keys = upsertKeys[table];
      if (!keys || (params.has('on_conflict') && params.get('on_conflict') !== keys.join(','))) invalid('La clave para actualizar duplicados es inválida.');
      const replace = fields.filter(field => !keys.includes(field)).map(field => `${quote(field)} = excluded.${quote(field)}`);
      conflict = ` ON CONFLICT (${keys.map(quote).join(', ')}) DO ${replace.length ? 'UPDATE SET ' + replace.join(', ') : 'NOTHING'}`;
    } else if (table === 'terminos_aceptaciones') conflict = ' ON CONFLICT (codigo_persona, version) DO NOTHING';
    else if (table === 'repeticion_fotos') conflict = " ON CONFLICT (foto_path) WHERE foto_path LIKE 'r2:repetitions/%' DO UPDATE SET foto_path = excluded.foto_path";
    const returning = represent ? ` RETURNING ${selected(table, '*', false)}` : '';
    sql.push(env.DB.prepare(`INSERT INTO ${sqlTable(table)} (${signature}) SELECT ${values} FROM json_each(?) WHERE 1${conflict}${returning}`).bind(JSON.stringify(group.rows)));
  }
  const rows = [];
  if (sql.length) for (const result of await env.DB.batch(sql)) orderedRows(result, rows);
  return response(represent ? rows : null, represent ? 201 : 204);
}

async function runData(request, env, user) {
  if (!user) throw new DataError(401, 'Inicia sesión para continuar.');
  const url = new URL(request.url);
  const table = url.pathname.slice('/api/data/'.length);
  if (!has(dataTables, table)) throw new DataError(404, 'Tabla desconocida.');
  const params = url.searchParams;
  const method = request.method;
  const prefer = request.headers.get('prefer') || '';
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) throw new DataError(405, 'Método no permitido.');

  let body;
  if (method === 'POST' || method === 'PATCH') {
    try { body = await request.json(); } catch { invalid('El cuerpo debe ser JSON.'); }
  }
  if (method === 'POST') return insertMany(table, params, body, env, user, prefer);

  const filters = [];
  const add = (condition, ...bindings) => { conditions.push(`(${condition})`); filters.push(...bindings); };
  const conditions = clientFilters(table, params, filters);
  const where = () => conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  if (method === 'GET') {
    readScope(table, user, add);
    const { offset, limit } = pagination(request, params);
    const columns = selected(table, params.get('select') || '*');
    const order = orderBy(table, params.get('order'));
    const query = env.DB.prepare(`SELECT ${columns} FROM ${sqlTable(table)}${where()}${order} LIMIT ? OFFSET ?`).bind(...filters, limit, offset);
    const count = prefer.includes('count=exact') ? env.DB.prepare(`SELECT count(*) AS total FROM ${sqlTable(table)}${where()}`).bind(...filters) : null;
    const [result, total] = count ? await Promise.all([query.all(), count.first('total')]) : [await query.all(), '*'];
    const rows = (result.results || []).map(decoded);
    const range = rows.length ? `${offset}-${offset + rows.length - 1}/${total}` : `*/${total}`;
    return response(rows, 200, { 'Content-Range': range });
  }

  if (!conditions.length) invalid('Indica cuáles registros quieres modificar.');
  const payload = method === 'PATCH' ? inputRow(table, body, method) : {};
  await updatePolicy(table, payload, params, env, user, request, add);
  const represent = prefer.includes('return=representation');
  const fields = Object.keys(payload);
  const values = fields.map(field => encoded(field, payload[field]));
  const set = fields.map(field => `${quote(field)} = ?`).join(', ');
  const action = method === 'PATCH' ? `UPDATE ${sqlTable(table)} SET ${set}` : `DELETE FROM ${sqlTable(table)}`;
  const returning = represent ? ` RETURNING ${selected(table, '*', false)}` : '';
  const stmt = env.DB.prepare(`${action}${where()}${returning}`).bind(...values, ...filters);
  if (represent) return response((await stmt.all()).results.map(decoded));
  const result = await stmt.run();
  if (!result.meta?.changes && (table === 'carrito' || table === 'personas' || table === 'repeticion_fotos')) deny();
  return response(null, 204);
}

export async function handleData(request, env, user) {
  try {
    return await runData(request, env, user);
  } catch (error) {
    if (error instanceof DataError) return response({ error: error.message }, error.status);
    if (/constraint/i.test(error.message || '')) return response({ error: 'El registro entra en conflicto con los datos guardados.' }, 409);
    console.error('D1:', error.message || error);
    return response({ error: 'No se pudo completar la operación en D1.' }, 500);
  }
}
