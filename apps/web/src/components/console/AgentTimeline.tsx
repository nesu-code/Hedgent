import { useState } from 'react';
import type { Chip, TimelineEvent } from '../../lib/timeline';
import { whenText } from '../../lib/timeline';

const PAGE = 5;
const REASON_CHARS = 48;

const short = (text: string) => (text.length <= REASON_CHARS ? text : `${text.slice(0, REASON_CHARS).replace(/\s+\S*$/, '')}…`);

function ChipView({ chip }: { chip: Chip }) {
  const inner = (
    <>
      <span className="cs-glyph" aria-hidden="true">{chip.glyph}</span>
      {chip.word}
      {chip.href && <span className="cs-sr"> (opens in a new tab)</span>}
    </>
  );
  const cls = `cs-chip cs-chip--${chip.tone}`;
  return (
    <li>
      {chip.href
        ? <a className={cls} href={chip.href} target="_blank" rel="noreferrer" title={chip.title}>{inner}</a>
        : <span className={cls} title={chip.title} tabIndex={0}>{inner}</span>}
    </li>
  );
}

function EventCard({ event }: { event: TimelineEvent }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="cs-event">
      <article aria-label={`${event.label}, ${event.market}`}>
        <div className="cs-event-head">
          <span className="cs-event-time">{event.at === null ? '--' : whenText(event.at).replace(' UTC', '')}</span>
          <span className={`cs-label cs-label--${event.tone}`}>{event.label}</span>
          <span className="cs-event-market">{event.market}</span>
          {event.reason && (
            <button type="button" className={`cs-reason${open ? ' is-open' : ''}`} aria-expanded={open} title={open ? undefined : 'Tap to read the full reason'} onClick={() => setOpen((v) => !v)}>{open ? event.reason : short(event.reason)}</button>
          )}
        </div>
        <ul className="cs-chips" aria-label="Proof">{event.chips.map((c) => <ChipView key={c.key} chip={c} />)}</ul>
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
        <button type="button" className="t-btn sm cs-more" onClick={() => setShown((n) => n + PAGE)}>Show older ({events.length - shown})</button>
      )}
    </>
  );
  return (
    <section className="cs-section" aria-labelledby="cs-timeline-h">
      <h2 id="cs-timeline-h" className="cs-h2">Agent timeline</h2>
      {body}
    </section>
  );
}
