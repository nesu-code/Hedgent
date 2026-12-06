interface SectionHeaderProps {
  kicker: string;
  headingId: string;
  title: string;
  lead?: string;
}

/**
 * Compact 2-column blueprint section header pairing kicker + display heading with concise lead copy.
 */
export default function SectionHeader({ kicker, headingId, title, lead }: SectionHeaderProps) {
  return (
    <header className="section-head">
      <div className="section-head-main">
        <p className="section-kicker">{kicker}</p>
        <h2 className="section-title" id={headingId}>
          {title}
        </h2>
      </div>
      {lead ? <p className="section-lead">{lead}</p> : null}
    </header>
  );
}
