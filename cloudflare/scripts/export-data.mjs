import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const optional = new Set([
  'supermercados', 'preferencias_usuario', 'terminos_aceptaciones', 'nombrados_diarios',
  'nombrado_compartido_sesiones', 'nombrado_compartido_participantes', 'nombrado_compartido_puestos',
  'carrito', 'carrito_grupos', 'carrito_tiendas', 'escaneos', 'feedback', 'notificaciones',
  'presupuesto_grupos', 'presupuesto_miembros', 'presupuesto_gastos', 'presupuesto_partes',
  'presupuesto_solicitudes',
]);
const sqlString = value => "'" + value.replaceAll("'", "''") + "'";
const identifier = name => '"' + name.replaceAll('"', '""') + '"';

function sqlValue(value) {
  if (value === null) return 'NULL';
  if (typeof value === 'number') return String(value);
  if (value.includes('\0')) return "CAST(X'" + Buffer.from(value, 'utf8').toString('hex') + "' AS TEXT)";
  return sqlString(value);
}

function numberValue(value, column) {
  if (typeof value === 'boolean') return Number(value);
  if (typeof value === 'string' && /^(true|false)$/i.test(value)) return Number(value.toLowerCase() === 'true');
  if (typeof value === 'string' && /_en$|_at$|^fecha$/.test(column) && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  const result = Number(value);
  if (!Number.isFinite(result)) throw new Error('Número o fecha no reconocidos en la columna ' + column);
  return result;
}

function normalizeValue(value, column) {
  if (value == null) return null;
  if (['INTEGER', 'REAL'].includes(column.type)) return numberValue(value, column.name);
  if (typeof value === 'object') return JSON.stringify(value);
  if (/(?:_en|_fecha)$/.test(column.name) || column.name === 'fecha') {
    if (typeof value === 'number') return new Date(value).toISOString();
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[T ]/.test(value)) {
      const ms = Date.parse(value);
      if (Number.isFinite(ms)) return new Date(ms).toISOString();
    }
  }
  return String(value);
}

function filePath(value) {
  if (typeof value !== 'string' || /[\\\u0000-\u001f\u007f]/.test(value) ||
      value.split('/').some(part => !part || part === '.' || part === '..')) return null;
  return value;
}

