/**
 * Cloudflare Pages Function: the API gateway for the hosted site (same origin, so no CORS).
 *
 * The real Hedgent server (keys, SQLite, keeper, agent) cannot run on Workers, so this only forwards to it when a
 * public address is configured (`LIVE_API`, for example a Cloudflare Tunnel to the machine that runs it). Without
 * that, or when the server is unreachable, it answers 503 and the web app falls back to its recorded snapshot.
 *
 * Only reads and the quote request are forwarded; everything else is refused.
 */
interface Env {
  LIVE_API?: string;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export const onRequest = async ({ request, env }: { request: Request; env: Env }): Promise<Response> => {
  const url = new URL(request.url);
  const allowed = request.method === 'GET' || (request.method === 'POST' && url.pathname === '/v1/quotes');
  if (!allowed) return json(405, { error: 'method_not_allowed' });
  if (!env.LIVE_API) return json(503, { error: 'live_unavailable' });

  try {
    const upstream = await fetch(`${env.LIVE_API.replace(/\/$/, '')}${url.pathname}${url.search}`, {
      method: request.method,
      headers: { 'content-type': request.headers.get('content-type') ?? 'application/json', accept: 'application/json' },
      body: request.method === 'POST' ? await request.text() : undefined,
      signal: AbortSignal.timeout(5000),
    });
    const type = upstream.headers.get('content-type') ?? '';
    // A tunnel that is down answers with an HTML error page: treat that as unavailable, not as data.
    if (!type.includes('application/json')) return json(503, { error: 'live_unavailable' });
    return new Response(upstream.body, { status: upstream.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  } catch {
    return json(503, { error: 'live_unavailable' });
  }
};
