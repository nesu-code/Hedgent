import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GLOSSARY, type GlossaryTerm } from '../../lib/glossary';

const MARGIN = 8;
const GAP = 8;

/**
 * Explains a term from the glossary. With children, the text gets a dotted underline;
 * without, a small (i) icon is rendered. Opens on hover, keyboard focus and tap;
 * closes on Escape, blur, mouse leave or an outside tap.
 */
export function Hint({ term, children, className = '' }: { term: GlossaryTerm; children?: ReactNode; className?: string }) {
  const entry = GLOSSARY[term] as { label: string; short: string; long?: string };
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const pinned = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const show = useCallback(() => { clearTimeout(timer.current); setOpen(true); }, []);
  const hide = useCallback(() => { clearTimeout(timer.current); pinned.current = false; setOpen(false); setPos(null); }, []);
  // Short grace period so the pointer can travel from the trigger onto the tooltip.
  const hideSoon = useCallback(() => {
    if (pinned.current) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(hide, 120);
  }, [hide]);

  useLayoutEffect(() => {
    if (!open || !trigger.current || !tip.current) return;
    const place = () => {
      if (!trigger.current || !tip.current) return;
      const r = trigger.current.getBoundingClientRect();
      const t = tip.current.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const left = Math.min(Math.max(MARGIN, r.left + r.width / 2 - t.width / 2), Math.max(MARGIN, vw - t.width - MARGIN));
      const below = r.bottom + GAP;
      const top = below + t.height <= vh - MARGIN || r.top - GAP - t.height < MARGIN ? below : r.top - GAP - t.height;
      setPos({ left, top: Math.max(MARGIN, Math.min(top, vh - t.height - MARGIN)) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    const away = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!trigger.current?.contains(n) && !tip.current?.contains(n)) hide();
    };
    document.addEventListener('keydown', esc);
    document.addEventListener('pointerdown', away);
    return () => { document.removeEventListener('keydown', esc); document.removeEventListener('pointerdown', away); };
  }, [open, hide]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`hint-trigger${children ? '' : ' hint-trigger--icon'} ${className}`.trim()}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        aria-label={children ? undefined : `What is ${entry.label}?`}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') show(); }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') hideSoon(); }}
        onFocus={show}
        onBlur={hide}
        onClick={() => { if (pinned.current) hide(); else { pinned.current = true; show(); } }}
      >
        {children ?? <span aria-hidden="true">i</span>}
      </button>
      {open && createPortal(
        <span
          ref={tip}
          id={id}
          role="tooltip"
          className="hint-tip"
          style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
          onPointerEnter={show}
          onPointerLeave={hideSoon}
        >
          <b>{entry.label}</b>
          <span>{entry.short}</span>
          {entry.long && <span className="hint-tip-long">{entry.long}</span>}
        </span>,
        document.body,
      )}
    </>
  );
}

/** Icon-only variant: place next to a label you cannot wrap (for example inside a button). */
export function InfoTip({ term, className }: { term: GlossaryTerm; className?: string }) {
  return <Hint term={term} className={className} />;
}
