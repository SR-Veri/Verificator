const MAX_BYTES = 30 * 1024 * 1024;
const HOURS_24 = 24 * 60 * 60 * 1000;
const NORMAL_ID = /^[a-z\d_-]{1,100}$/i;
const UPLOAD_ID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const LEGACY_REPETITIONS = 'legacy/repetitions/';
const RECEIPTS = 'receipts/';
const TYPES_BY_EXTENSION = {
  jpeg: 'image/jpeg', jpg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', tiff: 'image/tiff',
  tif: 'image/tiff', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
  dng: 'image/x-adobe-dng', pdf: 'application/pdf',
};
const SAFE_IMAGE_TYPE = /^image\/(?:jpeg|pjpeg|png|x-png|webp|gif|bmp|x-ms-bmp|tiff|heic(?:-sequence)?|heif(?:-sequence)?|avif|x-adobe-dng)$/i;
const CANONICAL_TYPES = {
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
  'image/x-ms-bmp': 'image/bmp',
  'image/heic-sequence': 'image/heic',
  'image/heif-sequence': 'image/heif',
};

function json(data, status = 200, extraHeaders = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...extraHeaders } });
}

function code(value) {
  return String(value || '').trim().toUpperCase();
}

function reviewer(user) {
  return ['admin', 'administrador', 'coadmin', 'coadministrador', 'co-admin'].includes(String(user.rol || '').toLowerCase());
}

