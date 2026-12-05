import { useEffect, useState } from 'react';

/** Unix seconds, ticking once a second. */
export function useNow(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** A counter that bumps every `ms` (pass it to useResource) plus a manual refetch. */
export function useRevision(ms: number): [number, () => void] {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setRevision((v) => v + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  return [revision, () => setRevision((v) => v + 1)];
}