export async function exportData({ origin, key, target, fetchPage = globalThis.fetch }) {
  const schema = await readFile(new URL('../migrations/0001_app.sql', import.meta.url), 'utf8');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  const tables = sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY rowid").all();
  const statements = ['-- Importación de Veri para una D1 nueva con las migraciones aplicadas.'];
  const objects = new Map();
  const ids = new Set();
  const report = { tablas: {}, tablasOpcionalesAusentes: [], fotosHuerfanas: [], rutasSinMigrar: [] };
  const headers = { apikey: key, authorization: 'Bearer ' + key, accept: 'application/json', prefer: 'count=exact' };

  function remember(sourceBucket, sourceKey, targetKey, referencedBy) {
    if (!filePath(sourceKey) || !filePath(targetKey)) {
      report.rutasSinMigrar.push({ referencedBy, path: sourceKey });
      return;
    }
    objects.set(targetKey, { sourceBucket, sourceKey, targetKey });
  }

  function repetitionPhoto(path, reference) {
    if (!path) return;
    if (path.startsWith('r2:')) {
      remember(null, path.slice(3), path.slice(3), reference);
    } else {
      remember('veri-repetition-photos', path, 'legacy/repetitions/' + path, reference);
    }
  }

  for (const { name } of tables) {
    if (name === 'photo_deletions') continue;
    const meta = sqlite.prepare(`PRAGMA table_info(${identifier(name)})`).all();
    const columns = meta.filter(column => !['pin_hash', 'admin_password', 'groq_api_key'].includes(column.name));
    const sorter = meta.filter(c => c.pk).sort((a, b) => a.pk - b.pk).map(c => c.name);
    if (name === 'productos') sorter.push('base', 'codigo', 'nombre');
    let offset = 0;
    let count = 0;
    let missing = false;
    let total;
    while (total === undefined || offset < total) {
      const url = new URL('/rest/v1/' + name, origin);
      url.search = new URLSearchParams({ select: '*', order: sorter.map(col => col + '.asc').join(','), limit: '500', offset });
      const res = await fetchPage(url, { headers, redirect: 'error' });
      if (!res.ok) {
        const reason = (await res.json().catch(() => null))?.code;
        if (!offset && optional.has(name) && (reason === 'PGRST205' || reason === '42P01')) {
          report.tablasOpcionalesAusentes.push(name);
          missing = true;
          break;
        }
        throw new Error(`No se pudo leer ${name} (HTTP ${res.status}${reason ? ', ' + reason : ''}).`);
      }
      const rows = await res.json();
      const match = /\/(\d+)$/.exec(res.headers.get('content-range') || '');
      const reportedSize = match ? Number(match[1]) : undefined;
      if (total !== undefined && reportedSize !== undefined && reportedSize !== total) {
        throw new Error('La tabla cambió durante la copia: ' + name + '. Pausa las escrituras y vuelve a exportar.');
      }
      total = reportedSize ?? total;
      if (!Array.isArray(rows)) throw new Error('Respuesta inválida para ' + name);
      if (!rows.length) {
        if (offset < total) throw new Error('Copia incompleta para ' + name);
        break;
      }
      offset += rows.length;
      for (const source of rows) {
        const row = Object.fromEntries(columns.filter(c => Object.hasOwn(source, c.name) &&
          (source[c.name] !== null || !c.notnull)).map(c => [c.name, normalizeValue(source[c.name], c)]));
        if (name === 'config' && row.id !== 1) continue;
        if (name === 'personas' && row.profile_photo_url) {
          let parsed;
          try { parsed = new URL(row.profile_photo_url); } catch {}
          const profile = parsed?.origin === origin && /^\/storage\/v1\/(?:object|render\/image)\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/.exec(parsed.pathname);
          if (profile) {
            const sourceBucket = decodeURIComponent(profile[1]);
            const sourceKey = profile[2].split('/').map(segment => decodeURIComponent(segment)).join('/');
            const version = createHash('sha256').update(sourceBucket + '/' + sourceKey).digest('hex').slice(0, 24);
            const code = row.codigo.trim().toUpperCase();
            const targetKey = 'profile/' + encodeURIComponent(code) + '/' + version;
            remember(sourceBucket, sourceKey, targetKey, code);
            row.profile_photo_url = '/api/auth/profile?' + new URLSearchParams({ codigo: code, v: version });
          } else {
            report.rutasSinMigrar.push({ referencedBy: row.codigo, tipo: 'perfil', dominio: parsed?.hostname || null });
            row.profile_photo_url = null;
          }
        }
        if (name === 'repeticiones') {
          ids.add(row.id);
          repetitionPhoto(row.foto_path, row.id);
        }
        if (name === 'repeticion_fotos') {
          repetitionPhoto(row.foto_path, row.id);
          repetitionPhoto(row.ruta_archivo, row.id);
          if (!ids.has(row.repeticion_id)) {
            report.fotosHuerfanas.push(source);
            continue;
          }
        }
        if (name === 'presupuesto_gastos' && row.comprobante_path) {
          remember('veri-budget-receipts', row.comprobante_path, 'receipts/' + row.comprobante_path, row.id);
        }
        const keys = Object.keys(row);
        if (!keys.length) throw new Error('No se reconocieron los campos de ' + name);
        let statement = `INSERT INTO ${identifier(name)} (${keys.map(identifier).join(', ')}) ` +
          `VALUES (${keys.map(col => sqlValue(row[col])).join(', ')})`;
        if (name === 'config') {
          const updates = keys.filter(k => k !== 'id').map(k => `${identifier(k)}=excluded.${identifier(k)}`);
          statement += ' ON CONFLICT (id) ' + (updates.length ? 'DO UPDATE SET ' + updates.join(', ') : 'DO NOTHING');
        }
        sqlite.exec(statement);
        statements.push(statement + ';');
        count++;
      }
    }
    if (!missing) report.tablas[name] = count;
  }
  sqlite.close();
  report.archivos = objects.size;
  await mkdir(target, { recursive: false, mode: 0o700 });
  const priv = { mode: 0o600 };
  await writeFile(join(target, 'datos-d1.sql'), statements.join('\n') + '\n', priv);
  await writeFile(join(target, 'archivos-r2.json'), JSON.stringify([...objects.values()], null, 2) + '\n', priv);
  await writeFile(join(target, 'informe.json'), JSON.stringify(report, null, 2) + '\n', priv);
  return { tables: Object.keys(report.tablas).length, files: objects.size };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const origin = new URL(process.env.SUPABASE_EXPORT_URL || '').origin;
    const key = process.env.SUPABASE_EXPORT_SERVICE_ROLE;
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) || !key) throw new Error('Configura SUPABASE_EXPORT_URL y SUPABASE_EXPORT_SERVICE_ROLE.');
    const target = resolve(process.argv[2] || 'backup-veri-' + new Date().toISOString().replace(/[:.]/g, '-'));
    const result = await exportData({ origin, key, target });
    console.log('Copia preparada en ' + target + ' (' + result.tables + ' tablas, ' + result.files + ' archivos en el manifiesto).');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
