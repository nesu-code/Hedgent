import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import SiteHeader from '../components/SiteHeader';
import MarketIllustration from '../components/MarketIllustration';

const steps = [
  {
    num: '01',
    title: 'Measure spend',
    body: 'The agent would size exposure using a verified x402 inference receipt, not a list-price estimate.',
  },
  {
    num: '02',
    title: 'Choose a side',
    body: 'The system sets the size. The model chooses LONG, SHORT or HOLD — bounded by policy caps, never freeform.',
  },
  {
    num: '03',
    title: 'Settle the hedge',
    body: 'One test USDC would back a matched pair. At expiry, LONG and SHORT split that collateral based on the benchmark.',
  },
];

export default function LandingPage() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) {
      const el = document.getElementById(hash.slice(1));
      el?.scrollIntoView();
    }
  }, [hash]);
  return (
    <div className="page">
      <a className="skip-link" href="#main">Skip to content</a>
      <span className="page-rule page-rule-left" aria-hidden="true" />
      <span className="page-rule page-rule-right" aria-hidden="true" />
      <SiteHeader />

      <main id="main">
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow">HEDERA TESTNET / BUILD PREVIEW</p>
            <h1>
              <span className="h1-line">Lock your costs.</span>
              <span className="h1-line h1-accent">Keep your margin.</span>
            </h1>
            <p className="hero-body">
              Your agent charges a fixed price. Its inference bill doesn&rsquo;t. Hedgent is
              designed to hedge that exposure with a bounded position on Hedera.
            </p>
            <div className="hero-ctas">
              <a className="btn btn-primary" href="#protocol">See how it works</a>
              <Link className="btn btn-ghost" to="/proof/demo">View proof status</Link>
            </div>
          </div>
          <div className="hero-art">
            <MarketIllustration />
          </div>
        </section>

        <section className="protocol-strip" id="protocol" aria-label="How the protocol works">
          {steps.map((s) => (
            <article className="step" key={s.num}>
              <p className="step-num">{s.num}</p>
              <h2 className="step-title">{s.title}</h2>
              <p className="step-body">{s.body}</p>
            </article>
          ))}
        </section>

        <section className="market-section" id="market">
          <p className="eyebrow">THE MARKET</p>
          <h2>Complementary payouts, bounded by construction.</h2>
          <div className="market-grid">
            <p>
              The planned market mints one LONG and one SHORT claim for every test USDC deposited.
              Their payouts add up to the collateral at settlement. There is no leverage or forced
              liquidation.
            </p>
            <p>
              Your actual inference bill can move differently from the settlement benchmark.
              That gap is <strong>basis risk</strong>: the hedge may not cover the whole increase,
              and you can lose what you paid for the position.
            </p>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <nav aria-label="Footer">
          <Link to="/proof/demo">Proof status</Link>
          <Link to="/books">Books</Link>
          <a href="https://github.com/nesu-code/Hedgent" rel="noreferrer">GitHub</a>
        </nav>
        <p className="footer-note">
          Scaffold preview — no live market, no payments, no wallet integration.
        </p>
      </footer>
    </div>
  );
}
