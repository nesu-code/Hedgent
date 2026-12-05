import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import IndexChart, { type IndexPoint } from '../components/console/IndexChart';
import HedgeRunItem, {
  StateChip,
  decimal,
  shortId,
  type HedgeRun,
} from '../components/console/HedgeRunItem';
import PayoffChart from '../components/PayoffChart';
import {
  DEFAULT_COST_DELTA_PCT,
  MAX_COST_DELTA_PCT,
  MIN_COST_DELTA_PCT,
  computePositionPayoff,
  type PositionSide,
} from '../lib/payoff';
import './dashboard.css';

interface Manifest {
  seriesId: string;
  mode: string;
  modelSku: string;
  llmSource: string;
  gpuSku: string;
  gpuSource: string;
  inputTokens: number;
  outputTokens: number;
  baselineInputRateMicros: string;
  baselineOutputRateMicros: string;
  baselineGpuHourlyMicros: string;
  expiry: number;
  observationWindowSeconds: number;
  maxAgeSeconds: number;
  lowerE6: string;
  upperE6: string;
}

interface Index {
  seriesId: string;
  mode: string;
  indexE6: string;
  observedAt: number;
  sourceObservedAt: number;
  evidenceHash: string;
  anchor: { topicId: string; sequence: string; transactionId: string };
  manifest: Manifest | null;
}

interface Evidence {
  canonicalSnapshot: string;
  manifest: Manifest;
}

interface CanonSnapshot {
  observation: {
    inputRateMicros: string;
    outputRateMicros: string;
    gpuHourlyMicros: string;
  };
  sources: {
    llm: { url: string; sku: string; units: string };
    gpu: { url: string; sku: string; units: string };
  };
  weights: { inputTokens: number; outputTokens: number; llmPercent: number; gpuPercent: number };
  retrieval: string;
}

interface History { points: IndexPoint[] }

interface Proof {
  seriesId: string;
  mode: string;
  index: { hcsTopicUrl: string | null };
  hedgeRuns: HedgeRun[];
  settlement: { state: string; hashscanUrl: string | null } | null;
}

interface BookEntry {
  transactionId: string;
  hashscanUrl: string;
  payerAccountId: string;
  payeeAccountId: string;
  amountMicros: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
}

interface Books {
  sellerAccountId: string;
  scope: string;
  qualification: string;
  revenueMicros: string;
  expenseMicros: string;
  revenue: BookEntry[];
  expenses: BookEntry[];
}

function useResource<T>(url: string | null, revision: number) {
  const [response, setResponse] = useState<{ url: string; revision: number; data?: T; error?: boolean }>();
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal }).then(async (res) => {
      if (!res.ok && res.status !== 404) throw new Error('Request failed');
      const data = res.ok ? await res.json() as T : undefined;
      if (!controller.signal.aborted) setResponse({ url, revision, data });
    }).catch(() => {
      if (!controller.signal.aborted) setResponse({ url, revision, error: true });
    });
    return () => controller.abort();
  }, [url, revision]);
  const current = response?.url === url && response?.revision === revision ? response : undefined;
  return { data: current?.data, status: current?.error ? 'error' : url && !current ? 'loading' : 'ready' };
}

function microRate(microsPerMillion: string) {
  return `$${decimal(microsPerMillion)}/M`;
}

function fmtUtc(unix: number) {
  return new Date(unix * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function fmtDuration(seconds: number) {
  if (seconds <= 0) return 'expired';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function ExtLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) return <span className="term-dim">—</span>;
  return <a className="term-link" href={href} target="_blank" rel="noreferrer">{children} ↗</a>;
}

function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="term-skeleton" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => <span key={i} />)}
    </div>
  );
}

function CardState({ status, empty }: { status: string; empty: string }) {
  if (status === 'loading') return <Skeleton />;
  if (status === 'error') return <p role="status" className="term-note">Could not load data. Press Refresh to retry.</p>;
  return <p className="term-note">{empty}</p>;
}

