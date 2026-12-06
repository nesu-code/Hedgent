import { Link } from 'react-router-dom';

export default function FinalCta() {
  return (
    <section className="lp-section lp-final" aria-labelledby="lp-final">
      <h2 id="lp-final" className="lp-h2">Try it with test tokens.</h2>
      <div className="lp-ctas">
        <Link className="lp-btn lp-btn--primary" to="/app">Open app</Link>
        <Link className="lp-btn lp-btn--ghost" to="/docs">Read the docs</Link>
      </div>
    </section>
  );
}
