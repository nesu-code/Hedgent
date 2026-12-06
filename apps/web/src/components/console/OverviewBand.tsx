import type { ReactNode } from 'react';
import type { Totals } from '../../lib/timeline';
import { usd } from '../../lib/timeline';

function Tile({ value, label, href, linkText, loading }: { value: ReactNode; label: string; href?: string | null; linkText?: string; loading: boolean }) {
  return (
    <li className="cs-tile">
      <strong className="cs-tile-n">{loading ? <span className="cs-skel cs-skel--n" aria-hidden="true" /> : value}</strong>
      <span className="cs-tile-l">{label}</span>
      {href && !loading ? <a className="term-link" href={href} target="_blank" rel="noreferrer">{linkText} ↗</a> : <span className="cs-tile-gap" aria-hidden="true" />}
    </li>
  );
}

/** The first screen: what this page is, then four counts taken from the proof API. */
export default function OverviewBand({ totals, loading, failed }: { totals: Totals; loading: boolean; failed: boolean }) {
  return (
    <section className="cs-band" aria-labelledby="cs-what-h">
      <h2 id="cs-what-h" className="cs-lead">An AI agent protects a budget. Every decision is on Hedera.</h2>
      {failed ? (
        <p role="status" className="cs-note">Cannot reach the API. Press Refresh.</p>
      ) : (
        <ul className="cs-tiles">
          <Tile loading={loading} value={totals.decisions} label="decisions" />
          <Tile loading={loading} value={totals.fills} label="orders filled" />
          <Tile loading={loading} value={totals.dataPurchases} label={`data paid, ${usd(totals.dataMicros)}`} />
          <Tile loading={loading} value={totals.anchored} label="on Hedera" href={totals.topicUrl} linkText="HashScan" />
        </ul>
      )}
    </section>
  );
}
