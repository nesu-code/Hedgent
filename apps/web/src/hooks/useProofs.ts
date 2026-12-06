import { useEffect, useState } from 'react';
import type { Proof } from '../lib/api';
import type { ResourceStatus } from './useResource';

/**
 * GET /v1/proof/:seriesId for several series at once (the agent can hedge a different
 * series than the headline index). Keeps the previous result while a refetch runs.
 * A null list waits; a 404 is an empty result.
 */
export function useProofs(seriesIds: string[] | null, revision: number): { proofs: Proof[]; status: ResourceStatus } {
  const key = seriesIds ? seriesIds.join('|') : null;
  const [state, setState] = useState<{ key: string; proofs: Proof[]; error: boolean }>();

  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const ids = key ? key.split('|') : [];
    void Promise.all(ids.map(async (id) => {
      const res = await fetch(`/v1/proof/${encodeURIComponent(id)}`, { signal: controller.signal });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('Request failed');
      return (await res.json()) as Proof;
    }))
      .then((all) => { if (!controller.signal.aborted) setState({ key, proofs: all.filter((p): p is Proof => p !== null), error: false }); })
      .catch(() => { if (!controller.signal.aborted) setState({ key, proofs: [], error: true }); });
    return () => controller.abort();
  }, [key, revision]);

  const current = state?.key === key ? state : undefined;
  const status: ResourceStatus = current?.error ? 'error' : key !== null && !current ? 'loading' : 'ready';
  return { proofs: current?.proofs ?? [], status };
}
