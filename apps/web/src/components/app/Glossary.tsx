import { useEffect, useState } from 'react';
import { GLOSSARY, GLOSSARY_ORDER } from '../../lib/glossary';
import ModalDialog from '../ui/ModalDialog';

const OPEN_EVENT = 'hedgent:glossary';

/** Open the glossary panel from anywhere in the app. */
export function openGlossary() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** Modal listing every term from the glossary. Mounted once in the app shell. */
export default function GlossaryPanel() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, on);
    return () => window.removeEventListener(OPEN_EVENT, on);
  }, []);

  return (
    <ModalDialog open={open} kicker="Glossary" labelledBy="glossary-title" onClose={() => setOpen(false)}>
      <h2 id="glossary-title">Plain-English glossary</h2>
      <p>Hedgent runs on Hedera testnet with test tokens, so nothing here involves real money.</p>
      <dl className="glossary">
        {GLOSSARY_ORDER.map((key) => {
          const e = GLOSSARY[key] as { label: string; short: string; long?: string };
          return (
            <div key={key}>
              <dt>{e.label}</dt>
              <dd>{e.short}{e.long && <> <span className="dim">{e.long}</span></>}</dd>
            </div>
          );
        })}
      </dl>
    </ModalDialog>
  );
}
