import React from 'react';
import { EVENT_LANDING_CONFIG } from '../data/eventLanding';

interface EventPosterCardProps {
  className?: string;
}

export const EventPosterCard: React.FC<EventPosterCardProps> = ({ className = '' }) => {
  const cfg = EVENT_LANDING_CONFIG;

  return (
    <div
      className={`w-full max-w-[350px] aspect-[4/5] rounded-3xl overflow-hidden shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)] relative bg-[#0e1f38] border border-amber-300/35 flex flex-col justify-between p-7 sm:p-8 text-white ${className}`}
    >
      <img
        src={cfg.posterImageUrl}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 w-full h-full object-cover opacity-35"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-br from-[#18355e]/90 via-[#0e1f38]/80 to-[#d63f22]/65"
      />

      {/* Top Logo Pill */}
      <div className="relative z-10 flex justify-between items-start">
        <span className="inline-flex items-center px-3 py-1.5 rounded-full bg-white/95 shadow-sm">
          <img
            src={cfg.logoUrl}
            alt="Vonotec"
            className="h-5 w-auto object-contain"
          />
        </span>
      </div>

      {/* Center Event Title */}
      <div className="relative z-10 space-y-2.5">
        <p className="text-[11px] font-bold tracking-[0.2em] uppercase text-amber-300">
          {cfg.tagline}
        </p>
        <div className="font-display text-3xl font-black tracking-tight leading-none text-white">
          {cfg.eventTitlePrimary}
          <span className="block text-amber-300 mt-1">{cfg.eventTitleAccent}</span>
        </div>
        <div className="w-12 h-1 rounded-full bg-amber-400" />
      </div>

      {/* Bottom Event Metadata */}
      <div className="relative z-10 border-t border-white/20 pt-3.5 space-y-1 text-[11px] font-semibold tracking-wider uppercase text-slate-200">
        <div>
          {cfg.dateLabel} · {cfg.dayOfWeek}
        </div>
        <div className="text-amber-200">
          {cfg.startTime} · {cfg.venue}
        </div>
      </div>
    </div>
  );
};
