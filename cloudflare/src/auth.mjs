import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

const COOKIE = '__Host-veri_session';
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const INVITE_MS = 30 * 60_000;
const CHALLENGE_MS = 5 * 60_000;
const CART_WINDOW_MS = 5 * 60_000;
const MAX_BODY = 512 * 1024;
const ADMIN_ROLES = ['admin', 'administrador'];
const encoder = new TextEncoder();

class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(value, status = 200, headers = {}) {
  return Response.json(value, {status, headers: {'Cache-Control': 'no-store', ...headers}});
}

function normalize(value) {
  const code = String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  return code.length && code.length <= 64 && !/[\x00-\x1f\x7f]/.test(code) ? code : '';
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function opaqueToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

async function sha256(value) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

async function mac(env, value) {
  if (!env.APP_SESSION_SECRET || env.APP_SESSION_SECRET.length < 32) {
    throw new AuthError(503, 'Falta configurar el secreto de la aplicación.');
  }
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.APP_SESSION_SECRET), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

function equal(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

async function tokenHash(request) {
  const cookie = request.headers.get('Cookie')?.split(/;\s*/).find(value => value.startsWith(`${COOKIE}=`));
  const token = cookie?.slice(COOKIE.length + 1);
  return /^[a-f0-9]{64}$/.test(token || '') ? sha256(token) : null;
}

function cookie(value, seconds) {
  return `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;
}

function publicPerson(person) {
  if (!person) return null;
  const photoUrl = profileVersion(person.profile_photo_url, person.codigo) ? person.profile_photo_url : null;
  return {codigo: person.codigo, nombre: person.nombre, rol: person.rol, hasPin: !!person.has_pin, photoUrl};
}

export async function getUser(request, env) {
  const hash = await tokenHash(request);
  if (!hash) return null;
  const person = await env.DB.prepare(`
    SELECT p.codigo, p.nombre, p.rol, p.profile_photo_url, (length(p.pin_hash) > 0) IS TRUE AS has_pin
    FROM auth_sessions s JOIN personas p ON p.codigo = s.codigo
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).bind(hash, Date.now()).first();
  return publicPerson(person);
}

function personByCode(env, code) {
  return env.DB.prepare(`
    SELECT codigo, nombre, rol, profile_photo_url, pin_hash, (length(pin_hash) > 0) IS TRUE AS has_pin
    FROM personas WHERE codigo = ?
  `).bind(code).first();
}

function requireAccount(user, code) {
  if (!user) throw new AuthError(401, 'Inicia sesión para continuar.');
  if (user.codigo !== code) throw new AuthError(403, 'Esta acción solo está disponible para tu cuenta.');
}

function requireAdmin(user) {
  if (!user) throw new AuthError(401, 'Inicia sesión para continuar.');
  if (!ADMIN_ROLES.includes(String(user.rol || '').toLowerCase())) throw new AuthError(403, 'Esta acción requiere un administrador.');
}

async function readBody(request) {
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new AuthError(415, 'Se esperaba una solicitud JSON.');
  }
  if (Number(request.headers.get('Content-Length')) > MAX_BODY) throw new AuthError(413, 'El archivo de perfil es demasiado grande.');
  if (!request.body) throw new AuthError(400, 'Solicitud vacía.');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let body = '';
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_BODY) {
      await reader.cancel();
      throw new AuthError(413, 'El archivo de perfil es demasiado grande.');
    }
    body += decoder.decode(value, {stream: true});
  }
  try {
    const value = JSON.parse(body + decoder.decode());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new AuthError(400, 'Solicitud inválida.');
  }
}

function validateOrigin(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  if ((env.APP_ORIGIN && env.APP_ORIGIN !== url.origin) || (origin && origin !== url.origin) || site === 'cross-site' || site === 'same-site') {
    throw new AuthError(403, 'Origen de la solicitud no permitido.');
  }
  return url;
}

async function limit(request, env, group, code = '') {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const expires = Date.now() + 15 * 60_000;
  const now = Date.now();
  const scopes = [[`${group}:ip:${ip}`, group === 'pin' ? 300 : 90]];
  if (group === 'pin' || group === 'cart') scopes.push([`${group}:account:${code}`, 12]);
  const keys = await Promise.all(scopes.map(([key]) => mac(env, `limit:${key}`)));
  const queries = keys.map(key => env.DB.prepare(`
    INSERT INTO auth_rate_limits (key, count, expires_at) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN expires_at <= ? THEN 1 ELSE count + 1 END,
      expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
    RETURNING count
  `).bind(key, expires, now, now));
  const results = await env.DB.batch(queries);
  if (results.some((result, index) => result.results?.[0]?.count > scopes[index][1])) {
    throw new AuthError(429, 'Demasiados intentos. Espera 15 minutos y vuelve a probar.');
  }
  return keys.length === 2 ? keys[1] : null;
}

