import { VIDEO_CARDS } from '../../data/landingContent';
import VideoCard from './VideoCard';

interface VideoShowcaseProps {
  paused: boolean;
  inert?: boolean;
}

export default function VideoShowcase({ paused, inert = false }: VideoShowcaseProps) {
  return (
    <ul
      className="cards"
      id="systems"
      aria-label="Agent intelligence, cost protection, and the compute economy"
      inert={inert || undefined}
    >
      {VIDEO_CARDS.map((card) => (
        <VideoCard key={card.tag} card={card} paused={paused} />
      ))}
    </ul>
  );
}
