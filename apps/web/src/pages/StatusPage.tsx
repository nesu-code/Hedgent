import { Link, useParams } from 'react-router-dom';
import SiteHeader from '../components/SiteHeader';

const copy = {
  proof: {
    eyebrow: 'PROOF STATUS',
    heading: 'No published run yet.',
    body: 'No on-chain run or independent payment has been published yet. When a real testnet hedge completes, this page will link its receipts, HCS topic and sequence numbers, and HashScan references.',
  },
  books: {
    eyebrow: 'BOOKS',
    heading: 'Nothing to reconcile yet.',
    body: 'No on-chain run or independent payment has been published yet. When the buyer pilot delivers a paid snapshot, this page will reconcile external revenue, expenses and trading P&L against HashScan confirmations.',
  },
  'not-found': {
    eyebrow: '404',
    heading: 'Page not found.',
    body: 'This route does not exist. No on-chain run or independent payment has been published yet — the only live pages are the landing, proof status and books.',
  },
} as const;

export default function StatusPage({ kind }: { kind: keyof typeof copy }) {
  const { seriesId } = useParams();
  const c = copy[kind] ?? copy['not-found'];
  return (
    <div className="page">
      <a className="skip-link" href="#main">Skip to content</a>
      <span className="page-rule page-rule-left" aria-hidden="true" />
      <span className="page-rule page-rule-right" aria-hidden="true" />
      <SiteHeader withNav={false} />
      <main id="main" className="status-main">
        <p className="eyebrow">{c.eyebrow}</p>
        <h1>{c.heading}</h1>
        {kind === 'proof' && seriesId ? (
          <p className="status-series">Series requested: <code>{seriesId}</code></p>
        ) : null}
        <p className="status-body">{c.body}</p>
        <Link className="btn btn-primary" to="/">Back to home</Link>
      </main>
    </div>
  );
}
