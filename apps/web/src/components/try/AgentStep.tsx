import { useEffect, useMemo, useState } from 'react';
import { apiGet } from '../../lib/demo';
import { useDemoMode } from './demoAdapter';
import LiveAgent, { type LiveInfo, type ScenarioKey } from './LiveAgent';
import { Link } from 'react-router-dom';
import UseWithAgent from '../agent/UseWithAgent';
import { useProofs } from '../../hooks/useProofs';
import { useResource } from '../../hooks/useResource';
import type { IndexSnapshot, Market, Runway } from '../../lib/api';
import { buildEvents, type Chip, type TimelineEvent } from '../../lib/timeline';
import Icon from './Icon';
import { HCS_TOPIC, HCS_TOPIC_URL } from './tryData';
import '../../pages/console.css';

const STEP_MS = 600;
const EVENTS = 3;
const STEP_NAME: Record<Chip['key'], string> = { paid: 'Paid for data', hedera: 'Decision on Hedera', safety: 'Safety checks', order: 'Order' };

function ChipView({ chip }: { chip: Chip }) {
  const inner = <><span className="cs-glyph" aria-hidden="true">{chip.glyph}</span>{STEP_NAME[chip.key]}: {chip.word}{chip.href && <span className="cs-sr"> (opens in a new tab)</span>}</>;
  const cls = `cs-chip cs-chip--${chip.tone}`;
  return chip.href
    ? <a className={cls} href={chip.href} target="_blank" rel="noreferrer" title={chip.title}>{inner}</a>
    : <span className={cls} title={chip.title}>{inner}</span>;
}

/** Newest decisions first; keep ones that did something ahead of plain HOLDs so the replay shows a full chain. */
function featured(events: TimelineEvent[]): TimelineEvent[] {
  const acted = events.filter((e) => e.chips.some((c) => c.key === 'order' && c.tone === 'ok'));
  return (acted.length >= 2 ? acted : events).slice(0, EVENTS);
}

/** The recorded decisions, replayable one proof at a time. */
function Replay({ markets, revision }: { markets: Market[]; revision: number }) {
  const index = useResource<IndexSnapshot>('/v1/index', revision);
  const runway = useResource<Runway>('/v1/runway', revision);
  const seriesIds = useMemo(() => {
    if (index.status === 'loading' || runway.status === 'loading') return null;
    const ids = new Set<string>();
    if (index.data?.seriesId) ids.add(index.data.seriesId);
    runway.data?.exposures.forEach((e) => e.market && ids.add(e.market.seriesId));
    return [...ids];
  }, [index.status, runway.status, index.data, runway.data]);
  const { proofs, status } = useProofs(seriesIds, revision);
  const events = useMemo(() => featured(buildEvents(proofs, markets)), [proofs, markets]);
  const total = events.reduce((n, e) => n + e.chips.length, 0);

  // `shown` counts revealed proof chips across all events; Infinity means everything is visible.
  const [shown, setShown] = useState(Infinity);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    if (shown >= total) { setPlaying(false); setShown(Infinity); return; }
    const t = window.setTimeout(() => setShown((n) => n + 1), STEP_MS);
    return () => window.clearTimeout(t);
  }, [playing, shown, total]);
  const play = () => { setShown(0); setPlaying(true); };

  const loading = status === 'loading' || seriesIds === null;
  let offset = 0;
  return (
    <>
      <div className="ty-agent-bar">
        <button type="button" className="t-btn acc" onClick={play} disabled={playing || !events.length}><Icon name="play" /> {playing ? 'Playing' : 'Play'}</button>
        <span className="ty-fine">Paid for data, decision on Hedera, checks, order.</span>
      </div>
      {loading ? <p className="ty-note" role="status">Loading the agent's decisions...</p>
        : !events.length ? <p className="ty-note" role="status">No agent decisions to show yet. Open the console to see them as they land.</p>
        : (
          <ul className="ty-events" aria-live="polite">
            {events.map((e) => {
              const start = offset;
              offset += e.chips.length;
              return (
                <li key={e.id} className="ty-event">
                  <div className="ty-event-head"><span className={`cs-label cs-label--${e.tone}`}>{e.label}</span><span className="ty-fine">{e.market}</span></div>
                  <ul className="cs-chips">
                    {e.chips.map((c, i) => (start + i < shown) && <li key={c.key}><ChipView chip={c} /></li>)}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      <div className="ty-final" role="group" aria-label="Next">
        <Link className="t-btn acc" to="/console">Open the console</Link>
        <a className="t-btn" href={HCS_TOPIC_URL} target="_blank" rel="noreferrer">Verify on HashScan (topic {HCS_TOPIC})<span className="ty-sr"> (opens in a new tab)</span> ↗</a>
      </div>
      <UseWithAgent className="ty-ua" />
    </>
  );
}

const presetFor = (m?: Market): ScenarioKey | null => (m?.underlying?.kind === 'gpu' ? 'gpu' : m?.underlying?.kind === 'usd-idr' ? 'idr' : null);

/**
 * Step 5. Live when the page is not in snapshot mode and GET /v1/try/agent says enabled: the visitor runs the real agent.
 * Otherwise (snapshot mode, server without the endpoint, or try_disabled) the recorded replay, labelled as such.
 */
export default function AgentStep({ markets, revision, market }: { markets: Market[]; revision: number; market?: Market }) {
  const demo = useDemoMode();
  const [info, setInfo] = useState<LiveInfo | null>(null);
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (demo) { setInfo(null); return; }
    const ctl = new AbortController();
    apiGet<LiveInfo>('/v1/try/agent', ctl.signal).then((r) => !ctl.signal.aborted && setInfo(r.data?.enabled ? r.data : null)).catch(() => !ctl.signal.aborted && setInfo(null));
    return () => ctl.abort();
  }, [demo]);

  if (demo || off || !info) return <><p className="ty-fine"><span className="ty-replay-tag">Replay of a recorded run</span></p><Replay markets={markets} revision={revision} /></>;
  return (
    <>
      <LiveAgent info={info} preset={presetFor(market)} onDisabled={() => setOff(true)} />
      <details className="la-more">
        <summary>Recorded runs</summary>
        <p className="ty-fine"><span className="ty-replay-tag">Replay of a recorded run</span></p>
        <Replay markets={markets} revision={revision} />
      </details>
    </>
  );
}
