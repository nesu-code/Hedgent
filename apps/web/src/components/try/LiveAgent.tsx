import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend } from '../../lib/demo';
import Icon from './Icon';

export type ScenarioKey = 'gpu' | 'idr';
export interface LiveInfo { enabled: boolean; busy: boolean; runsToday: number; dailyMax: number; scenarios: { key: ScenarioKey; label: string; seriesId: string }[] }

type StepStatus = 'pending' | 'active' | 'done' | 'failed';
type RunState = 'running' | 'hold' | 'awaiting_approval' | 'approved_filling' | 'filled' | 'denied' | 'failed' | 'expired';
interface Run {
  runId: string;
  state: RunState;
  steps: { key: string; label: string; status: StepStatus; url?: string }[];
  decision?: { side: 'LONG' | 'SHORT' | 'HOLD'; reason: string; hcsSequence: number; hcsTopicUrl: string };
  order?: { side: string; units: number | string; totalMicros: number | string; expiresAt: number | string };
  fill?: { txHash: string; hashscanUrl: string };
  error?: string;
}

const POLL_MS = 1500;
const MAX_POLL_FAILS = 5;
const FINAL: RunState[] = ['hold', 'filled', 'denied', 'failed', 'expired'];
const NOTE = { busy: 'Another visitor is running the agent. Try again in a minute.', daily: 'The daily demo limit is used up. Watch the recorded run below.', generic: 'Something went wrong starting the agent. Try again in a moment.', lost: 'Lost contact with the agent. Run it again.' };

/** The server may send expiresAt in seconds or milliseconds, as a number or an ISO string. */
function expiryMs(v: number | string): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (Number.isFinite(n)) return n < 1e11 ? n * 1000 : n;
  return Date.parse(String(v));
}
const usd = (micros: number | string) => `$${(Number(micros) / 1e6).toFixed(2)}`;
const claimWord = (side: string) => (side === 'LONG' ? 'Up' : 'Down');
const decisionWord = (side: string) => (side === 'LONG' ? 'Up' : side === 'SHORT' ? 'Down' : 'HOLD');
const ext = <span className="ty-sr"> (opens in a new tab)</span>;

function StepIcon({ status }: { status: StepStatus }) {
  if (status === 'done') return <span className="la-ico ok"><Icon name="check" size={14} /></span>;
  if (status === 'active') return <span className="la-ico"><span className="la-spin" /></span>;
  return <span className={`la-ico ${status === 'failed' ? 'bad' : ''}`}>{status === 'failed' ? '!' : ''}</span>;
}

function Countdown({ expiresAt, onExpired }: { expiresAt: number | string; onExpired: () => void }) {
  const end = expiryMs(expiresAt);
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((end - Date.now()) / 1000)));
  useEffect(() => {
    const t = window.setInterval(() => {
      const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) onExpired();
    }, 500);
    return () => window.clearInterval(t);
  }, [end, onExpired]);
  return <span className="la-count" role="timer" aria-label={`Price valid for ${left} seconds`}>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>;
}

