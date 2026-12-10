const routes = {
  '/api/ai/chat': { upstream: 'chat/completions', contentType: 'application/json', maxBytes: 1_000_000 },
  '/api/ai/transcribe': { upstream: 'audio/transcriptions', contentType: 'multipart/form-data', maxBytes: 12_000_000 },
};

export async function handleGroq(request, env) {
  const route = routes[new URL(request.url).pathname];
  if (!route || request.method !== 'POST') {
    return Response.json({ error: 'Ruta desconocida.' }, { status: 404 });
  }
  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.startsWith(route.contentType) || !request.body) {
    return Response.json({ error: 'Comprueba el formato de la solicitud.' }, { status: 415 });
  }
  const key = (await env.DB.prepare('SELECT groq_api_key FROM config WHERE id = 1')
    .first('groq_api_key'))?.trim();
  if (!key) return Response.json({ error: 'Falta configurar la clave de Groq.' }, { status: 403 });

  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > route.maxBytes) {
      await reader.cancel();
      return Response.json({ error: 'La solicitud es demasiado grande.' }, { status: 413 });
    }
    chunks.push(value);
  }
  let body = new Blob(chunks, { type: contentType });
  if (route.upstream === 'chat/completions') {
    let payload;
    try { payload = JSON.parse(await body.text()); } catch {
      return Response.json({ error: 'JSON inválido.' }, { status: 400 });
    }
    if (!payload || !Array.isArray(payload.messages) || !payload.messages.length ||
        payload.model !== 'openai/gpt-oss-120b' || !Number.isInteger(payload.max_tokens) ||
        payload.max_tokens < 1 || payload.max_tokens > 8_000) {
      return Response.json({ error: 'Solicitud de chat inválida.' }, { status: 400 });
    }
    const { model, messages, max_tokens, temperature, reasoning_effort } = payload;
    body = JSON.stringify({ model, messages, max_tokens, temperature, reasoning_effort });
  }
  const upstream = await fetch('https://api.groq.com/openai/v1/' + route.upstream, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': contentType, Authorization: 'Bearer ' + key },
    body,
  });
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
