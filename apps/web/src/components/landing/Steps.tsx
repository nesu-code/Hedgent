const STEPS = [
  {
    title: 'Pick a price you worry about',
    icon: <path d="M4 22l8-8 5 5 11-12M21 7h7v7" />,
  },
  {
    title: 'Pay a small amount now',
    icon: <><circle cx="16" cy="16" r="11" /><path d="M16 10v12M12 13.5c0-1.7 1.8-2.5 4-2.5s4 .8 4 2.5-1.8 2-4 2.5-4 .8-4 2.5 1.8 2.5 4 2.5 4-.8 4-2.5" /></>,
  },
  {
    title: 'Paid if it goes against you',
    icon: <path d="M16 3l11 4v8c0 7-4.5 11.5-11 14C9.500 26.500 5 22 5 15V7zM11 16l4 4 6-8" />,
  },
];

export default function Steps() {
  return (
    <section className="lp-section" aria-labelledby="lp-how">
      <h2 id="lp-how" className="lp-h2">How it works</h2>
      <ol className="lp-steps">
        {STEPS.map((s, i) => (
          <li key={s.title} className="lp-step">
            <svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{s.icon}</svg>
            <span className="lp-step-n">0{i + 1}</span>
            <p>{s.title}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
