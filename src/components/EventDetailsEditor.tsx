import React, { useState } from 'react';
import { Calendar, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { EVENT_LANDING_CONFIG, EventLandingConfig, SponsorItem } from '../data/eventLanding';
import { saveEventLandingConfig } from '../utils/registrationService';

interface EventDetailsEditorProps {
  config: EventLandingConfig;
  onSaved: (next: EventLandingConfig) => void;
  onClose: () => void;
}

const SPONSOR_ACCENT_PRESETS: Array<{ label: string; bg: string; text: string }> = [
  { label: 'Navy & Gold', bg: 'bg-[#18355e]', text: 'text-amber-300' },
  { label: 'Festive Red', bg: 'bg-[#d63f22]', text: 'text-white' },
  { label: 'Amber Gold', bg: 'bg-amber-500', text: 'text-slate-950' },
  { label: 'Emerald', bg: 'bg-emerald-600', text: 'text-white' },
];

export const EventDetailsEditor: React.FC<EventDetailsEditorProps> = ({
  config,
  onSaved,
  onClose,
}) => {
  const [draft, setDraft] = useState<EventLandingConfig>(() => ({
    ...config,
    sponsors: config.sponsors.map((s) => ({ ...s })),
  }));
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const updateField = <K extends keyof EventLandingConfig>(
    key: K,
    value: EventLandingConfig[K]
  ) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const updateSponsor = (idx: number, patch: Partial<SponsorItem>) => {
    setDraft((prev) => ({
      ...prev,
      sponsors: prev.sponsors.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  };

  const addSponsor = () => {
    setDraft((prev) => ({
      ...prev,
      sponsors: [
        ...prev.sponsors,
        {
          id: `sponsor-${Date.now()}`,
          name: `Sponsor Partner ${prev.sponsors.length + 1}`,
          monogram: `S${prev.sponsors.length + 1}`,
          accentBg: 'bg-[#18355e]',
          accentText: 'text-amber-300',
        },
      ],
    }));
  };

  const removeSponsor = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      sponsors: prev.sponsors.filter((_, i) => i !== idx),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    const res = await saveEventLandingConfig(draft);
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Failed to save event details.');
      return;
    }
    onSaved(res.config);
    onClose();
  };

  const inputClass =
    'w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400';
  const labelClass = 'block text-[11px] font-bold uppercase tracking-wider text-slate-300 mb-1';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-details-modal-title"
    >
      <form
        onSubmit={handleSave}
        className="w-full max-w-3xl max-h-[90dvh] flex flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Calendar className="w-5 h-5 text-amber-300" />
            <div>
              <h2 id="event-details-modal-title" className="font-display text-base font-bold text-white">
                Edit Event Details
              </h2>
              <p className="text-[11px] text-slate-400">
                Updates live on the guest landing page &amp; party passes
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            aria-label="Close event details editor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-6">
          {errorMsg && (
            <div className="rounded-xl bg-rose-950/70 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-widest text-amber-300">
              Schedule &amp; Venue
            </h3>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Date Label</label>
                <input
                  type="text"
                  required
                  value={draft.dateLabel}
                  onChange={(e) => updateField('dateLabel', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Day of Week</label>
                <input
                  type="text"
                  required
                  value={draft.dayOfWeek}
                  onChange={(e) => updateField('dayOfWeek', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Start Time</label>
                <input
                  type="text"
                  required
                  value={draft.startTime}
                  onChange={(e) => updateField('startTime', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Venue</label>
                <input
                  type="text"
                  required
                  value={draft.venue}
                  onChange={(e) => updateField('venue', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelClass}>Dress Code</label>
                <input
                  type="text"
                  required
                  value={draft.dressCode}
                  onChange={(e) => updateField('dressCode', e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-widest text-amber-300">
              Title, Copy &amp; Registration CTA
            </h3>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Event Title (Primary)</label>
                <input
                  type="text"
                  required
                  value={draft.eventTitlePrimary}
                  onChange={(e) => updateField('eventTitlePrimary', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Event Title (Accent / Year)</label>
                <input
                  type="text"
                  required
                  value={draft.eventTitleAccent}
                  onChange={(e) => updateField('eventTitleAccent', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelClass}>Tagline</label>
                <input
                  type="text"
                  required
                  value={draft.tagline}
                  onChange={(e) => updateField('tagline', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelClass}>Short Description</label>
                <textarea
                  rows={2}
                  required
                  value={draft.shortDescription}
                  onChange={(e) => updateField('shortDescription', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Register Button Label</label>
                <input
                  type="text"
                  required
                  value={draft.signInButtonLabel}
                  onChange={(e) => updateField('signInButtonLabel', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Footer Partnership Note</label>
                <input
                  type="text"
                  required
                  value={draft.footerPartnershipNote}
                  onChange={(e) => updateField('footerPartnershipNote', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelClass}>Sign-In Instruction</label>
                <textarea
                  rows={2}
                  required
                  value={draft.signInInstruction}
                  onChange={(e) => updateField('signInInstruction', e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-widest text-amber-300">
              Header Branding &amp; Images
            </h3>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className={labelClass}>Header Title</label>
                <input
                  type="text"
                  required
                  value={draft.brandHeaderTitle}
                  onChange={(e) => updateField('brandHeaderTitle', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Header Year</label>
                <input
                  type="text"
                  required
                  value={draft.brandHeaderYear}
                  onChange={(e) => updateField('brandHeaderYear', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Header Subtitle</label>
                <input
                  type="text"
                  required
                  value={draft.brandHeaderSubtitle}
                  onChange={(e) => updateField('brandHeaderSubtitle', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Logo URL</label>
                <input
                  type="text"
                  required
                  value={draft.logoUrl}
                  onChange={(e) => updateField('logoUrl', e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelClass}>Poster Image URL</label>
                <input
                  type="text"
                  required
                  value={draft.posterImageUrl}
                  onChange={(e) => updateField('posterImageUrl', e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-widest text-amber-300">
                Sponsors ({draft.sponsors.length})
              </h3>
              <button
                type="button"
                onClick={addSponsor}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] font-semibold text-amber-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Sponsor</span>
              </button>
            </div>

            {draft.sponsors.length === 0 ? (
              <p className="text-xs text-slate-400 italic">No sponsors configured.</p>
            ) : (
              <div className="space-y-2.5">
                {draft.sponsors.map((sp, idx) => (
                  <div
                    key={sp.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 grid sm:grid-cols-12 gap-2.5 items-end"
                  >
                    <div className="sm:col-span-4">
                      <label className={labelClass}>Name</label>
                      <input
                        type="text"
                        required
                        value={sp.name}
                        onChange={(e) => updateSponsor(idx, { name: e.target.value })}
                        className={inputClass}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelClass}>Monogram</label>
                      <input
                        type="text"
                        maxLength={4}
                        value={sp.monogram}
                        onChange={(e) => updateSponsor(idx, { monogram: e.target.value })}
                        className={inputClass}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className={labelClass}>Logo URL (Opt)</label>
                      <input
                        type="text"
                        value={sp.logoUrl ?? ''}
                        placeholder="https://..."
                        onChange={(e) =>
                          updateSponsor(idx, { logoUrl: e.target.value || undefined })
                        }
                        className={inputClass}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelClass}>Badge Style</label>
                      <select
                        value={
                          SPONSOR_ACCENT_PRESETS.find((p) => p.bg === sp.accentBg)?.label ??
                          'Navy & Gold'
                        }
                        onChange={(e) => {
                          const preset = SPONSOR_ACCENT_PRESETS.find(
                            (p) => p.label === e.target.value
                          );
                          if (preset) {
                            updateSponsor(idx, {
                              accentBg: preset.bg,
                              accentText: preset.text,
                            });
                          }
                        }}
                        className={inputClass}
                      >
                        {SPONSOR_ACCENT_PRESETS.map((p) => (
                          <option key={p.label} value={p.label}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => removeSponsor(idx)}
                        title="Remove sponsor"
                        className="p-2 rounded-lg text-rose-300 hover:bg-rose-950/70 border border-rose-500/30 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900/90 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() =>
              setDraft({
                ...EVENT_LANDING_CONFIG,
                sponsors: EVENT_LANDING_CONFIG.sponsors.map((s) => ({ ...s })),
              })
            }
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset to Defaults</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save Event Details'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
