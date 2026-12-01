import React from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  LogIn,
  MapPin,
  Shirt,
} from 'lucide-react';
import { EVENT_LANDING_CONFIG } from '../data/eventLanding';
import { AnimatedWinterBackdrop } from './AnimatedWinterBackdrop';

interface GuestLandingPageProps {
  hasSavedPass: boolean;
  savedPassName?: string;
  registrationOpen?: boolean;
  onProceedToForm: () => void;
}

export const GuestLandingPage: React.FC<GuestLandingPageProps> = ({
  hasSavedPass,
  savedPassName,
  registrationOpen = true,
  onProceedToForm,
}) => {
  const cfg = EVENT_LANDING_CONFIG;
  const isClosedForNewGuests = !registrationOpen && !hasSavedPass;

  const detailCards = [
    {
      icon: Calendar,
      label: 'WHEN',
      value: `${cfg.dateLabel} · ${cfg.dayOfWeek}`,
    },
    {
      icon: MapPin,
      label: 'VENUE',
      value: cfg.venue,
    },
    {
      icon: Clock,
      label: 'START TIME',
      value: cfg.startTime,
    },
    {
      icon: Shirt,
      label: 'DRESS CODE',
      value: cfg.dressCode,
    },
  ];

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden touch-pan-y bg-slate-950 text-slate-100 flex flex-col justify-between">
      <AnimatedWinterBackdrop theme="christmas" />

      {/* Top Festive Diagonal Stripe */}
      <div
        className="relative z-10 h-1.5 w-full shrink-0"
        style={{
          background:
            'repeating-linear-gradient(-45deg, #18355e 0px, #18355e 12px, #d63f22 12px, #d63f22 24px, #f59e0b 24px, #f59e0b 30px)',
        }}
      />

      {/* Header Bar */}
      <header className="relative z-10 max-w-5xl mx-auto w-full px-5 pt-5 pb-2 flex items-center gap-3">
        <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-white/95 shadow-sm shrink-0">
          <img
            src={cfg.logoUrl}
            alt="Vonotec"
            className="h-5 w-auto object-contain"
          />
        </span>
        <div className="leading-tight">
          <div className="font-display text-sm sm:text-base font-black tracking-wide text-white">
            {cfg.brandHeaderTitle}{' '}
            <span className="text-amber-300">{cfg.brandHeaderYear}</span>
          </div>
          <div className="text-[10px] font-bold tracking-[0.18em] text-slate-300 uppercase">
            {cfg.brandHeaderSubtitle}
          </div>
        </div>
      </header>

      {/* Main 2-Column Hero */}
      <main className="relative z-10 max-w-5xl mx-auto w-full px-5 py-8 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        {/* Left Column */}
        <div className="lg:col-span-7 space-y-5">
          <div className="inline-flex items-center gap-2 text-xs font-bold tracking-[0.16em] uppercase text-amber-300">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            <span>{cfg.tagline}</span>
          </div>

          <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight leading-[1.04] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.65)]">
            {cfg.eventTitlePrimary}{' '}
            <span className="text-amber-300 block sm:inline">{cfg.eventTitleAccent}</span>
          </h1>

          <p className="text-sm sm:text-base text-slate-200/90 leading-relaxed max-w-lg">
            {cfg.shortDescription}
          </p>

          {/* Quick Pill Row */}
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-slate-900/75 border border-white/15 backdrop-blur-md text-xs font-semibold text-slate-100 shadow-sm">
              <Calendar className="w-3.5 h-3.5 text-amber-300" />
              {cfg.dateLabel}
            </span>
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-slate-900/75 border border-white/15 backdrop-blur-md text-xs font-semibold text-slate-100 shadow-sm">
              <MapPin className="w-3.5 h-3.5 text-amber-300" />
              {cfg.venue}
            </span>
          </div>

          {/* Primary Sign-In CTA + Instruction */}
          <div className="pt-1 space-y-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isClosedForNewGuests}
                onClick={onProceedToForm}
                className={
                  isClosedForNewGuests
                    ? 'bg-slate-800/80 text-slate-400 border border-slate-700 px-7 py-3 rounded-full font-semibold text-sm inline-flex items-center gap-2.5 cursor-not-allowed'
                    : 'vonotec-festive-btn px-7 py-3 rounded-full font-display font-bold text-sm inline-flex items-center gap-2.5 cursor-pointer'
                }
              >
                {isClosedForNewGuests ? (
                  <>
                    <Lock className="w-4 h-4 text-slate-400" />
                    <span>Registration Closed</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-4 h-4 text-amber-200" />
                    <span>{hasSavedPass ? 'View My Party Pass' : cfg.signInButtonLabel}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              {!registrationOpen && !hasSavedPass && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-200 bg-amber-950/75 border border-amber-400/40 px-3 py-1.5 rounded-full backdrop-blur-md">
                  <Lock className="w-3.5 h-3.5 text-amber-300" />
                  Paused by Event Host
                </span>
              )}

              {hasSavedPass && savedPassName && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-200 bg-emerald-950/75 border border-emerald-400/40 px-3 py-1.5 rounded-full backdrop-blur-md">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                  Checked in as {savedPassName}
                </span>
              )}
            </div>

            <p className="text-xs text-slate-300/85 leading-relaxed max-w-md">
              {isClosedForNewGuests
                ? 'Public check-in is currently paused by the event host. Guests with an existing pass or needing assistance may visit the Usher Desk.'
                : cfg.signInInstruction}
            </p>
          </div>
        </div>

        {/* Right Column: Event Poster Card */}
        <div className="lg:col-span-5 flex justify-center lg:justify-end">
          <div className="w-full max-w-[330px] aspect-[4/5] rounded-3xl overflow-hidden shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)] relative bg-[#0e1f38] border border-amber-300/35 flex flex-col justify-between p-6 text-white">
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
        </div>
      </main>

      {/* 4-Card Event Details Strip */}
      <section className="relative z-10 max-w-5xl mx-auto w-full px-5 pb-10">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {detailCards.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.label}
                className="bg-slate-900/80 border border-white/15 backdrop-blur-md rounded-2xl p-4 shadow-xl flex items-center gap-3.5"
              >
                <div className="w-10 h-10 rounded-full bg-[#d63f22]/25 border border-amber-300/35 flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-amber-300" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-bold tracking-[0.14em] uppercase text-amber-200/75">
                    {card.label}
                  </div>
                  <div className="text-xs sm:text-sm font-bold text-white truncate">
                    {card.value}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Bottom Sponsors Footer */}
      <footer className="relative z-10 border-t border-white/10 bg-slate-950/70 backdrop-blur-md py-6 px-5">
        <div className="max-w-5xl mx-auto flex flex-col items-center gap-3.5 text-center">
          <div className="text-[10px] font-bold tracking-[0.2em] uppercase text-amber-200/70">
            Sponsors &amp; Partners
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6">
            {cfg.sponsors.map((sponsor) => (
              <div
                key={sponsor.id}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900/85 border border-white/15 shadow-sm"
              >
                {sponsor.logoUrl ? (
                  <img
                    src={sponsor.logoUrl}
                    alt={sponsor.name}
                    className="h-7 w-7 rounded-full object-contain"
                  />
                ) : (
                  <span
                    className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shadow-xs ${sponsor.accentBg} ${sponsor.accentText}`}
                  >
                    {sponsor.monogram}
                  </span>
                )}
                <span className="text-xs font-semibold text-slate-100">{sponsor.name}</span>
              </div>
            ))}
          </div>

          <p className="text-xs text-slate-400">{cfg.footerPartnershipNote}</p>
        </div>
      </footer>
    </div>
  );
};
