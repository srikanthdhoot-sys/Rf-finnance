import React, { useState } from 'react';
import { Cloud, Lock, Smartphone, Building2, CheckCircle2, AlertCircle } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase.ts';

export const CloudSignInScreen: React.FC = () => {
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    if (signingIn) return;
    setSigningIn(true);
    setErrorMsg(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setErrorMsg('Sign-in popup was closed. Please click Sign in with Google to continue.');
      } else if (code === 'auth/popup-blocked') {
        setErrorMsg('Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.');
      } else if (code === 'auth/unauthorized-domain') {
        setErrorMsg('This domain is not authorized for Google Sign-In yet. Add this URL in Firebase Console → Authentication → Settings → Authorized domains.');
      } else if (code === 'auth/internal-error') {
        setErrorMsg('Google Sign-In cannot open inside an embedded or sandboxed preview. Please open the live HTTPS link directly in Chrome or Safari on your phone or computer.');
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Could not complete Google Sign-In. Please check your connection and try again.',
        );
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex flex-col justify-center px-4 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* Left on desktop, below sign-in on mobile: Brand & Cloud Benefits */}
        <div className="order-2 lg:order-1 lg:col-span-7 bg-slate-900 text-white p-6 sm:p-10 flex flex-col justify-between space-y-6 sm:space-y-8">
          <div>
            <div className="hidden lg:flex items-center gap-3">
              <img
                src="/pwa-192x192.png"
                alt="Rameshwari Financiers"
                className="h-11 w-11 rounded-xl border border-white/15"
              />
              <div>
                <div className="font-display text-base font-bold tracking-tight text-white">
                  RAMESHWARI FINANCIERS
                </div>
                <div className="text-xs text-emerald-300">
                  3-Wheeler Auto Finance Ledger · Cloud Edition
                </div>
              </div>
            </div>

            <h1 className="lg:mt-7 text-xl sm:text-3xl font-bold tracking-tight leading-snug text-white">
              Your private 3-wheeler finance book, synced across phone &amp; desktop.
            </h1>
            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              Sign in with your Google account to open your own isolated finance workspace. Manage
              3-wheeler loans, collect EMIs, print NOCs &amp; statements, scan paper registers, and
              export CA/Tax reports with live cloud backup.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/10">
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <div className="text-xs font-semibold text-white">100% Private Per Account</div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Every financier who signs in gets their own separate database — zero shared data.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <div className="text-xs font-semibold text-white">Instant Multi-Device Sync</div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Post an EMI on your phone and see it immediately on your office computer.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <div className="text-xs font-semibold text-white">Custom Business &amp; 3 Firms</div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Customize your own business name, UPI ID, and 3 lending firm names anytime.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <div className="text-xs font-semibold text-white">Permanent Cloud Storage</div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Loans, EMI receipts, cashbook, and KYC photos stay saved permanently.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right on desktop, FIRST on mobile: Sign-In Action Card */}
        <div className="order-1 lg:order-2 lg:col-span-5 p-6 sm:p-10 flex flex-col justify-center">
          <div className="space-y-5 sm:space-y-6">
            <div className="flex lg:hidden items-center gap-3 pb-4 border-b border-slate-100">
              <img
                src="/pwa-192x192.png"
                alt="Rameshwari Financiers"
                className="h-10 w-10 rounded-xl border border-slate-200"
              />
              <div>
                <div className="font-display text-sm font-bold tracking-tight text-slate-900">
                  RAMESHWARI FINANCIERS
                </div>
                <div className="text-[11px] font-medium text-[#0d6e5d]">
                  3-Wheeler Auto Finance · Cloud Edition
                </div>
              </div>
            </div>
            <div>
              <span className="font-mono text-xs font-semibold text-[#0d6e5d]">
                CLOUD WORKSPACE SIGN-IN
              </span>
              <h2 className="mt-1.5 text-xl font-bold text-slate-900">Open Your Finance Book</h2>
              <p className="mt-1.5 text-xs text-slate-500 leading-relaxed">
                Use your Google account to create or access your private cloud ledger. First-time
                users start with a clean empty workspace ready for their own customers.
              </p>
            </div>

            {errorMsg && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={signingIn}
              className="flex w-full min-h-[48px] items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-900 shadow-xs transition-colors hover:bg-slate-50 active:scale-[0.99] disabled:opacity-60"
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                />
                <path
                  fill="#34A853"
                  d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.615 24 12.255 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                />
                <path
                  fill="#EA4335"
                  d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.64 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                />
              </svg>
              <span>{signingIn ? 'Signing in with Google...' : 'Continue with Google'}</span>
            </button>

            <ul className="space-y-2 border-t border-slate-100 pt-5 text-xs text-slate-600">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0d6e5d]" />
                Simple Interest 3-Wheeler EMI &amp; Overdue Tracker
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0d6e5d]" />
                WhatsApp Receipts, Form-35 NOC &amp; CA Tax Excel
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0d6e5d]" />
                Share this same link with other financiers safely
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
