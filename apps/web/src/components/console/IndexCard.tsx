import { useMemo } from 'react';
import { evidenceHref } from '../../lib/demo';
import type { CanonicalSnapshot, Evidence, IndexPoint, IndexSnapshot, PriceInfo } from '../../lib/api';
import { formatPrice, priceFromIndex } from '../../lib/price';
import { formatMicros, formatRate, formatUtc, shortId } from '../../lib/format';
import type { ResourceStatus } from '../../hooks/useResource';
import IndexChart from './IndexChart';
import { Hint, InfoTip } from '../ui/Hint';
import { Card, CardState, ExtLink } from './primitives';

function parseCanonical(evidence: Evidence | undefined): CanonicalSnapshot | null {
  if (!evidence) return null;
  try {
    return JSON.parse(evidence.canonicalSnapshot) as CanonicalSnapshot;
  } catch {
    return null;
  }
}

function inBand(index: IndexSnapshot): boolean | null {
  const m = index.manifest;
  if (!m) return null;
  const value = BigInt(index.indexE6);
  return value >= BigInt(m.lowerE6) && value <= BigInt(m.upperE6);
}

export default function IndexCard({ index, status, evidence, history, hcsTopicUrl, price }: {
  index: IndexSnapshot | undefined;
  /** Price view of this series when its market has one; the index stays visible below it. */
  price: PriceInfo | null;
  status: ResourceStatus;
  evidence: Evidence | undefined;
  history: IndexPoint[];
  hcsTopicUrl: string | null;
}) {
  const canon = useMemo(() => parseCanonical(evidence), [evidence]);

  return (
    <Card
      id="term-index-h"
      title={price ? <Hint term="price">{price.label}</Hint> : <Hint term="index">Compute cost index</Hint>}
      className="term-card--index"
      aside={index && <span><ExtLink href={hcsTopicUrl}>Verify on Hedera</ExtLink><InfoTip term="anchor" /></span>}
    >
      {index ? (
        <>
          <div className="term-index-row">
            <strong className="term-index-value">{price ? formatPrice(price, priceFromIndex(price, Number(index.indexE6) / 1e6)) : formatMicros(index.indexE6)}</strong>
            <div className="term-index-tags">
              <span className={`term-chip term-chip--${index.mode === 'live' ? 'ok' : 'warn'}`}>
                {index.mode === 'live' ? <Hint term="live">LIVE PRICE FEED</Hint> : <Hint term="replay">REPLAY · NOT LIVE</Hint>}
              </span>
              {inBand(index) !== null && (
                <span className={`term-chip term-chip--${inBand(index) ? 'ok' : 'bad'}`}>
                  <Hint term="inBand">{inBand(index) ? 'IN BAND' : 'OUT OF BAND'}</Hint>
                </span>
              )}
            </div>
          </div>

          <IndexChart points={history} lowerE6={index.manifest?.lowerE6} upperE6={index.manifest?.upperE6} price={price} />

          {canon?.weights && (
            <div className="term-legs">
              <Leg
                head={`LLM leg · ${canon.weights.llmPercent}%`}
                sku={canon.sources.llm.sku}
                value={`in ${formatRate(canon.observation.inputRateMicros)} · out ${formatRate(canon.observation.outputRateMicros)}`}
                url={canon.sources.llm.url}
              />
              <Leg
                head={`GPU leg · ${canon.weights.gpuPercent}%`}
                sku={canon.sources.gpu.sku}
                value={`${formatRate(canon.observation.gpuHourlyMicros)}/hr`}
                url={canon.sources.gpu.url}
              />
            </div>
          )}

          <dl className="term-meta">
            {price && <div><dt><Hint term="index">Index (100 at open)</Hint></dt><dd>{formatMicros(index.indexE6)}</dd></div>}
            <div><dt>Recorded at</dt><dd>{formatUtc(index.observedAt)}</dd></div>
            <div><dt>Source price read at</dt><dd>{formatUtc(index.sourceObservedAt)}</dd></div>
            <div><dt><Hint term="evidence">Evidence record</Hint></dt><dd>
              <a className="term-link" href={evidenceHref(index.evidenceHash)}>
                {shortId(index.evidenceHash)} ↗
              </a>
            </dd></div>
            <div><dt><Hint term="anchor">Hedera message</Hint></dt><dd className="term-mono">{index.anchor.topicId}#{index.anchor.sequence}</dd></div>
          </dl>
        </>
      ) : <CardState status={status} empty="No benchmark snapshot anchored yet." />}
    </Card>
  );
}

function Leg({ head, sku, value, url }: { head: string; sku: string; value: string; url: string }) {
  return (
    <div className="term-leg">
      <span className="term-leg-head">{head}</span>
      <span className="term-leg-sku">{sku}</span>
      <span className="term-leg-val">{value}</span>
      <a className="term-link" href={url} target="_blank" rel="noreferrer">source ↗</a>
    </div>
  );
}
