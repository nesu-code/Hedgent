const GUIDE_CLASSES = [
  'guide guide--v guide--l',
  'guide guide--v guide--r',
  'guide guide--h guide--t',
  'guide guide--h guide--b',
] as const;

const CROSS_CLASSES = [
  'cross cross--tl',
  'cross cross--tr',
  'cross cross--bl',
  'cross cross--br',
] as const;

export default function ArtboardGuides() {
  return (
    <>
      {GUIDE_CLASSES.map((className) => (
        <span key={className} className={className} aria-hidden="true" />
      ))}
      {CROSS_CLASSES.map((className) => (
        <span key={className} className={className} aria-hidden="true" />
      ))}
    </>
  );
}
