import type { ReactNode } from 'react';

interface PanelBlockProps {
  kicker: string;
  title: string;
  body: string;
}

export function PanelBlock({ kicker, title, body }: PanelBlockProps) {
  return (
    <div className="panel-block">
      <span className="panel-num">{kicker}</span>
      <h3>{title}</h3>
      <p>{body}</p>
    </div>
  );
}

interface PanelNoteProps {
  spaced?: boolean;
  children: ReactNode;
}

export function PanelNote({ spaced = false, children }: PanelNoteProps) {
  return (
    <p className={spaced ? 'panel-note panel-note--spaced' : 'panel-note'}>
      {children}
    </p>
  );
}