/** Step 5 live mode: the judge starts the real agent on Hedera testnet and approves or denies its order. */
export default function LiveAgent({ info, preset, onDisabled }: { info: LiveInfo; preset: ScenarioKey | null; onDisabled: () => void }) {
  const [scenario, setScenario] = useState<ScenarioKey | null>(preset);
  const [runId, setRunId] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [acting, setActing] = useState<'approve' | 'deny' | null>(null);
  const [expired, setExpired] = useState(false);
  const fails = useRef(0);
  const labelOf = (k: ScenarioKey) => info.scenarios.find((s) => s.key === k)?.label ?? k;
  const available = info.scenarios.map((s) => s.key);

  useEffect(() => {
    if (!runId) return;
    const ctl = new AbortController();
    let timer = 0;
    const tick = async () => {
      let next: Run | undefined;
      try { next = (await apiGet<Run>(`/v1/try/agent/${runId}`, ctl.signal)).data; } catch { next = undefined; }
      if (ctl.signal.aborted) return;
      if (next) { fails.current = 0; setRun(next); if (FINAL.includes(next.state)) return; }
      else if (++fails.current >= MAX_POLL_FAILS) { setNote(NOTE.lost); setRunId(null); return; }
      timer = window.setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => { ctl.abort(); window.clearTimeout(timer); };
  }, [runId]);

  const start = async (key: ScenarioKey) => {
    setScenario(key); setStarting(true); setNote(null); setRun(null); setExpired(false); fails.current = 0;
    try {
      const res = await apiSend('/v1/try/agent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scenario: key }) });
      const data = (await res.json().catch(() => ({}))) as { runId?: string; error?: string; retryAfterSeconds?: number };
      if (res.ok && data.runId) { setRunId(data.runId); return; }
      if (data.error === 'try_disabled') { onDisabled(); return; }
      if (data.error === 'busy') setNote(NOTE.busy);
      else if (data.error === 'daily_limit') setNote(NOTE.daily);
      else if (data.error === 'rate_limited') setNote(`You can run the agent again in ${data.retryAfterSeconds ?? 60} seconds.`);
      else setNote(NOTE.generic);
    } catch { onDisabled(); } finally { setStarting(false); }
  };

  const decide = async (what: 'approve' | 'deny') => {
    if (!runId) return;
    setActing(what);
    try {
      const res = await apiSend(`/v1/try/agent/${runId}/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (data.error === 'quote_expired') setExpired(true);
      else if (!res.ok) setNote(NOTE.generic);
      else if (what === 'deny') setRun((r) => (r ? { ...r, state: 'denied' } : r));
      else setRun((r) => (r ? { ...r, state: 'approved_filling' } : r));
    } catch { setNote(NOTE.generic); } finally { setActing(null); }
  };
  const onExpired = useCallback(() => setExpired(true), []);

  const state = run?.state;
  const running = !!runId && !(state && FINAL.includes(state));
  const wasExpired = state === 'expired' || (expired && state === 'awaiting_approval');
  const idle = !runId || !!(state && FINAL.includes(state));
  const mapped = preset && available.includes(preset);

  return (
    <div className="la">
      <div className="ty-agent-bar la-bar">
        {idle && mapped ? (
          <button type="button" className="t-btn acc la-go" onClick={() => start(preset as ScenarioKey)} disabled={starting}>
            <Icon name="bolt" /> {starting ? 'Starting...' : run ? 'Run it again' : 'Run the AI agent now'}
          </button>
        ) : idle ? (
          <div className="la-two" role="group" aria-label="Pick what the agent protects">
            {available.map((k) => <button key={k} type="button" className="t-btn acc la-go" onClick={() => start(k)} disabled={starting}><Icon name="bolt" /> {run && k === scenario ? 'Run again: ' : ''}{labelOf(k)}</button>)}
          </div>
        ) : <span className="ty-fine" role="status">{state === 'awaiting_approval' ? 'Waiting for you' : `Running: ${labelOf(scenario ?? 'gpu')}`}</span>}
        <span className="ty-fine la-hair">Test network, real transactions</span>
      </div>
      {idle && !run && <p className="ty-fine">About a minute. The agent buys data, decides, writes the decision to Hedera, then buys on its own within its limits.</p>}
      {note && <p className="ty-note la-note" role="status">{note}</p>}

      {run && (
        <ol className="la-steps" aria-live="polite" aria-label="Agent progress">
          {run.steps.map((s) => (
            <li key={s.key} className={`la-step is-${s.status}`}>
              <StepIcon status={s.status} />
              <span>{s.label}</span>
              {s.url && <a className="cs-chip cs-chip--ok" href={s.url} target="_blank" rel="noreferrer">proof{ext} ↗</a>}
            </li>
          ))}
        </ol>
      )}

      {run?.decision && (
        <div className="ty-card la-decision">
          <span className={`cs-label cs-label--${run.decision.side === 'HOLD' ? 'idle' : run.decision.side === 'LONG' ? 'ok' : 'bad'}`}>{decisionWord(run.decision.side)}</span>
          <p className="ty-line1">{run.decision.reason}</p>
          <a className="link" href={run.decision.hcsTopicUrl} target="_blank" rel="noreferrer">Written to Hedera, message #{run.decision.hcsSequence}{ext} ↗</a>
        </div>
      )}

      {state === 'hold' && <div className="ty-card" role="status"><b>The agent chose to wait</b>{run?.decision && <p className="ty-line1">{run.decision.reason}</p>}</div>}

      {run?.order && state === 'awaiting_approval' && !wasExpired && (
        <div className="ty-card la-approve" role="alert">
          <p className="la-ask">The agent wants to buy {run.order.units} {claimWord(run.order.side)} claim{Number(run.order.units) === 1 ? '' : 's'} for {usd(run.order.totalMicros)}. You are the human in the loop.</p>
          <div className="la-actions">
            <button type="button" className="t-btn acc" onClick={() => decide('approve')} disabled={!!acting}>{acting === 'approve' ? 'Approving...' : 'Approve'}</button>
            <button type="button" className="t-btn" onClick={() => decide('deny')} disabled={!!acting}>Deny</button>
            <span className="ty-fine">Price valid for <Countdown expiresAt={run.order.expiresAt} onExpired={onExpired} /></span>
          </div>
        </div>
      )}
      {wasExpired && <p className="ty-note la-note" role="status">That price expired. Run the agent again.</p>}
      {state === 'approved_filling' && <p className="ty-note" role="status"><span className="la-spin" /> Buying...</p>}
      {state === 'filled' && run?.fill && (
        <div className="ty-card" role="status">
          <b>Bought.</b>
          <a className="link" href={run.fill.hashscanUrl} target="_blank" rel="noreferrer">See the transaction on HashScan{ext} ↗</a>
          <span className="ty-fine">Test USDC, no real money.</span>
        </div>
      )}
      {state === 'denied' && <p className="ty-note" role="status">You said no, so nothing was bought.</p>}
      {state === 'failed' && <p className="ty-note la-note" role="status">The agent could not finish this run. Nothing was bought. Try again.</p>}
      {running && !run && <p className="ty-note" role="status">Starting the agent...</p>}
    </div>
  );
}
