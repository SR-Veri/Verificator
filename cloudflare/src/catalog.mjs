function error(message, status = 400) {
  return Response.json({ error: message }, { status });
}

export async function handleCatalog(request, env, user) {
  if (request.method !== 'POST') return error('Método no permitido.', 405);
  if (!['admin', 'administrador', 'coadmin', 'coadministrador', 'co-admin'].includes(String(user.rol).toLowerCase())) {
    return error('Acción no autorizada.', 403);
  }

  let input;
  try { input = await request.json(); } catch { return error('JSON inválido.'); }
  if (!input || !/^[0-9a-f-]{36}$/.test(input.id || '')) return error('Importación inválida.');
  const { id, action } = input;
  const db = env.DB;
  if (action === 'start') {
    if (!['2025', '2026'].includes(input.base) || !Number.isInteger(input.parts) ||
        input.parts < 1 || input.parts > 400) return error('Base o tamaño inválido.');
    await db.prepare(`INSERT INTO catalog_import (id, base, owner, expected_chunks, created_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
      .bind(id, input.base, user.codigo, input.parts, Date.now()).run();
  }
  const job = await db.prepare('SELECT * FROM catalog_import WHERE id = ? AND owner = ?')
    .bind(id, user.codigo).first();
  if (!job) return error('La importación no existe o ha vencido.', 404);
  if (action === 'start') {
    if (job.base !== input.base || job.expected_chunks !== input.parts) return error('La importación cambió.', 409);
    return Response.json({ id });
  }
  if (job.finished_at) return Response.json({ updatedAt: job.finished_at });
  if (action === 'part') {
    if (!Number.isInteger(input.part) || input.part < 0 || input.part >= job.expected_chunks ||
        !Array.isArray(input.rows) || input.rows.length > 500 || !input.rows.length) {
      return error('Bloque de productos inválido.');
    }
    if (input.rows.some(row => !row || typeof row.codigo !== 'string' || !row.codigo ||
        [row.codigo, row.nombre, row.categoria, row.id_producto].some(value =>
          value != null && (typeof value !== 'string' || value.length > 2000)))) {
      return error('Un producto tiene campos inválidos.');
    }
    const payload = JSON.stringify(input.rows);
    if (new TextEncoder().encode(payload).length > 1_950_000) return error('Bloque demasiado grande.', 413);
    await db.prepare(`INSERT INTO catalog_import_part (import_id, part, payload)
      SELECT id, ?, ? FROM catalog_import WHERE id = ? AND finished_at IS NULL
      ON CONFLICT (import_id, part) DO NOTHING`)
      .bind(input.part, payload, id).run();
    return Response.json({ id, part: input.part });
  }
  if (action !== 'finish') return error('Acción inválida.');

  const stamp = new Date().toISOString();
  const configColumn = job.base === '2025' ? 'base_2025_updated_at' : 'base_2026_updated_at';
  const complete = `EXISTS (SELECT 1 FROM catalog_import AS ci WHERE ci.id = ?
    AND ci.finished_at IS NULL AND ci.expected_chunks =
    (SELECT COUNT(*) FROM catalog_import_part WHERE import_id = ci.id))`;
  await db.batch([
    db.prepare(`DELETE FROM productos WHERE base = ? AND ${complete}`).bind(job.base, id),
    db.prepare(`INSERT INTO productos (base, codigo, nombre, categoria, id_producto)
      SELECT ?, json_extract(item.value, '$.codigo'), COALESCE(json_extract(item.value, '$.nombre'), ''),
        json_extract(item.value, '$.categoria'), json_extract(item.value, '$.id_producto')
      FROM catalog_import_part AS p, json_each(p.payload) AS item
      WHERE p.import_id = ? AND ${complete} ORDER BY p.part, item.key`).bind(job.base, id, id),
    db.prepare(`UPDATE config SET ${configColumn} = ? WHERE id = 1 AND ${complete}`).bind(stamp, id),
    db.prepare(`UPDATE catalog_import SET finished_at = ? WHERE id = ? AND ${complete}`).bind(stamp, id, id),
    db.prepare(`DELETE FROM catalog_import_part WHERE import_id = ?
      AND EXISTS (SELECT 1 FROM catalog_import WHERE id = ? AND finished_at IS NOT NULL)`).bind(id, id),
  ]);
  const updatedAt = await db.prepare('SELECT finished_at FROM catalog_import WHERE id = ?').bind(id).first('finished_at');
  return updatedAt ? Response.json({ updatedAt }) : error('La carga está incompleta. Vuelve a importar el archivo.', 409);
}
