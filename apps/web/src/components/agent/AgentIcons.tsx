/**
 * The agents people paste the prompt into, as an overlapping stack. Logos are the vendors' marks (MIT-licensed
 * @lobehub/icons-static-svg copies in public/agent-icons); mono ones are inverted to read on the dark card.
 */
const AGENTS = [
  { name: 'Claude Code', file: 'claudecode-color', mono: false },
  { name: 'Codex', file: 'codex', mono: true },
  { name: 'Grok', file: 'grokbot', mono: true },
  { name: 'Hermes Agent', file: 'hermesagent', mono: true },
  { name: 'OpenClaw', file: 'openclaw-color', mono: false },
  { name: 'Cursor', file: 'cursor', mono: true },
  { name: 'Gemini CLI', file: 'geminicli-color', mono: false },
] as const;

export default function AgentIcons() {
  return (
    <div className="ua-stack-row">
      <ul className="ua-stack" aria-label="Works with">
        {AGENTS.map((a) => (
          <li key={a.name} className="ua-av" title={a.name}>
            <img className={a.mono ? 'mono' : ''} src={`/agent-icons/${a.file}.svg`} alt={a.name} width="20" height="20" loading="lazy" />
          </li>
        ))}
        <li className="ua-av ua-av-more" title="Any agent that can read a URL">+</li>
      </ul>
      <span className="ua-agents-note">Claude Code, Codex, Grok, Hermes and any agent</span>
    </div>
  );
}
