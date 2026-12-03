import React from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  Search,
  Shirt,
  UserPlus,
} from 'lucide-react';
import { EVENT_LANDING_CONFIG, EventLandingConfig } from '../data/eventLanding';
import { AnimatedWinterBackdrop } from './AnimatedWinterBackdrop';
import { EventPosterCard } from './EventPosterCard';

interface GuestLandingPageProps {
  hasSavedPass: boolean;
  savedPassName?: string;
  registrationOpen?: boolean;
  eventConfig?: EventLandingConfig;
  onProceedToForm: () => void;
  onFindMyPass?: () => void;
}

export const GuestLandingPage: React.FC<GuestLandingPageProps> = ({
  hasSavedPass,
  savedPassName,
  registrationOpen = true,
  eventConfig,
  onProceedToForm,
  onFindMyPass,
}) => {
  const cfg = eventConfig ?? EVENT_LANDING_CONFIG;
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
    <div className="relative min-h-dvh w-full overflow-x-hidden bg-slate-950 text-slate-100 flex flex-col justify-between">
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
      <header className="relative z-10 max-w-6xl mx-auto w-full px-4 sm:px-10 pt-6 pb-3 flex items-center gap-3.5">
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
      <main className="relative z-10 max-w-6xl mx-auto w-full px-4 sm:px-10 py-8 sm:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-16 items-center">
        {/* Left Column */}
        <div className="lg:col-span-7 min-w-0 space-y-6">
          <div className="inline-flex items-center gap-2 text-xs font-bold tracking-[0.16em] uppercase text-amber-300">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            <span>{cfg.tagline}</span>
          </div>

          <h1 className="font-display text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight leading-[1.06] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.65)]">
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
          <div className="pt-2 space-y-3.5">
            <div className="flex flex-wrap items-center gap-3">
              {isClosedForNewGuests && onFindMyPass ? (
                <button
                  type="button"
                  onClick={onFindMyPass}
                  className="vonotec-festive-btn px-7 py-3 rounded-full font-display font-bold text-sm inline-flex items-center gap-2.5 cursor-pointer"
                >
                  <Search className="w-4 h-4 text-amber-200" />
                  <span>Already Registered? Find My Pass</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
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
                      <UserPlus className="w-4 h-4 text-amber-200" />
                      <span>{hasSavedPass ? 'View My Party Pass' : cfg.signInButtonLabel}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              )}

              {!registrationOpen && !hasSavedPass && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-200 bg-amber-950/75 border border-amber-400/40 px-3 py-1.5 rounded-full backdrop-blur-md">
                  <Lock className="w-3.5 h-3.5 text-amber-300" />
                  New Registration Paused
                </span>
              )}

              {hasSavedPass && savedPassName && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-200 bg-emerald-950/75 border border-emerald-400/40 px-3 py-1.5 rounded-full backdrop-blur-md">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                  Checked in as {savedPassName}
                </span>
              )}
            </div>

            {!hasSavedPass && !isClosedForNewGuests && onFindMyPass && (
              <div>
                <button
                  type="button"
                  onClick={onFindMyPass}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 hover:text-amber-200 cursor-pointer transition"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Already registered? Find My Pass</span>
                </button>
              </div>
            )}

            <p className="text-xs text-slate-300/85 leading-relaxed max-w-md">
              {isClosedForNewGuests
                ? 'Pre-registered guests: tap Find My Pass above to claim your QR pass. New self-registrations are paused — visit the Usher Desk if you are not on the list.'
                : cfg.signInInstruction}
            </p>
          </div>
        </div>

        {/* Right Column: Event Poster Card */}
        <div className="lg:col-span-5 flex justify-center lg:justify-end">
          <EventPosterCard config={cfg} />
        </div>
      </main>

      {/* 4-Card Event Details Strip */}
      <section className="relative z-10 max-w-6xl mx-auto w-full px-6 sm:px-10 pb-14">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
          {detailCards.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.label}
                className="bg-slate-900/80 border border-white/15 backdrop-blur-md rounded-2xl p-5 shadow-xl flex items-center gap-4"
              >
                <div className="w-10 h-10 rounded-full bg-[#d63f22]/25 border border-amber-300/35 flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-amber-300" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-bold tracking-[0.14em] uppercase text-amber-200/75">
                    {card.label}
                  </div>
                  <div className="text-sm font-bold text-white leading-snug">
                    {card.value}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Bottom Sponsors Footer */}
      <footer className="relative z-10 border-t border-white/10 bg-slate-950/70 backdrop-blur-md py-8 px-6 sm:px-10">
        <div className="max-w-6xl mx-auto flex flex-col items-center gap-4 text-center">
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
