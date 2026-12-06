/**
 * Cloudflare Pages Function: the API gateway for the hosted site (same origin, so no CORS).
 *
 * The real Hedgent server (keys, SQLite, keeper, agent) cannot run on Workers, so this only forwards to it when a
 * public address is configured (`LIVE_API`, for example a Cloudflare Tunnel to the machine that runs it). Without
 * that, or when the server is unreachable, it answers 503 and the web app falls back to its recorded snapshot.
 *
 * Only reads, the quote request and the /try agent calls are forwarded; everything else is refused.
 *
 * The /try agent POSTs (start a run, approve, deny) are allowed because the demo's whole point is that a visitor
 * runs the real agent. They carry no secrets and the server enforces its own limits, so the visitor's IP is passed
 * on as `x-forwarded-for` and the server can rate-limit each visitor instead of seeing only this gateway.
 */
interface Env {
  LIVE_API?: string;
}

const TRY_AGENT_POST = /^\/v1\/try\/agent(\/[0-9a-f-]{36}\/(approve|deny))?$/;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export const onRequest = async ({ request, env }: { request: Request; env: Env }): Promise<Response> => {
  const url = new URL(request.url);
  const allowed = request.method === 'GET' || (request.method === 'POST' && (url.pathname === '/v1/quotes' || TRY_AGENT_POST.test(url.pathname)));
  if (!allowed) return json(405, { error: 'method_not_allowed' });
  if (!env.LIVE_API) return json(503, { error: 'live_unavailable' });

  const visitor = request.headers.get('cf-connecting-ip');
  try {
    const upstream = await fetch(`${env.LIVE_API.replace(/\/$/, '')}${url.pathname}${url.search}`, {
      method: request.method,
      headers: { 'content-type': request.headers.get('content-type') ?? 'application/json', accept: 'application/json', ...(visitor ? { 'x-forwarded-for': visitor } : {}) },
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
