import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const [manifest, sourceRemote, targetRemote, bucket] = process.argv.slice(2);
if (!manifest || !/^[\w-]+$/.test(sourceRemote || '') || !/^[\w-]+$/.test(targetRemote || '') ||
    !/^[a-z0-9-]+$/.test(bucket || '') || sourceRemote === targetRemote) {
  console.error('Uso: node scripts/copy-files.mjs <archivos-r2.json> <remote-supabase> <remote-r2> <bucket-r2>');
  process.exitCode = 1;
} else {
  try {
    const files = JSON.parse(await readFile(manifest, 'utf8'));
    const target = targetRemote + ':' + bucket;
    const alreadyPresent = (await run('rclone', ['lsf', target, '--recursive', '--files-only'], {
      maxBuffer: 32 * 1024 * 1024, windowsHide: true,
    })).stdout;
    const present = new Set(alreadyPresent.split(/\r?\n/));
    const missing = [];
    let done = 0;
    let cursor = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (cursor < files.length) {
        const entry = files[cursor++];
        if (entry.sourceBucket) {
          try {
            await run('rclone', ['copyto', sourceRemote + ':' + entry.sourceBucket + '/' + entry.sourceKey,
              target + '/' + entry.targetKey, '--retries', '2'], { windowsHide: true });
          } catch {
            missing.push(entry);
          }
        } else if (!present.has(entry.targetKey)) {
          missing.push(entry);
        }
        done++;
        if (done % 25 === 0 || done === files.length) console.log('Archivos comprobados: ' + done + '/' + files.length);
      }
    }));
    if (missing.length) {
      const report = join(dirname(manifest), 'archivos-pendientes.json');
      await writeFile(report, JSON.stringify(missing, null, 2) + '\n', { mode: 0o600 });
      console.error(missing.length + ' archivos pendientes. Revisa ' + report + '.');
      process.exitCode = 1;
    }
  } catch {
    console.error('No se pudo comprobar el manifiesto o conectar a R2. Verifica rclone, los remotos y el bucket.');
    process.exitCode = 1;
  }
}
