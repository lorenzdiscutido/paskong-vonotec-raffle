import React, { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AlertCircle, ArrowLeft, Lock, LogIn } from 'lucide-react';
import { AnimatedWinterBackdrop } from './AnimatedWinterBackdrop';
import { getSupabaseClient } from '../utils/supabaseClient';
import { checkIsAdmin, signOutAdmin } from '../utils/registrationService';

interface AdminAuthGateProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export const AdminAuthGate: React.FC<AdminAuthGateProps> = ({ title, subtitle, children }) => {
  const client = getSupabaseClient();
  const [checking, setChecking] = useState<boolean>(Boolean(client));
  const [authorized, setAuthorized] = useState<boolean>(!client);
  const authorizedRef = useRef(authorized);
  useEffect(() => {
    authorizedRef.current = authorized;
  }, [authorized]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!client) return;
    let active = true;
    const deferredTimers: number[] = [];

    const verifySession = async (sessionOverride?: Session | null) => {
      setChecking(true);
      let timeoutId: number | undefined;
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(() => {
            reject(new Error('Verification timed out. Check your connection and try again.'));
          }, 10000);
        });

        const session =
          sessionOverride !== undefined
            ? sessionOverride
            : (await Promise.race([client.auth.getSession(), timeoutPromise])).data.session;

        if (!active) return;

        if (!session) {
          setAuthorized(false);
          return;
        }

        const ok = await Promise.race([checkIsAdmin(), timeoutPromise]);
        if (!active) return;

        if (ok) {
          setAuthorized(true);
          setErrorMsg(null);
        } else {
          await signOutAdmin();
          if (!active) return;
          setAuthorized(false);
          setErrorMsg('This account is not authorized as an event admin. Contact the organizer.');
        }
      } catch (err) {
        console.warn('[auth] Session verification failed:', err);
        if (active) {
          setAuthorized(false);
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Could not verify organizer session. Please sign in again.'
          );
        }
      } finally {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        if (active) {
          setChecking(false);
          setSubmitting(false);
        }
      }
    };

    void verifySession();

    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (!session) {
        setAuthorized(false);
        setChecking(false);
        setSubmitting(false);
        return;
      }
      if (event === 'TOKEN_REFRESHED' && authorizedRef.current) {
        return;
      }
      const timerId = window.setTimeout(() => {
        if (active) {
          void verifySession(session);
        }
      }, 0);
      deferredTimers.push(timerId);
    });

    return () => {
      active = false;
      for (const id of deferredTimers) {
        window.clearTimeout(id);
      }
      subscription.unsubscribe();
    };
  }, [client]);

  if (authorized) {
    return <>{children}</>;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setErrorMsg(null);
    setSubmitting(true);

    try {
      const { error } = await client.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        setSubmitting(false);
        setErrorMsg(error.message || 'Invalid email or password.');
      }
    } catch (err) {
      setSubmitting(false);
      setErrorMsg(err instanceof Error ? err.message : 'Network error while signing in.');
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden touch-pan-y bg-slate-950 text-slate-100 flex items-center justify-center px-5 py-10">
      <AnimatedWinterBackdrop theme="christmas" />

      <div className="relative z-10 w-full max-w-md space-y-5">
        <div className="flex justify-start">
          <a
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-amber-200 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Event Page</span>
          </a>
        </div>

        <div className="rounded-2xl border border-slate-700/80 bg-slate-900/90 p-7 sm:p-8 shadow-2xl backdrop-blur-xl space-y-6">
          <div className="text-center space-y-2.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/95 shadow-sm mx-auto">
              <img src="/vonotec-logo.png" alt="Vonotec" className="h-4 w-auto object-contain" />
            </div>
            <div className="mx-auto w-11 h-11 rounded-full bg-amber-400/15 border border-amber-300/35 flex items-center justify-center">
              <Lock className="w-5 h-5 text-amber-300" />
            </div>
            <h1 className="font-display text-2xl font-bold text-white">{title}</h1>
            {subtitle && <p className="text-xs text-slate-300 leading-relaxed">{subtitle}</p>}
          </div>

          {checking ? (
            <div className="py-6 text-center text-xs text-slate-300">
              Verifying organizer session...
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-email"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-300"
                >
                  Admin Email
                </label>
                <input
                  id="admin-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@vonotec.com"
                  autoComplete="email"
                  className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="admin-password"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-300"
                >
                  Password
                </label>
                <input
                  id="admin-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                  className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              {errorMsg && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-xs text-rose-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="vonotec-festive-btn w-full py-3.5 rounded-xl font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <LogIn className="w-4 h-4" />
                <span>{submitting ? 'Signing In...' : 'Sign In as Organizer'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
