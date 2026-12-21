// Workers AI 배치 분석용 로컬 프록시 — wrangler dev 전용, 배포하지 않음
// POST / { "model": "@cf/...", "payload": {...} } → env.AI.run 그대로 중계
export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return new Response('POST only', { status: 405 });
    const { model, payload } = await request.json();
    try {
      const result = await env.AI.run(model, payload);
      if (result instanceof ReadableStream) {
        const text = await new Response(result).text();
        return Response.json({ ok: true, streamed: true, text: text.slice(0, 4000) });
      }
      return Response.json({ ok: true, result });
    } catch (error) {
      return Response.json({ ok: false, error: String(error?.message ?? error) }, { status: 500 });
    }
  },
};
