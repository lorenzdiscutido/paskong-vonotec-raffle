export const PROJECT_GROUPS = [
  'Project Alpha',
  'Project Beta',
  'Project Gamma',
  'Project Delta',
  'Head Office / Admin',
  'Other / Walk-in',
] as const;

export interface SponsorItem {
  id: string;
  name: string;
  logoUrl?: string;
  monogram: string;
  accentBg: string;
  accentText: string;
}

export interface EventLandingConfig {
  logoUrl: string;
  brandHeaderTitle: string;
  brandHeaderYear: string;
  brandHeaderSubtitle: string;
  tagline: string;
  eventTitlePrimary: string;
  eventTitleAccent: string;
  shortDescription: string;
  dateLabel: string;
  dayOfWeek: string;
  startTime: string;
  venue: string;
  dressCode: string;
  signInButtonLabel: string;
  signInInstruction: string;
  posterImageUrl: string;
  sponsors: SponsorItem[];
  footerPartnershipNote: string;
}

export const EVENT_LANDING_CONFIG: EventLandingConfig = {
  logoUrl: '/vonotec-logo.png',
  brandHeaderTitle: 'PASKONG VONOTEC',
  brandHeaderYear: '2026',
  brandHeaderSubtitle: 'CHRISTMAS PARTY · CHECK-IN',
  tagline: 'Standing Tall Together: A Christmas of Gratitude',
  eventTitlePrimary: 'PASKONG VONOTEC',
  eventTitleAccent: '2026',
  shortDescription:
    'Welcome to Vonotec’s annual Christmas celebration — register below to confirm your attendance and claim your official digital party pass.',
  dateLabel: 'December 18, 2026',
  dayOfWeek: 'Friday',
  startTime: '6:00 PM',
  venue: 'Grand Ballroom · Venue TBA',
  dressCode: 'Smart Festive · Red, Gold, or Navy',
  signInButtonLabel: 'Register',
  signInInstruction:
    'Attendees: tap Register above to register your attendance and get your digital pass. Guests without a phone may check in at the Usher Desk.',
  posterImageUrl: '/paskong-vonotec-poster.jpg',
  sponsors: [
    {
      id: 'sponsor-1',
      name: 'Sponsor Partner 1',
      monogram: 'S1',
      accentBg: 'bg-[#18355e]',
      accentText: 'text-amber-300',
    },
    {
      id: 'sponsor-2',
      name: 'Sponsor Partner 2',
      monogram: 'S2',
      accentBg: 'bg-[#d63f22]',
      accentText: 'text-white',
    },
    {
      id: 'sponsor-3',
      name: 'Sponsor Partner 3',
      monogram: 'S3',
      accentBg: 'bg-amber-500',
      accentText: 'text-slate-950',
    },
  ],
  footerPartnershipNote: 'Paskong Vonotec 2026 · In partnership with our valued event sponsors',
};