export default function Dashboard() {
  const [revision, refresh] = useState(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [side, setSide] = useState<PositionSide>('long');
  const [delta, setDelta] = useState(DEFAULT_COST_DELTA_PCT);
  const [size, setSize] = useState('10');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(t);
  }, []);

  const index = useResource<Index>('/v1/index', revision);
  const series = index.data?.seriesId;
  const manifest = index.data?.manifest ?? null;

  const evidence = useResource<Evidence>(
    index.data ? `/v1/index/evidence/${encodeURIComponent(index.data.evidenceHash)}` : null,
    revision
  );
  const history = useResource<History>(
    series ? `/v1/index/history/${encodeURIComponent(series)}` : null,
    revision
  );
  const proof = useResource<Proof>(series ? `/v1/proof/${encodeURIComponent(series)}` : null, revision);
  const books = useResource<Books>('/v1/books', revision);

  const canon = useMemo<CanonSnapshot | null>(() => {
    if (!evidence.data) return null;
    try { return JSON.parse(evidence.data.canonicalSnapshot) as CanonSnapshot; }
    catch { return null; }
  }, [evidence.data]);

  const payoff = computePositionPayoff(delta);
  const sizeNum = Math.max(0, Number(size) || 0);
  const estPayout = (sizeNum * ((side === 'long' ? payoff.longMicros : payoff.shortMicros) / 1_000_000)).toFixed(2);
  const estOther = (sizeNum * ((side === 'long' ? payoff.shortMicros : payoff.longMicros) / 1_000_000)).toFixed(2);

  const cliHint = `pnpm --filter @hedgent/server market hedge ${series ?? '<seriesId>'} <jobId> quotes.json`;
  const copyHint = () => {
    void navigator.clipboard?.writeText(cliHint).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };

  const isLive = index.data?.mode === 'live';
  const inBand = index.data && manifest
    ? BigInt(index.data.indexE6) >= BigInt(manifest.lowerE6) && BigInt(index.data.indexE6) <= BigInt(manifest.upperE6)
    : null;
  const booksNet = books.data ? BigInt(books.data.revenueMicros) - BigInt(books.data.expenseMicros) : null;

  return (
    <main className="term">
      <header className="term-topbar">
        <Link to="/" className="term-logo">Hedgent</Link>
        <span className="term-topbar-label">Market console</span>
        <div className="term-topbar-right">
          {series && <span className="term-badge">{series} · {isLive ? 'LIVE' : 'REPLAY'}</span>}
          <span className="term-badge term-badge--net">Hedera testnet</span>
          <button type="button" className="term-btn" onClick={() => refresh((v) => v + 1)}>Refresh</button>
        </div>
      </header>

      <div className="term-grid">
        {/* ── Benchmark index + history chart ── */}
        <section className="term-card term-card--index" aria-labelledby="term-index-h">
          <div className="term-card-head">
            <h2 id="term-index-h">Compute cost index</h2>
            {index.data && <ExtLink href={proof.data?.index.hcsTopicUrl ?? null}>HCS anchor</ExtLink>}
          </div>
          {index.data ? (
            <>
              <div className="term-index-row">
                <strong className="term-index-value">{decimal(index.data.indexE6)}</strong>
                <div className="term-index-tags">
                  <span className={`term-chip term-chip--${isLive ? 'ok' : 'warn'}`}>
                    {isLive ? 'LIVE OBSERVATION' : 'REPLAY · HISTORICAL'}
                  </span>
                  {inBand !== null && (
                    <span className={`term-chip term-chip--${inBand ? 'ok' : 'bad'}`}>
                      {inBand ? 'IN BAND' : 'OUT OF BAND'}
                    </span>
                  )}
                </div>
              </div>

              <IndexChart
                points={history.data?.points ?? []}
                lowerE6={manifest?.lowerE6}
                upperE6={manifest?.upperE6}
              />

              {canon && (
                <div className="term-legs">
                  <div className="term-leg">
                    <span className="term-leg-head">LLM leg · {canon.weights.llmPercent}%</span>
                    <span className="term-leg-sku">{canon.sources.llm.sku}</span>
                    <span className="term-leg-val">
                      in {microRate(canon.observation.inputRateMicros)} · out {microRate(canon.observation.outputRateMicros)}
                    </span>
                    <a className="term-link" href={canon.sources.llm.url} target="_blank" rel="noreferrer">source ↗</a>
                  </div>
                  <div className="term-leg">
                    <span className="term-leg-head">GPU leg · {canon.weights.gpuPercent}%</span>
                    <span className="term-leg-sku">{canon.sources.gpu.sku}</span>
                    <span className="term-leg-val">{microRate(canon.observation.gpuHourlyMicros)}/hr</span>
                    <a className="term-link" href={canon.sources.gpu.url} target="_blank" rel="noreferrer">source ↗</a>
                  </div>
                </div>
              )}

              <dl className="term-meta">
                <div><dt>Observed</dt><dd>{fmtUtc(index.data.observedAt)}</dd></div>
                <div><dt>Source reading</dt><dd>{fmtUtc(index.data.sourceObservedAt)}</dd></div>
                <div><dt>Evidence</dt><dd>
                  <a className="term-link" href={`/v1/index/evidence/${encodeURIComponent(index.data.evidenceHash)}`}>
                    {shortId(index.data.evidenceHash)} ↗
                  </a>
                </dd></div>
                <div><dt>Anchor</dt><dd className="term-mono">
                  {index.data.anchor.topicId}#{index.data.anchor.sequence}
                </dd></div>
              </dl>
            </>
          ) : <CardState status={index.status} empty="No benchmark snapshot anchored yet." />}
        </section>

        <div className="term-sidecol">
          {/* ── Market params ── */}
          <section className="term-card" aria-labelledby="term-market-h">
            <div className="term-card-head"><h2 id="term-market-h">Market</h2></div>
            {manifest ? (
              <dl className="term-kv">
                <div><dt>Expiry</dt><dd>{fmtUtc(manifest.expiry)} <span className="term-dim">({fmtDuration(manifest.expiry - now)})</span></dd></div>
                <div><dt>Settlement band</dt><dd>{decimal(manifest.lowerE6)} – {decimal(manifest.upperE6)}</dd></div>
                <div><dt>Pair collateral</dt><dd>$1.00 USDC → 1 LONG + 1 SHORT (HTS)</dd></div>
                <div><dt>Observation window</dt><dd>{manifest.observationWindowSeconds}s · max age {manifest.maxAgeSeconds}s</dd></div>
                <div><dt>Model SKU</dt><dd>{manifest.modelSku}</dd></div>
                <div><dt>GPU SKU</dt><dd>{manifest.gpuSku}</dd></div>
              </dl>
            ) : <CardState status={index.status} empty="No manifest — publish a series first." />}
          </section>

          {/* ── Settlement ── */}
          <section className="term-card" aria-labelledby="term-settle-h">
            <div className="term-card-head"><h2 id="term-settle-h">Settlement</h2></div>
            {proof.data?.settlement ? (
              <div className="term-settle">
                <StateChip state={proof.data.settlement.state} />
                <ExtLink href={proof.data.settlement.hashscanUrl}>View on HashScan</ExtLink>
              </div>
            ) : (
              <p className="term-note">
                {series
                  ? manifest && manifest.expiry > now
                    ? `Open — settles after expiry (${fmtDuration(manifest.expiry - now)} left).`
                    : 'Past expiry — awaiting publisher settlement observation.'
                  : 'Waiting for a benchmark series.'}
              </p>
            )}
          </section>

          {/* ── Position preview / order ticket ── */}
          <section className="term-card term-card--ticket" aria-labelledby="term-ticket-h">
            <div className="term-card-head">
              <h2 id="term-ticket-h">Position preview</h2>
              <span className="term-dim">$1.00 / pair</span>
            </div>

            <div className="term-side" role="group" aria-label="Position side">
              <button
                type="button"
                aria-pressed={side === 'long'}
                className={`term-side-btn term-side-btn--long${side === 'long' ? ' is-active' : ''}`}
                onClick={() => setSide('long')}
              >
                LONG<small>Cost shield</small>
              </button>
              <button
                type="button"
                aria-pressed={side === 'short'}
                className={`term-side-btn term-side-btn--short${side === 'short' ? ' is-active' : ''}`}
                onClick={() => setSide('short')}
              >
                SHORT<small>Cost bear</small>
              </button>
            </div>

            <label className="term-field">
              <span>Size (USDC)</span>
              <input
                type="number"
                min="0"
                step="1"
                inputMode="decimal"
                value={size}
                onChange={(e) => setSize(e.target.value)}
              />
            </label>

            <label className="term-field" htmlFor="term-delta">
              <span>Settlement move <output className="term-delta">{delta > 0 ? `+${delta}` : delta}%</output></span>
              <input
                id="term-delta"
                className="term-slider"
                type="range"
                min={MIN_COST_DELTA_PCT}
                max={MAX_COST_DELTA_PCT}
                step={1}
                value={delta}
                aria-valuetext={`${delta}% compute cost move`}
                onChange={(e) => setDelta(Number(e.target.value))}
              />
            </label>

            <PayoffChart delta={delta} side={side} />

            <dl className="term-est">
              <div><dt>Est. {side.toUpperCase()} payout</dt><dd className="term-est-hi">${estPayout}</dd></div>
              <div><dt>Other side</dt><dd>${estOther}</dd></div>
              <div><dt>Leverage</dt><dd>None</dd></div>
            </dl>

            <p className="term-note">
              Sizing preview only — execution uses maker-signed quotes via the operator CLI.
            </p>
            <button type="button" className="term-btn term-btn--primary" onClick={copyHint}>
              {copied ? 'Copied' : 'Copy hedge CLI command'}
            </button>
          </section>
        </div>

        {/* ── Agent proof chain ── */}
        <section className="term-card term-card--runs" aria-labelledby="term-runs-h">
          <div className="term-card-head">
            <h2 id="term-runs-h">Agent hedge runs</h2>
            {proof.data && <span className="term-dim">{proof.data.hedgeRuns.length} run{proof.data.hedgeRuns.length === 1 ? '' : 's'}</span>}
          </div>
          {!series ? (
            <CardState status={index.status} empty="No benchmark series yet." />
          ) : proof.status === 'loading' ? <Skeleton lines={4} />
          : proof.data?.hedgeRuns.length ? (
            <div className="term-runs">
              {proof.data.hedgeRuns.map((run) => <HedgeRunItem key={run.jobId} run={run} />)}
            </div>
          ) : <CardState status={proof.status} empty="No agent runs recorded for this benchmark." />}
        </section>

        {/* ── Seller ledger ── */}
        <section className="term-card term-card--runs" aria-labelledby="term-books-h">
          <div className="term-card-head">
            <h2 id="term-books-h">Service ledger</h2>
            {books.data && <span className="term-dim">{books.data.scope} · {books.data.qualification}</span>}
          </div>
          {books.data ? (
            <>
              <dl className="term-books">
                <div><dt>Snapshot revenue</dt><dd>{decimal(books.data.revenueMicros)} <span>USDC</span></dd></div>
                <div><dt>Inference expense</dt><dd>{decimal(books.data.expenseMicros)} <span>USDC</span></dd></div>
                <div><dt>Net</dt><dd className={booksNet !== null && booksNet >= 0n ? 'term-long' : 'term-short'}>
                  {booksNet !== null ? decimal(booksNet.toString()) : '—'} <span>USDC</span>
                </dd></div>
                <div><dt>Seller</dt><dd className="term-mono">{books.data.sellerAccountId}</dd></div>
              </dl>
              <div className="term-ledger-cols">
                <div>
                  <h3 className="term-ledger-h">Revenue</h3>
                  {books.data.revenue.length ? (
                    <ul className="term-ledger">
                      {books.data.revenue.map((e) => (
                        <li key={e.transactionId}>
                          <ExtLink href={e.hashscanUrl}>${decimal(e.amountMicros)}</ExtLink>
                          <span className="term-dim">from {e.payerAccountId}</span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="term-note">No snapshot sales yet.</p>}
                </div>
                <div>
                  <h3 className="term-ledger-h">Inference spend</h3>
                  {books.data.expenses.length ? (
                    <ul className="term-ledger">
                      {books.data.expenses.map((e) => (
                        <li key={e.transactionId}>
                          <ExtLink href={e.hashscanUrl}>${decimal(e.amountMicros)}</ExtLink>
                          <span className="term-dim">
                            {e.inputTokens ?? '?'}/{e.outputTokens ?? '?'} tok → {e.payeeAccountId}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="term-note">No paid inputs yet.</p>}
                </div>
              </div>
            </>
          ) : <CardState status={books.status} empty="Snapshot sales ledger is not configured." />}
        </section>
      </div>
    </main>
  );
}