function contentTypeOf(request) {
  return (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
}

function validKey(key) {
  return typeof key === 'string' && new TextEncoder().encode(key).length <= 960 &&
    !/[\\\u0000-\u001f\u007f]/.test(key) &&
    key.split('/').every(part => part && part !== '.' && part !== '..');
}

function keysForRepetition(path) {
  const r2 = typeof path === 'string' && path.startsWith('r2:');
  const key = r2 ? path.slice(3) : path;
  if (!validKey(key) || /^(profiles?|receipts|legacy|__veri_r2_preflight__)\//.test(key)) {
    return [];
  }
  if (r2) return [key];
  if (/^(repetitions|forward-v3)\//.test(key)) return [];
  return [LEGACY_REPETITIONS + key, key];
}

function receiptLocation(path) {
  if (!validKey(path)) return null;
  const [group, expense, name, extra] = path.split('/');
  return NORMAL_ID.test(group) && NORMAL_ID.test(expense) && name && extra === undefined
    ? { group, expense, key: RECEIPTS + path } : null;
}

async function canReadRepetition(db, path, user) {
  const record = await db.prepare(`
    SELECT 1 FROM repeticion_fotos AS f
    JOIN repeticiones AS r ON r.id = f.repeticion_id
    WHERE (f.foto_path = ? OR f.ruta_archivo = ?)
      AND (? OR UPPER(f.subido_por) = ?)
    UNION ALL
    SELECT 1 FROM repeticiones AS r
    WHERE r.foto_path = ?
      AND (? OR (UPPER(r.fotografo) = ? AND NOT EXISTS (
        SELECT 1 FROM repeticion_fotos AS f
        WHERE f.repeticion_id = r.id AND (f.foto_path = r.foto_path OR f.ruta_archivo = r.foto_path)
      )))
    LIMIT 1
  `).bind(path, path, Number(reviewer(user)), code(user.codigo), path, Number(reviewer(user)), code(user.codigo)).first();
  return Boolean(record);
}

async function getPhoto(request, bucket, keys, receipt) {
  for (const key of keys) {
    const object = await (request.method === 'HEAD' ? bucket.head(key) : bucket.get(key));
    if (!object) continue;
    const extension = key.split('.').pop().toLowerCase();
    const storedType = (object.httpMetadata?.contentType || '').split(';')[0].toLowerCase();
    const contentType = storedType && storedType !== 'application/octet-stream'
      ? storedType : TYPES_BY_EXTENSION[extension] || '';
    const headers = new Headers({
      'Content-Type': contentType,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    if (!SAFE_IMAGE_TYPE.test(contentType) && !(receipt && contentType === 'application/pdf')) {
      if (object.body) await object.body.cancel();
      return json({ error: 'El formato del archivo no es compatible.' }, 415);
    }
    headers.set('Content-Length', String(object.size));
    return new Response(object.body || null, { headers });
  }
  return json({ error: 'Archivo no encontrado en R2.' }, 404);
}

async function uploadBody(request) {
  const length = request.headers.get('Content-Length');
  if (!request.body) return null;
  if (length !== null) {
    const number = Number(length);
    return Number.isInteger(number) && number > 0 && number <= MAX_BYTES ? request.body : null;
  }
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  if (!size) return null;
  return new Blob(chunks);
}

async function putPhoto(request, bucket, key, receipt) {
  const contentType = contentTypeOf(request);
  if (!SAFE_IMAGE_TYPE.test(contentType) && !(receipt && contentType === 'application/pdf')) {
    return json({ error: 'Selecciona un archivo de imagen compatible.' }, 415);
  }
  // La clave se mantiene estable cuando el navegador vuelve a enviar la misma foto.
  const path = receipt ? key.slice(RECEIPTS.length) : 'r2:' + key;
  if (await bucket.head(key)) return json({ path });
  const body = await uploadBody(request);
  if (!body) return json({ error: 'El archivo debe pesar entre 1 byte y 30 MB.' }, 413);
  await bucket.put(key, body, {
    onlyIf: new Headers({ 'If-None-Match': '*' }),
    httpMetadata: { contentType },
  });
  return json({ path }, 201);
}

async function handleRepetition(request, env, user, params) {
  if (request.method === 'PUT') {
    const repId = params.get('rep') || '';
    const op = params.get('op') || '';
    if (!NORMAL_ID.test(repId) || !UPLOAD_ID.test(op) || !code(user.codigo)) {
      return json({ error: 'Identificador de foto inválido.' }, 400);
    }
    const rep = await env.DB.prepare(`
      SELECT fotografo, en_proceso_por, archivado, revision_estado FROM repeticiones WHERE id = ?
    `).bind(repId).first();
    if (!rep) return json({ error: 'No se encontró la repetición.' }, 404);
    const holder = code(rep.en_proceso_por);
    const actor = code(user.codigo);
    const assigned = holder ? holder === actor : code(rep.fotografo) === actor && rep.revision_estado !== 'aprobada';
    if (!reviewer(user) && (rep.archivado || !assigned)) {
      return json({ error: 'Esta repetición no está asignada a tu cuenta.' }, 403);
    }
    const mime = contentTypeOf(request);
    const canonicalType = CANONICAL_TYPES[mime] || mime;
    const extension = Object.entries(TYPES_BY_EXTENSION).find(([, type]) => type === canonicalType)?.[0] || 'jpg';
    const key = 'repetitions/' + encodeURIComponent(actor) + '/' + repId + '/' + op + '.' + extension;
    return putPhoto(request, env.PHOTOS, key, false);
  }

  const path = params.get('path');
  const keys = keysForRepetition(path);
  if (!keys.length) return json({ error: 'Ruta de foto inválida.' }, 400);
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (!await canReadRepetition(env.DB, path, user)) return json({ error: 'Foto no encontrada.' }, 404);
    return getPhoto(request, env.PHOTOS, keys, false);
  }
  return json({ error: 'Método no permitido.' }, 405, { Allow: 'GET, HEAD, PUT' });
}

async function handleReceipt(request, env, user, params) {
  const path = params.get('path');
  const location = receiptLocation(path);
  if (!location) return json({ error: 'Ruta de comprobante inválida.' }, 400);
  const { group, expense, key } = location;
  const actor = code(user.codigo);
  const row = await env.DB.prepare(`
    SELECT g.creado_por, g.comprobante_path, EXISTS (
      SELECT 1 FROM presupuesto_miembros AS m
      WHERE m.grupo_id = g.grupo_id AND UPPER(m.codigo_persona) = ?
    ) AS miembro
    FROM presupuesto_gastos AS g
    WHERE g.grupo_id = ? AND g.id = ?
  `).bind(actor, group, expense).first();
  if (!row || (!reviewer(user) && !row.miembro)) return json({ error: 'Comprobante no encontrado.' }, 404);
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (row.comprobante_path !== path) return json({ error: 'Comprobante no encontrado.' }, 404);
    return getPhoto(request, env.PHOTOS, [key], true);
  }
  if (!reviewer(user) && code(row.creado_por) !== actor) {
    return json({ error: 'No puedes cambiar este comprobante.' }, 403);
  }
  if (request.method === 'PUT') return putPhoto(request, env.PHOTOS, key, true);
  return json({ error: 'Método no permitido.' }, 405, { Allow: 'GET, HEAD, PUT' });
}

export async function handlePhotos(request, env, user) {
  const { pathname, searchParams } = new URL(request.url);
  if (!user) return json({ error: 'Inicia sesión en Veri.' }, 401);
  if (pathname === '/api/files/repetition') return handleRepetition(request, env, user, searchParams);
  if (pathname === '/api/files/receipt') return handleReceipt(request, env, user, searchParams);
  return json({ error: 'Ruta no disponible.' }, 404);
}

// Los triggers encolan las claves al limpiar sus referencias en D1.
// El borrado en R2 se puede reintentar aunque el Worker se interrumpa.
export async function purgeApprovedPhotos(env) {
  const db = env.DB;
  const now = Date.now();
  const expiry = `COALESCE(
    (julianday(aprobada_en) - 2440587.5) * 86400000 + ${HOURS_24},
    (julianday(eliminar_despues_de) - 2440587.5) * 86400000
  )`;
  const eligible = `COALESCE(NULLIF(estado, ''), estado_revision) = 'aprobada' AND ${expiry} <= ?`;
  const { results: due } = await db.prepare(`
    SELECT id, repeticion_id, foto_path, ruta_archivo FROM repeticion_fotos
    WHERE (foto_path IS NOT NULL OR ruta_archivo IS NOT NULL) AND ${eligible} LIMIT 20
  `).bind(now).all();
  const updates = [];
  for (const row of due) {
    const current = `id = ? AND foto_path IS ? AND ruta_archivo IS ? AND ${eligible}`;
    const args = [row.id, row.foto_path, row.ruta_archivo, now];
    updates.push(
      db.prepare('UPDATE repeticion_fotos SET foto_path = NULL, ruta_archivo = NULL WHERE ' + current).bind(...args),
      db.prepare(`
        UPDATE repeticiones SET foto_path = NULL
        WHERE id = ? AND foto_path IN (?, ?)
          AND EXISTS (SELECT 1 FROM repeticion_fotos WHERE id = ? AND foto_path IS NULL AND ruta_archivo IS NULL)
          AND NOT EXISTS (
            SELECT 1 FROM repeticion_fotos WHERE repeticion_id = repeticiones.id
              AND (foto_path = repeticiones.foto_path OR ruta_archivo = repeticiones.foto_path)
          )
      `).bind(row.repeticion_id, row.foto_path, row.ruta_archivo, row.id),
    );
  }
  if (updates.length) await db.batch(updates);
  const { results: pending } = await db.prepare(`
    SELECT q.path FROM photo_deletions AS q
    WHERE (substr(q.path, 1, 8) = 'receipt:' AND NOT EXISTS (
      SELECT 1 FROM presupuesto_gastos AS g WHERE g.comprobante_path = substr(q.path, 9)
    )) OR (substr(q.path, 1, 8) != 'receipt:'
      AND NOT EXISTS (SELECT 1 FROM repeticion_fotos AS f WHERE f.foto_path = q.path OR f.ruta_archivo = q.path)
      AND NOT EXISTS (SELECT 1 FROM repeticiones AS r WHERE r.foto_path = q.path))
    ORDER BY q.queued_at LIMIT 100
  `).all();
  if (!pending.length) return;
  const keys = [...new Set(pending.flatMap(({ path }) => {
    if (!path.startsWith('receipt:')) return keysForRepetition(path);
    const receipt = receiptLocation(path.slice(8));
    return receipt ? [receipt.key] : [];
  }))];
  if (keys.length) {
    try {
      await env.PHOTOS.delete(keys);
    } catch (error) {
      console.warn('Quedó pendiente el borrado en R2:', error.message);
      return;
    }
  }
  await db.batch(pending.map(({ path }) => db.prepare('DELETE FROM photo_deletions WHERE path = ?').bind(path)));
}
