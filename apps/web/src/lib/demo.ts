import { useSyncExternalStore } from 'react';
import type { Market } from './api';

/**
 * The one place the browser talks to the Hedgent API.
 *
 * Live first: GET the API (VITE_API_BASE, default same origin). When it is unreachable, returns a 5xx or
 * answers with something that is not JSON, serve the recorded file from /demo/ and turn on `demoMode`.
 * Only reads are ever served from a snapshot; anything that sends data rejects with code `demo_mode`.
 */
// Read through a cast so the server's typecheck (which imports some web helpers) does not need Vite's types.
export const API_BASE = (((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE) ?? '').replace(/\/$/, '');
export const apiUrl = (path: string): string => `${API_BASE}${path}`;

const LIVE_TIMEOUT_MS = 4000;
const MEMORY_MS = 30_000;

interface DemoState { demo: boolean; snapshotAt: number | null; epoch: number }
let state: DemoState = { demo: false, snapshotAt: null, epoch: 0 };
const listeners = new Set<() => void>();
function set(patch: Partial<DemoState>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => (listeners.add(l), () => { listeners.delete(l); });

/** True while the pages show a recorded snapshot because the live server is unreachable. */
export function useDemoMode(): boolean {
  return useSyncExternalStore(subscribe, () => state.demo);
}
/** Unix seconds of the recorded snapshot (null until it was needed). */
export function useSnapshotAt(): number | null {
  return useSyncExternalStore(subscribe, () => state.snapshotAt);
}
/** Bumps whenever live/snapshot flips or a re-probe finishes, so resources refetch. */
export function useDemoEpoch(): number {
  return useSyncExternalStore(subscribe, () => state.epoch);
}

/** Where a raw evidence document lives: the live API, or the recorded copy in snapshot mode. */
export function evidenceHref(hash: string): string {
  return state.demo ? `/demo/evidence-${hash.toLowerCase()}.json` : apiUrl(`/v1/index/evidence/${encodeURIComponent(hash)}`);
}

export class DemoError extends Error {
  readonly code = 'demo_mode';
  constructor() {
    super('This is a recorded snapshot: the live server is offline, so nothing can be bought here.');
  }
}
export const isDemoError = (err: unknown): err is DemoError => err instanceof DemoError;

let liveVerdict: { ok: boolean; at: number } | null = null;
let inflight: Promise<boolean> | null = null;

function withTimeout(init: RequestInit = {}): { init: RequestInit; done: () => void } {
  const timer = new AbortController();
  const t = setTimeout(() => timer.abort(), LIVE_TIMEOUT_MS);
  const outer = init.signal;
  if (outer) outer.addEventListener('abort', () => timer.abort(), { once: true });
  return { init: { ...init, signal: timer.signal }, done: () => clearTimeout(t) };
}

const isJson = (res: Response) => (res.headers.get('content-type') ?? '').includes('json');

async function probe(): Promise<boolean> {
  const { init, done } = withTimeout();
  try {
    const res = await fetch(apiUrl('/healthz'), init);
    return res.ok && isJson(res);
  } catch {
    return false;
  } finally {
    done();
  }
}

async function liveIsUp(): Promise<boolean> {
  if (liveVerdict && Date.now() - liveVerdict.at < MEMORY_MS) return liveVerdict.ok;
  inflight ??= probe().then((ok) => { markLive(ok); inflight = null; return ok; });
  return inflight;
}

function markLive(ok: boolean): void {
  liveVerdict = { ok, at: Date.now() };
  if (state.demo === ok) set({ demo: !ok, epoch: state.epoch + 1 });
}

/** Forget the verdict, probe the live API again, and refetch everything on the page. */
export async function retryLive(): Promise<boolean> {
  liveVerdict = null;
  inflight = null;
  const ok = await probe();
  markLive(ok);
  set({ epoch: state.epoch + 1 });
  return ok;
}

let manifest: Promise<{ capturedAt: number; files: Record<string, string> } | null> | null = null;
function loadManifest() {
  manifest ??= fetch('/demo/index.json')
    .then(async (r) => (r.ok && isJson(r) ? ((await r.json()) as { capturedAt: number; files: Record<string, string> }) : null))
    .catch(() => null)
    .then((m) => { if (m) set({ snapshotAt: m.capturedAt }); return m; });
  return manifest;
}

/** Markets that were open at capture but whose expiry has passed since read as ended, not open. */
function ageMarkets(path: string, data: unknown): unknown {
  if (path !== '/v1/markets') return data;
  const nowS = Date.now() / 1000;
  const body = data as { markets?: Market[] };
  if (!Array.isArray(body.markets)) return data;
  return { ...body, markets: body.markets.map((m) => (m.status === 'open' && m.expiry <= nowS ? { ...m, status: 'settling' as const } : m)) };
}

export interface ApiResult<T> { status: number; data?: T }

/** GET a JSON path (e.g. `/v1/markets`). Resolves status 404 with no data when there is nothing to show; rejects only on a hard failure. */
export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<ApiResult<T>> {
  if (await liveIsUp()) {
    const { init, done } = withTimeout({ signal });
    try {
      const res = await fetch(apiUrl(path), init);
      if (res.status === 404 && isJson(res)) return { status: 404 };
      if (res.ok && isJson(res)) return { status: 200, data: (await res.json()) as T };
      if (res.status < 500 && !res.ok && isJson(res)) throw new Error(`Request failed (${res.status})`);
    } catch (err) {
      if (signal?.aborted) throw err;
      if (err instanceof Error && err.message.startsWith('Request failed')) throw err;
    } finally {
      done();
    }
    markLive(false);
  }
  return snapshotGet<T>(path, signal);
}

async function snapshotGet<T>(path: string, signal?: AbortSignal): Promise<ApiResult<T>> {
  const m = await loadManifest();
  const file = m?.files[path.split('?')[0].toLowerCase()];
  if (!file) return { status: 404 };
  const res = await fetch(`/demo/${file}`, { signal });
  if (!res.ok || !isJson(res)) return { status: 404 };
  return { status: 200, data: ageMarkets(path, await res.json()) as T };
}

/** Send data to the live API. Never faked: in snapshot mode this rejects with a DemoError (`code === 'demo_mode'`). */
export async function apiSend(path: string, init: RequestInit): Promise<Response> {
  if (!(await liveIsUp())) throw new DemoError();
  const { init: withSignal, done } = withTimeout(init);
  try {
    return await fetch(apiUrl(path), withSignal);
  } catch {
    markLive(false);
    throw new DemoError();
  } finally {
    done();
  }
}
