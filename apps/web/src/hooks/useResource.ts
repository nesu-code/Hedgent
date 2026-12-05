import { useEffect, useState } from 'react';

export type ResourceStatus = 'loading' | 'ready' | 'error';

/**
 * GET a JSON resource. A 404 is a valid empty result (`data` undefined,
 * status `ready`); other failures are `error`. Bump `revision` to refetch:
 * the previous data stays visible while the refetch is in flight, so
 * components never unmount on a background refresh. A `null` url skips the request.
 */
export function useResource<T>(url: string | null, revision: number): { data: T | undefined; status: ResourceStatus } {
  const [response, setResponse] = useState<{ url: string; revision: number; data?: T; error?: boolean }>();

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok && res.status !== 404) throw new Error('Request failed');
        const data = res.ok ? ((await res.json()) as T) : undefined;
        if (!controller.signal.aborted) setResponse({ url, revision, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResponse({ url, revision, error: true });
      });
    return () => controller.abort();
  }, [url, revision]);

  const current = response?.url === url ? response : undefined;
  const status: ResourceStatus = current?.error ? 'error' : url && !current ? 'loading' : 'ready';
  return { data: current?.data, status };
}
