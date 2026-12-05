import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import type { VideoCardItem } from '../../data/landingContent';

interface VideoCardProps {
  card: VideoCardItem;
  paused: boolean;
}

export default function VideoCard({ card, paused }: VideoCardProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (paused) {
      video.pause();
    } else {
      video.play().catch(() => {});
    }
  }, [paused]);

  return (
    <motion.li
      className="card"
      whileHover={{ y: -3 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
    >
      <span className="card-tag" aria-hidden="true">
        {card.tag}
      </span>
      <video
        ref={videoRef}
        src={card.src}
        poster={card.poster}
        aria-label={card.alt}
        width={1058}
        height={1152}
        muted
        loop
        playsInline
        preload="metadata"
      />
    </motion.li>
  );
}
