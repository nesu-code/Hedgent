import type { ReactElement } from 'react';
/** Small original glyphs for the agents people paste the prompt into. Not the official logos: simple marks plus a name. */
const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const ICONS: { name: string; color: string; svg: ReactElement }[] = [
  {
    name: 'Claude Code', color: '#d97757',
    svg: <g {...STROKE}>{Array.from({ length: 8 }, (_, i) => <line key={i} x1="12" y1="12" x2="12" y2="4.5" transform={`rotate(${i * 45} 12 12)`} />)}</g>,
  },
  { name: 'Codex', color: '#e8e8e8', svg: <g {...STROKE}><polyline points="5,8 10,12 5,16" /><line x1="12" y1="17" x2="19" y2="17" /></g> },
  { name: 'Grok', color: '#f2f2f2', svg: <g {...STROKE}><circle cx="12" cy="12" r="7.5" /><line x1="6.5" y1="17.5" x2="17.5" y2="6.5" /></g> },
  { name: 'Hermes', color: '#9a8cff', svg: <g {...STROKE}><circle cx="12" cy="11" r="3.4" /><path d="M8.6 4.6a3.4 3.4 0 0 0 6.8 0" /><line x1="12" y1="14.4" x2="12" y2="20" /><line x1="9.5" y1="17.4" x2="14.5" y2="17.4" /></g> },
  { name: 'Cursor', color: '#e8e8e8', svg: <g {...STROKE}><path d="M6 4l12 7-5.2 1.6L10.5 18z" /></g> },
  { name: 'Gemini', color: '#6ea8ff', svg: <g {...STROKE}><path d="M12 4c.6 4.6 3.4 7.4 8 8-4.6.6-7.4 3.4-8 8-.6-4.6-3.4-7.4-8-8 4.6-.6 7.4-3.4 8-8z" /></g> },
];

export default function AgentIcons() {
  return (
    <ul className="ua-agents" aria-label="Works with">
      {ICONS.map((a) => (
        <li key={a.name} className="ua-agent" style={{ color: a.color }} title={a.name}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">{a.svg}</svg>
          <span className="ua-sr">{a.name}</span>
        </li>
      ))}
      <li className="ua-agent-more">and any agent</li>
    </ul>
  );
}
