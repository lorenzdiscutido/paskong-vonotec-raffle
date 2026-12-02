import React, { useState } from 'react';
import {
  ExternalLink,
  Flag,
  LogOut,
  Projector,
  QrCode,
  Radio,
  Users,
  Volume2,
} from 'lucide-react';
import { RegistrationKioskView } from './RegistrationKioskView';
import { GateScannerView } from './GateScannerView';
import { HostControllerView } from './HostControllerView';
import { isSupabaseConfigured } from '../utils/supabaseClient';
import { signOutAdmin } from '../utils/registrationService';
import { wishSound } from '../utils/soundEngine';

type AdminTab = 'stage' | 'attendees' | 'scanner' | 'remote';

interface AdminPortalProps {
  renderStage: () => React.ReactNode;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({ renderStage }) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('stage');
  const supabaseReady = isSupabaseConfigured();

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'stage', label: 'Raffle Stage', icon: Flag },
    { id: 'attendees', label: 'Attendees & Kiosk', icon: Users },
    { id: 'scanner', label: 'Gate Scanner', icon: QrCode },
    { id: 'remote', label: 'Host Remote', icon: Radio },
  ];

  return (
    <div className="h-dvh w-full flex flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Unified Organizer Navigation Bar */}
      <nav className="relative z-40 shrink-0 border-b border-slate-800/90 bg-slate-900/95 backdrop-blur-md px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-white/95 shadow-sm">
            <img src="/vonotec-logo.png" alt="Vonotec" className="h-4 w-auto object-contain" />
          </span>
          <span className="hidden md:inline font-display text-sm font-black tracking-wide text-white">
            Paskong Vonotec <span className="text-amber-300">Admin</span>
          </span>
        </div>

        {/* Primary Tabs */}
        <div className="flex flex-wrap items-center gap-1 bg-slate-950/80 p-1 rounded-xl border border-slate-800">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                  active
                    ? 'bg-amber-400 text-slate-950 shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* External Shortcuts & Sign Out */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            title="Test Stage Audio"
            onClick={() => wishSound.playCountdownTick(true)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-amber-200 inline-flex items-center gap-1 cursor-pointer transition"
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Test Audio</span>
          </button>
          <a
            href="?view=projector"
            target="_blank"
            rel="noreferrer"
            title="Open Clean Projector Window"
            className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-[11px] font-semibold text-sky-200 hidden sm:inline-flex items-center gap-1 transition"
          >
            <Projector className="w-3.5 h-3.5" />
            <span>Projector</span>
            <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href="/"
            target="_blank"
            rel="noreferrer"
            title="Open Public Guest Landing Page"
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200 hidden sm:inline-flex items-center gap-1 transition"
          >
            <span>Guest Page</span>
            <ExternalLink className="w-3 h-3" />
          </a>
          {supabaseReady && (
            <button
              type="button"
              onClick={() => void signOutAdmin()}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          )}
        </div>
      </nav>

      {/* Active Workspace */}
      <div className={activeTab === 'stage' ? 'relative flex-1 min-h-0 overflow-hidden' : 'hidden'}>
        {renderStage()}
      </div>
      {activeTab !== 'stage' && (
        <div className="relative flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden flex flex-col">
          {activeTab === 'attendees' && <RegistrationKioskView embedded />}
          {activeTab === 'scanner' && <GateScannerView embedded />}
          {activeTab === 'remote' && <HostControllerView embedded />}
        </div>
      )}
    </div>
  );
};
