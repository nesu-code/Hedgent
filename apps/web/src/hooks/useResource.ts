import { useEffect, useState } from 'react';
import { apiGet, useDemoEpoch } from '../lib/demo';

export type ResourceStatus = 'loading' | 'ready' | 'error';

/**
 * GET a JSON resource through the hybrid client (live API, else the recorded snapshot). A 404 is a
 * valid empty result (`data` undefined, status `ready`); other failures are `error`. Bump `revision`
 * to refetch: the previous data stays visible while the refetch is in flight, so components never
 * unmount on a background refresh. A `null` url skips the request.
 */
export function useResource<T>(url: string | null, revision: number): { data: T | undefined; status: ResourceStatus } {
  const [response, setResponse] = useState<{ url: string; revision: number; data?: T; error?: boolean }>();
  const epoch = useDemoEpoch();

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void apiGet<T>(url, controller.signal)
      .then((res) => { if (!controller.signal.aborted) setResponse({ url, revision, data: res.data }); })
      .catch(() => { if (!controller.signal.aborted) setResponse({ url, revision, error: true }); });
    return () => controller.abort();
  }, [url, revision, epoch]);

  const current = response?.url === url ? response : undefined;
  const status: ResourceStatus = current?.error ? 'error' : url && !current ? 'loading' : 'ready';
  return { data: current?.data, status };
}
