import type { ReactNode } from 'react';

export type StepState = 'active' | 'done' | 'locked';

/** One numbered step: expanded when active, a one-line summary with Edit when done, greyed when locked. */
export default function Step({ n, title, state, summary, onEdit, children }: {
  n: number;
  title: string;
  state: StepState;
  summary?: ReactNode;
  onEdit?: () => void;
  children?: ReactNode;
}) {
  const id = `ty-step-${n}`;
  return (
    <section id={id} className={`ty-step is-${state}`} aria-labelledby={`${id}-h`} aria-current={state === 'active' ? 'step' : undefined}>
      <div className="ty-step-head">
        <span className="ty-n" aria-hidden="true">{state === 'done' ? '✓' : n}</span>
        <h2 id={`${id}-h`}>{title}</h2>
        {state === 'done' && (
          <>
            <span className="ty-sum">{summary}</span>
            <button type="button" className="t-btn sm" onClick={onEdit} aria-label={`Edit step ${n}: ${title}`}>Edit</button>
          </>
        )}
        {state === 'locked' && <span className="ty-lock">Locked</span>}
      </div>
      {state === 'active' && <div className="ty-body">{children}</div>}
    </section>
  );
}
