const STEPS = [
  { n: '01', title: 'AI costs move', body: 'The index tracks LLM token and GPU-hour prices. 100 is the price when the market opened.' },
  { n: '02', title: 'Pick a side', body: 'LONG pays more if costs rise (hedge your AI bill). SHORT pays more if they fall. Every claim pays $0–$1.' },
  { n: '03', title: 'Settle in USDC', body: 'At expiry the index is published on Hedera and you redeem. Fully collateralized, no leverage, no liquidation.' },
];

export default function HowItWorks() {
  return (
    <ol className="trade-how" aria-label="How Hedgent works">
      {STEPS.map((s) => (
        <li key={s.n}>
          <span className="term-step-label">{s.n} / {s.title}</span>
          <p>{s.body}</p>
        </li>
      ))}
    </ol>
  );
}
