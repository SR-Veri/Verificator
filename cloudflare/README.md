# Veri en Cloudflare

La app se sirve desde un Cloudflare Worker. D1 guarda las bases 2025 y 2026, personas y roles, repeticiones, estados de revisión y los demás registros de la app. R2 guarda las fotos de repetición, los perfiles y los comprobantes. Las rutas de archivos reciben la sesión de Veri y comprueban el acceso. Puedes usar el bucket privado existente `veri-repetition-photos`.

## Preparar Cloudflare

Abre PowerShell en la carpeta extraída. Usa Node.js 22.13 o posterior.

Si trabajas desde el repositorio de Veri, abre PowerShell en su carpeta `cloudflare`. Si conectas el repositorio a Cloudflare desde **Workers & Pages**, usa `cloudflare` como **Root directory** y `npx wrangler deploy` como **Deploy command**. Configura D1 y R2 antes del primer despliegue.

```powershell
npm.cmd install
npx.cmd wrangler login
npx.cmd wrangler d1 create veri-cloudflare
```

Si ya creaste una base con ese nombre, usa el identificador que muestra Cloudflare. Ponlo en `wrangler.jsonc` en `d1_databases[0].database_id`. Confirma `name`, `database_name` y el nombre del bucket R2 antes de continuar. Si el bucket todavía no existe, créalo desde Cloudflare o con `npx.cmd wrangler r2 bucket create veri-repetition-photos`. Para conservar las fotos que ya se subieron a R2, vincula su bucket actual.

Para instalar con el archivo de versiones incluido, puedes usar `npx.cmd pnpm@11.25.0 install --frozen-lockfile` en lugar de `npm.cmd install`.

En `vars.INITIAL_ADMIN_CODE`, escribe el código de tu cuenta administradora (el mismo de Veri si vas a copiar las personas). Aplica las migraciones.

```powershell
npm.cmd run db:remote
```

## Pasar el historial

Por primera vez y antes de publicar, haz una copia completa del origen. Si puedes, pausa los cambios en la app anterior mientras copias. El respaldo de prueba `Veri_core_D1.sql` tiene un esquema distinto y no incluye todas las tablas de esta app.

En PowerShell define `SUPABASE_EXPORT_URL` con la URL original del proyecto y `SUPABASE_EXPORT_SERVICE_ROLE` con su clave privada `service_role`. Puedes pasar la clave sin mostrarla ni escribirla en el historial:

```powershell
$env:SUPABASE_EXPORT_URL = 'https://TU-PROYECTO.supabase.co'
$env:SUPABASE_EXPORT_SERVICE_ROLE = Read-Host 'Clave service_role' -MaskInput
node scripts/export-data.mjs backup-veri
Remove-Item Env:SUPABASE_EXPORT_SERVICE_ROLE
```

`backup-veri` debe ser una carpeta nueva. No subas la carpeta al repositorio ni a `public`. Contiene registros internos. Revisa `informe.json` para ver los recuentos, fotos huérfanas y rutas que necesitan revisión. El respaldo omite PIN anteriores, passkeys, sesiones y la clave de Groq. Las personas conservan sus códigos y roles.

Configura dos remotos de [rclone](https://developers.cloudflare.com/r2/examples/rclone/) con acceso S3. Usa el remoto `origen-veri` de [Supabase Storage](https://supabase.com/docs/guides/storage/s3/authentication), con el endpoint y la región de su panel y estilo de ruta, y el remoto `r2-veri` del [bucket privado de R2](https://developers.cloudflare.com/r2/get-started/s3/). Luego ejecuta:

```powershell
node scripts/copy-files.mjs backup-veri/archivos-r2.json origen-veri r2-veri veri-repetition-photos
npx.cmd wrangler d1 execute DB --remote --file=backup-veri/datos-d1.sql
```

La primera instrucción copia los objetos del origen y comprueba que las referencias que ya eran de R2 existan en el bucket indicado. Las fotos históricas de Supabase usan el prefijo `legacy/repetitions/`. Si quedan archivos pendientes, revisa `backup-veri/archivos-pendientes.json` y repite la copia. El SQL del respaldo se aplica una vez, sobre la D1 nueva.

## Publicar y activar las cuentas

Genera dos valores independientes, de al menos 32 caracteres, con un gestor de contraseñas. Guarda el token inicial para activar tu cuenta. Wrangler pedirá los valores de forma interactiva.

```powershell
npm.cmd run deploy
npx.cmd wrangler secret put APP_SESSION_SECRET
npx.cmd wrangler secret put INITIAL_ADMIN_TOKEN
```

Abre la URL del Worker. Ingresa con el código de la cuenta administradora, el token inicial y un PIN nuevo. Desde el panel de Administrador activa cada cuenta por invitación y envía el enlace a su titular. Una vez activada la cuenta, puede registrar una passkey desde su dispositivo en el dominio donde vaya a usar Veri. Configura de nuevo la clave de Groq desde el panel si usas Veri IA.

Antes de cambiar el enlace que usa el equipo, abre Repeticiones → Revisión con una cuenta administradora o coadministradora. Comprueba una foto histórica y otra tomada con la nueva app, revisa los recuentos del historial y prueba el acceso de una cuenta de fotografía. Conserva el respaldo original hasta completar estas comprobaciones.

`PURGE_APPROVED_PHOTOS` viene desactivado para proteger el bucket durante las pruebas. Una vez que solo se use la nueva app y se haya verificado el respaldo, puedes activarlo con el valor `"true"` para eliminar de R2 las fotos aprobadas al cabo de 24 horas y los archivos descartados o reemplazados que ya no tengan referencias. Los registros de revisión siguen en D1.

## Pruebas locales

Para arrancar con un D1 y un R2 locales, copia `.dev.vars.example` a `.dev.vars`, configura valores de prueba e introduce un código en `INITIAL_ADMIN_CODE`. Después ejecuta `npm.cmd run db:local` y `npm.cmd run dev`. Una base local nueva arranca vacía.
