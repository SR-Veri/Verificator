import { getUser, handleAuth, pruneAuth } from './auth.mjs';
import { handleCatalog } from './catalog.mjs';
import { handleData } from './data.mjs';
import { handleGroq } from './groq.mjs';
import { handlePhotos, purgeApprovedPhotos } from './photos.mjs';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.headers.get('Sec-Fetch-Site') === 'cross-site' ||
        (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin)) {
      return Response.json({ error: 'Origen de solicitud no permitido.' }, { status: 403 });
    }

    try {
      const user = await getUser(request, env);
      let response;
      if (url.pathname.startsWith('/api/auth/')) {
        response = await handleAuth(request, env, user);
      } else if (!user) {
        response = Response.json({ error: 'Inicia sesión en Veri.' }, { status: 401 });
      } else if (url.pathname.startsWith('/api/data/')) {
        response = await handleData(request, env, user);
      } else if (url.pathname.startsWith('/api/files/')) {
        response = await handlePhotos(request, env, user);
      } else if (url.pathname === '/api/catalog/import') {
        response = await handleCatalog(request, env, user);
      } else if (url.pathname.startsWith('/api/ai/')) {
        response = await handleGroq(request, env, user);
      } else {
        response = Response.json({ error: 'Ruta desconocida.' }, { status: 404 });
      }
      const headers = new Headers(response.headers);
      if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-store');
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      console.error('Error en el Worker de Veri', error);
      return Response.json({ error: 'Veri no pudo completar la solicitud.' }, {
        status: 500, headers: { 'Cache-Control': 'no-store' }
      });
    }
  },
  scheduled(_event, env, ctx) {
    ctx.waitUntil(pruneAuth(env));
    if (env.PURGE_APPROVED_PHOTOS === 'true') ctx.waitUntil(purgeApprovedPhotos(env));
    ctx.waitUntil(env.DB.prepare('DELETE FROM catalog_import WHERE created_at < ?')
      .bind(Date.now() - 86_400_000).run());
  },
};