function pinValue(input) {
  if (typeof input !== 'string' || !/^\d{6}$/.test(input)) throw new AuthError(400, 'Escribe un PIN de 6 dígitos.');
  return input;
}

async function newPinHash(env, code, pin) {
  const salt = opaqueToken();
  return `v1:${salt}:${await mac(env, `pin:${code}:${salt}:${pin}`)}`;
}

async function validPin(env, code, pin, hash) {
  if (!hash) return false;
  if (/^[a-fA-F0-9]{64}$/.test(hash)) return equal(hash.toLowerCase(), await sha256(pin));
  const [, salt, digest] = hash.split(':');
  return /^v1:[a-f0-9]{64}:[a-f0-9]{64}$/.test(hash) && equal(digest, await mac(env, `pin:${code}:${salt}:${pin}`));
}

async function checkPin(request, env, code, input) {
  const pin = pinValue(input);
  const limitKey = await limit(request, env, 'pin', code);
  const person = await personByCode(env, code);
  if (!await validPin(env, code, pin, person?.pin_hash)) throw new AuthError(401, 'Código o PIN incorrecto.');
  await env.DB.prepare('DELETE FROM auth_rate_limits WHERE key = ?').bind(limitKey).run();
  return person;
}

async function session(env, person, priorHash, guard) {
  const token = opaqueToken();
  const hash = await sha256(token);
  const expiry = Date.now() + SESSION_SECONDS * 1_000;
  const statement = env.DB.prepare(`
    INSERT INTO auth_sessions (token_hash, codigo, expires_at)
    SELECT ?, codigo, ? FROM personas WHERE codigo = ? AND ${guard.sql}
  `).bind(hash, expiry, person.codigo, ...guard.values);
  const statements = [statement];
  if (priorHash) statements.push(env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(priorHash));
  const [result] = await env.DB.batch(statements);
  if (!result.meta.changes) throw new AuthError(401, 'La cuenta cambió. Vuelve a iniciar sesión.');
  return json(publicPerson(person), 200, {'Set-Cookie': cookie(token, SESSION_SECONDS)});
}

function bootstrapConfigured(env, code) {
  return normalize(env.INITIAL_ADMIN_CODE) === code && (env.INITIAL_ADMIN_TOKEN?.length || 0) >= 32;
}

async function createPin(request, env, code, body) {
  const pin = pinValue(body.pin);
  const token = typeof body.invite === 'string' ? body.invite.trim() : '';
  if (token.length < 32 || token.length > 256) throw new AuthError(400, 'Escribe el código de activación que recibiste.');
  const limitKey = await limit(request, env, 'pin', code);
  const hash = await newPinHash(env, code, pin);
  let result;
  if (bootstrapConfigured(env, code) && equal(token, env.INITIAL_ADMIN_TOKEN)) {
    [result] = await env.DB.batch([
      env.DB.prepare(`
        INSERT INTO personas (codigo, nombre, rol, pin_hash)
        SELECT ?, ?, 'admin', ? WHERE NOT EXISTS (SELECT 1 FROM auth_bootstrap)
        AND NOT EXISTS (
          SELECT 1 FROM personas WHERE lower(rol) IN ('admin', 'administrador') AND codigo <> ?
            AND NOT EXISTS (SELECT 1 FROM personas WHERE codigo = ? AND lower(rol) IN ('admin', 'administrador'))
        )
        ON CONFLICT(codigo) DO UPDATE SET rol = 'admin', pin_hash = excluded.pin_hash
        WHERE COALESCE(length(personas.pin_hash), 0) = 0
      `).bind(code, code, hash, code, code),
      env.DB.prepare('INSERT INTO auth_bootstrap (id, activated_at) SELECT 1, ? WHERE changes() > 0').bind(Date.now()),
    ]);
  } else {
    const digest = await sha256(token);
    [result] = await env.DB.batch([
      env.DB.prepare(`
        UPDATE personas SET pin_hash = ? WHERE codigo = ? AND COALESCE(length(pin_hash), 0) = 0 AND EXISTS (
          SELECT 1 FROM auth_invitations WHERE codigo = ? AND token_hash = ? AND expires_at > ?
        )
      `).bind(hash, code, code, digest, Date.now()),
      env.DB.prepare('DELETE FROM auth_invitations WHERE codigo = ? AND token_hash = ? AND changes() > 0').bind(code, digest),
    ]);
  }
  if (!result.meta.changes) throw new AuthError(401, 'La activación no es válida, venció o la cuenta ya tiene un PIN.');
  await env.DB.prepare('DELETE FROM auth_rate_limits WHERE key = ?').bind(limitKey).run();
  return session(env, await personByCode(env, code), await tokenHash(request), {sql: 'pin_hash = ?', values: [hash]});
}

function toBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), character => character.charCodeAt(0));
}

async function passkeyOptions(request, env, user, url, code, body) {
  const isRegistration = body.action === 'register-options';
  if (isRegistration) {
    requireAccount(user, code);
    await checkPin(request, env, code, body.pin);
  } else {
    await limit(request, env, 'passkey');
  }
  const person = await personByCode(env, code);
  if (!person) throw new AuthError(400, 'No se puede usar una Passkey para ese código.');
  const {results} = await env.DB.prepare(`
    SELECT credential_id, transports FROM auth_passkeys WHERE codigo = ? AND rp_id = ?
  `).bind(code, url.hostname).all();
  const credentials = results.map(row => ({id: row.credential_id, transports: JSON.parse(row.transports)}));
  if (!isRegistration && credentials.length === 0) throw new AuthError(400, 'Ingresa con PIN para registrar tu Passkey en esta dirección.');
  if (isRegistration && credentials.length >= 15) throw new AuthError(409, 'Esta cuenta alcanzó su límite de Passkeys.');
  const options = isRegistration
    ? await generateRegistrationOptions({
      rpName: 'Veri', rpID: url.hostname, userID: encoder.encode(code), userName: code,
      userDisplayName: person.nombre || code, attestationType: 'none', excludeCredentials: credentials,
      authenticatorSelection: {residentKey: 'preferred', userVerification: 'required'},
    })
    : await generateAuthenticationOptions({rpID: url.hostname, allowCredentials: credentials, userVerification: 'required'});
  const challengeId = opaqueToken();
  const binding = isRegistration ? await tokenHash(request) : null;
  await env.DB.prepare(`
    INSERT INTO auth_challenges (id, codigo, origin, action, session_hash, challenge, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(challengeId, code, url.origin, isRegistration ? 'register' : 'login', binding, options.challenge, Date.now() + CHALLENGE_MS).run();
  return json({options, challengeId});
}

async function verifyPasskey(request, env, user, url, code, body) {
  const isRegistration = body.action === 'register-verify';
  if (isRegistration) requireAccount(user, code);
  const binding = isRegistration ? await tokenHash(request) : null;
  const challenge = await env.DB.prepare(`
    DELETE FROM auth_challenges
    WHERE id = ? AND codigo = ? AND origin = ? AND action = ? AND session_hash IS ? AND expires_at > ?
    RETURNING challenge
  `).bind(String(body.challengeId || ''), code, url.origin, isRegistration ? 'register' : 'login', binding, Date.now()).first();
  if (!challenge || typeof body.credential?.id !== 'string') throw new AuthError(400, 'La verificación venció. Vuelve a intentarlo.');
  const expectations = {
    response: body.credential, expectedChallenge: challenge.challenge,
    expectedOrigin: url.origin, expectedRPID: url.hostname, requireUserVerification: true,
  };
  if (isRegistration) {
    const result = await verifyRegistrationResponse(expectations).catch(() => null);
    if (!result?.verified) throw new AuthError(401, 'No se pudo verificar la Passkey.');
    const {credential} = result.registrationInfo;
    const saved = await env.DB.prepare(`
      INSERT INTO auth_passkeys (credential_id, codigo, rp_id, public_key, counter, transports)
      SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM auth_sessions WHERE token_hash = ? AND expires_at > ?)
      ON CONFLICT(credential_id) DO NOTHING
    `).bind(credential.id, code, url.hostname, toBase64Url(credential.publicKey), credential.counter,
      JSON.stringify(credential.transports || []), binding, Date.now()).run();
    if (!saved.meta.changes) throw new AuthError(409, 'La Passkey no se pudo registrar para esta sesión.');
    return json({codigo: code});
  }

  const saved = await env.DB.prepare(`
    SELECT credential_id, public_key, counter, transports FROM auth_passkeys
    WHERE credential_id = ? AND codigo = ? AND rp_id = ?
  `).bind(body.credential.id, code, url.hostname).first();
  if (!saved) throw new AuthError(401, 'La Passkey no corresponde a esta cuenta.');
  const result = await verifyAuthenticationResponse({...expectations, credential: {
    id: saved.credential_id, publicKey: fromBase64Url(saved.public_key), counter: saved.counter,
    transports: JSON.parse(saved.transports),
  }}).catch(() => null);
  if (!result?.verified) throw new AuthError(401, 'No se pudo verificar la Passkey.');
  const update = await env.DB.prepare(`
    UPDATE auth_passkeys SET counter = ? WHERE credential_id = ? AND counter = ?
  `).bind(result.authenticationInfo.newCounter, saved.credential_id, saved.counter).run();
  if (!update.meta.changes) throw new AuthError(401, 'La Passkey cambió. Vuelve a intentarlo.');
  return session(env, await personByCode(env, code), await tokenHash(request), {
    sql: 'EXISTS (SELECT 1 FROM auth_passkeys WHERE credential_id = ? AND codigo = ?)',
    values: [saved.credential_id, code],
  });
}

function profileUrl(code, version) {
  return `/api/auth/profile?${new URLSearchParams({codigo: code, v: version})}`;
}

function profileVersion(path, code) {
  if (!path || !path.startsWith('/api/auth/profile?')) return null;
  const params = new URLSearchParams(path.split('?')[1]);
  const version = params.get('v');
  return params.get('codigo') === code && /^[a-zA-Z0-9_-]{1,64}$/.test(version || '') ? version : null;
}

function profileKey(code, version) {
  return `profile/${encodeURIComponent(code)}/${version}`;
}

async function uploadProfile(request, env, user, code, body) {
  requireAccount(user, code);
  const person = await checkPin(request, env, code, body.pin);
  const text = body.photoBase64;
  if (body.mimeType !== 'image/jpeg' || typeof text !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
    throw new AuthError(400, 'La foto de perfil debe ser JPEG.');
  }
  let bytes;
  try { bytes = Uint8Array.from(atob(text), character => character.charCodeAt(0)); } catch { throw new AuthError(400, 'La foto no se pudo leer.'); }
  if (bytes.length < 5 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) throw new AuthError(400, 'La foto no se pudo leer.');
  const version = crypto.randomUUID();
  const path = profileUrl(code, version);
  const key = profileKey(code, version);
  await env.PHOTOS.put(key, bytes, {httpMetadata: {contentType: 'image/jpeg'}});
  try {
    const result = await env.DB.prepare(`
      UPDATE personas SET profile_photo_url = ? WHERE codigo = ? AND pin_hash = ? AND profile_photo_url IS ?
    `).bind(path, code, person.pin_hash, person.profile_photo_url).run();
    if (!result.meta.changes) throw new AuthError(409, 'El perfil cambió durante la carga. Intenta de nuevo.');
  } catch (error) {
    await env.PHOTOS.delete(key).catch(() => {});
    throw error;
  }
  const previousVersion = profileVersion(person.profile_photo_url, code);
  if (previousVersion) await env.PHOTOS.delete(profileKey(code, previousVersion)).catch(() => {});
  return json({photoUrl: path});
}

async function readProfile(env, user, url) {
  if (!user) return json({error: 'Inicia sesión para continuar.'}, 401);
  const code = normalize(url.searchParams.get('codigo'));
  const version = profileVersion(url.pathname + url.search, code);
  if (!code || !version) return json({error: 'Foto no encontrada.'}, 404);
  const object = await env.PHOTOS.get(profileKey(code, version));
  if (!object) return json({error: 'Foto no encontrada.'}, 404);
  const contentType = object.httpMetadata?.contentType || 'image/jpeg';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) return json({error: 'Foto no encontrada.'}, 404);
  return new Response(object.body, {headers: {
    'Content-Type': contentType, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff',
  }});
}

async function cartKey(env, window) {
  const digest = await mac(env, `cart:${window}`);
  return String(parseInt(digest.slice(0, 12), 16) % 1_000_000).padStart(6, '0');
}

export async function verifyCartKey(request, env, user) {
  const code = request.headers.get('X-Veri-Cart-Key');
  if (!user || !/^\d{6}$/.test(code || '')) return false;
  let limitKey;
  try { limitKey = await limit(request, env, 'cart', user.codigo); }
  catch (error) { if (error instanceof AuthError && error.status === 429) return false; throw error; }
  const window = Math.floor(Date.now() / CART_WINDOW_MS);
  const valid = equal(code, await cartKey(env, window)) || equal(code, await cartKey(env, window - 1));
  if (valid) await env.DB.prepare('DELETE FROM auth_rate_limits WHERE key = ?').bind(limitKey).run();
  return valid;
}

export async function pruneAuth(env) {
  const now = Date.now();
  await env.DB.batch(['auth_sessions', 'auth_challenges', 'auth_invitations', 'auth_rate_limits'].map(table =>
    env.DB.prepare(`DELETE FROM ${table} WHERE expires_at <= ?`).bind(now)));
}

export async function handleAuth(request, env, user) {
  try {
    const url = validateOrigin(request, env);
    if (request.method === 'GET' && url.pathname === '/api/auth/me') return json(user);
    if (request.method === 'GET' && url.pathname === '/api/auth/profile') return readProfile(env, user, url);
    if (request.method !== 'POST' || url.pathname !== '/api/auth/actions') return json({error: 'Acción no encontrada.'}, 404);
    const body = await readBody(request);
    const code = normalize(body.codigo);
    if (body.action === 'logout') {
      const hash = await tokenHash(request);
      if (hash) await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(hash).run();
      return json({ok: true}, 200, {'Set-Cookie': cookie('', 0)});
    }
    if (body.action === 'cart-key') {
      requireAdmin(user);
      const window = Math.floor(Date.now() / CART_WINDOW_MS);
      return json({key: await cartKey(env, window), expiresAt: (window + 1) * CART_WINDOW_MS});
    }
    if (!code) throw new AuthError(400, 'Escribe un código de persona válido.');

    switch (body.action) {
      case 'account': {
        await limit(request, env, 'account');
        const person = await personByCode(env, code);
        return json({exists: !!person || bootstrapConfigured(env, code), hasPin: !!person?.has_pin});
      }
      case 'create-pin':
        return await createPin(request, env, code, body);
      case 'login-pin': {
        const person = await checkPin(request, env, code, body.pin);
        let hash = person.pin_hash;
        if (/^[a-fA-F0-9]{64}$/.test(hash)) {
          const replacement = await newPinHash(env, code, body.pin);
          const result = await env.DB.prepare('UPDATE personas SET pin_hash = ? WHERE codigo = ? AND pin_hash = ?')
            .bind(replacement, code, hash).run();
          if (!result.meta.changes) throw new AuthError(409, 'La cuenta cambió. Vuelve a iniciar sesión.');
          hash = replacement;
        }
        return await session(env, person, await tokenHash(request), {sql: 'pin_hash = ?', values: [hash]});
      }
      case 'verify-pin':
        requireAccount(user, code);
        await checkPin(request, env, code, body.pin);
        return json({ok: true});
      case 'register-options':
      case 'login-options':
        return await passkeyOptions(request, env, user, url, code, body);
      case 'register-verify':
      case 'login-verify':
        return await verifyPasskey(request, env, user, url, code, body);
      case 'upload-profile-photo':
        return await uploadProfile(request, env, user, code, body);
      case 'get-profile-photo':
        requireAccount(user, code);
        return json({photoUrl: user.photoUrl});
      case 'invite': {
        requireAdmin(user);
        const invite = opaqueToken();
        const result = await env.DB.prepare(`
          INSERT INTO auth_invitations (codigo, token_hash, expires_at)
          SELECT codigo, ?, ? FROM personas WHERE codigo = ? AND COALESCE(length(pin_hash), 0) = 0
          ON CONFLICT(codigo) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at
        `).bind(await sha256(invite), Date.now() + INVITE_MS, code).run();
        if (!result.meta.changes) throw new AuthError(409, 'La cuenta no existe o ya tiene un PIN.');
        return json({link: `${url.origin}/#${new URLSearchParams({code, invite})}`});
      }
      case 'reset-pin': {
        requireAdmin(user);
        if (user.codigo === code) throw new AuthError(409, 'Pide a otro administrador que restablezca tu PIN.');
        await env.DB.batch([
          env.DB.prepare('UPDATE personas SET pin_hash = NULL WHERE codigo = ?').bind(code),
          ...['auth_sessions', 'auth_passkeys', 'auth_challenges', 'auth_invitations'].map(table =>
            env.DB.prepare(`DELETE FROM ${table} WHERE codigo = ?`).bind(code)),
        ]);
        return json({ok: true});
      }
      default:
        return json({error: 'Acción no encontrada.'}, 404);
    }
  } catch (error) {
    if (error instanceof AuthError) return json({error: error.message}, error.status);
    throw error;
  }
}
