import React from 'react';
import { EVENT_LANDING_CONFIG, EventLandingConfig } from '../data/eventLanding';

interface EventPosterCardProps {
  className?: string;
  config?: EventLandingConfig;
}

export const EventPosterCard: React.FC<EventPosterCardProps> = ({
  className = '',
  config,
}) => {
  const cfg = config ?? EVENT_LANDING_CONFIG;

  return (
    <div
      className={`w-full max-w-[360px] rounded-3xl overflow-hidden shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)] border border-amber-300/35 bg-[#0e1f38] ${className}`}
    >
      <img
        src={cfg.posterImageUrl}
        alt={`${cfg.eventTitlePrimary} ${cfg.eventTitleAccent} — ${cfg.tagline}`}
        className="w-full h-auto block object-cover"
      />
    </div>
  );
};
