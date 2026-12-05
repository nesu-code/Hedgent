import type { ReactNode } from 'react';
import type { ResourceStatus } from '../../hooks/useResource';

const STATE_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'idle'> = {
  FILLED: 'ok',
  CONFIRMED: 'ok',
  SUBMITTED: 'warn',
  RESERVED: 'warn',
  DECIDING: 'warn',
  REVERTED: 'bad',
  REJECTED: 'bad',
  HOLD: 'idle',
};

export function StateChip({ state }: { state: string }) {
  return <span className={`term-chip term-chip--${STATE_TONE[state] ?? 'idle'}`}>{state}</span>;
}

/** External explorer link, or a dash when there is nothing verifiable to link. */
export function ExtLink({ href, children }: { href: string | null; children: ReactNode }) {
  if (!href) return <span className="term-dim">—</span>;
  return (
    <a className="term-link" href={href} target="_blank" rel="noreferrer">
      {children} ↗
    </a>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="term-skeleton" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => <span key={i} />)}
    </div>
  );
}

/** Loading skeleton, retryable error, or the empty-state message. */
export function CardState({ status, empty }: { status: ResourceStatus; empty: string }) {
  if (status === 'loading') return <Skeleton />;
  if (status === 'error') return <p role="status" className="term-note">Could not load data. Press Refresh to retry.</p>;
  return <p className="term-note">{empty}</p>;
}

export function Card({ id, title, aside, className = '', children }: {
  id: string;
  title: ReactNode;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`term-card ${className}`.trim()} aria-labelledby={id}>
      <div className="term-card-head">
        <h2 id={id}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function sideClass(side: string | undefined | null): string {
  return side === 'LONG' ? 'term-long' : side === 'SHORT' ? 'term-short' : 'term-dim';
}
