import { useState } from 'react';
import type { Check, TimelineEvent } from '../../lib/timeline';
import { whenText } from '../../lib/timeline';

const PAGE = 6;
const MARK: Record<Check['tone'], string> = { ok: '✓', warn: '…', bad: '✕', idle: '–' };
const MARK_WORD: Record<Check['tone'], string> = { ok: 'Done', warn: 'Pending', bad: 'Problem', idle: 'Not applicable' };

function CheckRow({ check }: { check: Check }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={`cs-check cs-check--${check.tone}`}>
      <span className="cs-mark" role="img" aria-label={MARK_WORD[check.tone]}>{MARK[check.tone]}</span>
      <div className="cs-check-body">
        <span>
          {check.text}
          {check.links.map((l) => (
            <a key={l.href} className="term-link cs-chip-link" href={l.href} target="_blank" rel="noreferrer">{l.label} ↗</a>
          ))}
          <button type="button" className="cs-why" aria-expanded={open} aria-label={`What does this prove? ${check.text}`} onClick={() => setOpen((v) => !v)}>?</button>
        </span>
        {open && <span className="cs-proves">{check.proves}</span>}
      </div>
    </li>
  );
}

function EventCard({ event }: { event: TimelineEvent }) {
  return (
    <li className="cs-event">
      <article aria-label={`${event.label}, ${event.market}`}>
        <header className="cs-event-head">
          <span className={`cs-label cs-label--${event.tone}`}>{event.label}</span>
          <span className="cs-event-market">{event.market}</span>
          <span className="cs-event-time">{whenText(event.at)}</span>
        </header>
        {event.reason && <p className="cs-reason">{event.reason}</p>}
        <ul className="cs-checks">{event.checks.map((c) => <CheckRow key={c.key} check={c} />)}</ul>
      </article>
    </li>
  );
}

export function TimelineSkeleton() {
  return (
    <ul className="cs-timeline" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className="cs-event"><span className="cs-skel cs-skel--l" /><span className="cs-skel" /><span className="cs-skel cs-skel--s" /><span className="cs-skel cs-skel--s" /></li>
      ))}
    </ul>
  );
}

/** Newest decision first, one card each, with the checks that happened and where to verify them. */
export default function AgentTimeline({ events, loading, failed }: { events: TimelineEvent[]; loading: boolean; failed: boolean }) {
  const [shown, setShown] = useState(PAGE);
  let body;
  if (loading) body = <TimelineSkeleton />;
  else if (failed) body = <p role="status" className="cs-note">The timeline could not load. Press Refresh to try again.</p>;
  else if (!events.length) body = <p className="cs-note">The agent has not made a decision yet.</p>;
  else body = (
    <>
      <ul className="cs-timeline">{events.slice(0, shown).map((e) => <EventCard key={e.id} event={e} />)}</ul>
      {events.length > shown && (
        <button type="button" className="t-btn sm cs-more" onClick={() => setShown((n) => n + PAGE)}>Show older decisions ({events.length - shown})</button>
      )}
    </>
  );
  return (
    <section className="cs-section" aria-labelledby="cs-timeline-h">
      <h2 id="cs-timeline-h" className="cs-h2">Agent timeline</h2>
      <p className="cs-sub">Newest first. Tap a ? to see what a step proves.</p>
      {body}
    </section>
  );
}
