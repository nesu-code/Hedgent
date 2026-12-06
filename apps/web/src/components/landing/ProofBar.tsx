const CLAIMS = ['Test tokens. No real money.', 'Fully backed by USDC.', 'Never liquidated.'];

export default function ProofBar({ readings, fills }: { readings: number | undefined; fills: number }) {
  return (
    <section className="lp-proof" aria-label="Proof">
      <ul>
        {CLAIMS.map((c) => <li key={c}>{c}</li>)}
        {readings !== undefined && readings > 0 && <li className="num"><strong>{readings}</strong> readings anchored</li>}
        {fills > 0 && <li className="num"><strong>{fills}</strong> agent {fills === 1 ? 'fill' : 'fills'}</li>}
      </ul>
    </section>
  );
}
