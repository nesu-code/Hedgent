const GUIDES = ['guide guide--l', 'guide guide--r', 'guide guide--t', 'cross cross--l', 'cross cross--r'] as const;

export default function ArtboardGuides() {
  return (
    <>
      {GUIDES.map((className) => (
        <span key={className} className={className} aria-hidden="true" />
      ))}
    </>
  );
}
