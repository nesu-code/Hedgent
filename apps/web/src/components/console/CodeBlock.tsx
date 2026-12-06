import { useEffect, useRef, useState } from 'react';

/** A code block with a Copy button that shows "Copied" for two seconds. */
export default function CodeBlock({ code, label }: { code: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setState('copied');
    } catch {
      setState('failed');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 2000);
  };

  return (
    <div className="cs-code">
      <button type="button" className="t-btn sm cs-copy" onClick={copy} aria-label={`Copy ${label}`}>
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
      </button>
      <span className="cs-sr" role="status">{state === 'copied' ? 'Copied to clipboard' : ''}</span>
      <pre tabIndex={0} aria-label={label}><code>{code}</code></pre>
    </div>
  );
}
