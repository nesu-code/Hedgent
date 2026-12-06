/** Health probe for the hosted site: 200 only when the configured live server answers JSON, else 503 (snapshot mode). */
interface Env {
  LIVE_API?: string;
}

export const onRequestGet = async ({ env }: { env: Env }): Promise<Response> => {
  const down = () => new Response(JSON.stringify({ ok: false }), { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  if (!env.LIVE_API) return down();
  try {
    const res = await fetch(`${env.LIVE_API.replace(/\/$/, '')}/healthz`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return down();
    return new Response(res.body, { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  } catch {
    return down();
  }
};
