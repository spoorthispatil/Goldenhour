import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, KeyRound, Loader2, Mail } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Brand } from '../components/layout/Brand';
import { api, describeApiError } from '../lib/api';

function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-canvas px-5 py-8 sm:px-10">
      <div className="mx-auto flex w-full max-w-[460px] flex-1 flex-col justify-center">
        <Link
          to="/login"
          className="mb-6 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-500 transition hover:text-brand-600"
        >
          <ArrowLeft size={14} /> Back to sign in
        </Link>
        <div className="rounded-2xl border border-ink-200 bg-white p-6 shadow-sm sm:p-8">
          <Brand subtitle="Account access" />
          <h1 className="mt-5 text-[23px] font-bold tracking-tight text-ink-900">{title}</h1>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-500">{description}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [devToken, setDevToken] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setDevToken(null);
    if (identifier.trim().length < 3) {
      setError('Enter your username or email address.');
      return;
    }
    setSubmitting(true);
    try {
      const response = await api.post<{
        message: string;
        delivery: { status: string; detail: string | null; devToken?: string } | null;
      }>('/auth/forgot-password', { identifier: identifier.trim() });
      setNotice(response.data.message);
      if (response.data.delivery?.devToken) {
        setDevToken(response.data.delivery.devToken);
      }
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthCard
      title="Reset your password"
      description="Enter the username or email on your account. If it exists, a one-hour reset link is prepared."
    >
      <form onSubmit={(event) => void submit(event)} className="mt-5 space-y-4">
        <div>
          <label htmlFor="identifier" className="label">
            Username or email
          </label>
          <div className="relative">
            <Mail
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
            />
            <input
              id="identifier"
              className="input !pl-9"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder="your.username"
            />
          </div>
        </div>
        {error ? (
          <p className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
            <AlertCircle size={15} className="mt-0.5 shrink-0" /> {error}
          </p>
        ) : null}
        {notice ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12px] text-emerald-800">
            <p className="flex gap-2">
              <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> {notice}
            </p>
            {devToken ? (
              <div className="mt-2 rounded-lg bg-white/70 px-2.5 py-2">
                <p className="text-[10.5px] font-semibold uppercase tracking-wide text-emerald-800">
                  Email is not configured - development link
                </p>
                <Link
                  to={`/reset-password?token=${devToken}`}
                  className="mt-1 inline-block break-all font-mono text-[10.5px] text-brand-700 underline"
                >
                  Open the reset page with this token
                </Link>
              </div>
            ) : null}
          </div>
        ) : null}
        <button type="submit" className="btn-primary w-full" disabled={submitting}>
          {submitting ? (
            <>
              <Loader2 size={15} className="animate-spin" /> Preparing…
            </>
          ) : (
            <>
              Send reset link <ArrowRight size={15} />
            </>
          )}
        </button>
      </form>
    </AuthCard>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const [token, setToken] = useState(params.get('token') ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('The new password must be at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await api.post('/auth/reset-password', { token: token.trim(), newPassword: password });
      setDone(true);
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthCard
      title="Choose a new password"
      description="Paste the token from the reset email (or the development link) and choose a password of at least 8 characters."
    >
      {done ? (
        <div className="mt-5 space-y-4">
          <p className="flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-[12px] text-emerald-800">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> Password reset. You can sign
            in with the new password now.
          </p>
          <Link to="/login" className="btn-primary w-full">
            Go to sign in <ArrowRight size={15} />
          </Link>
        </div>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="mt-5 space-y-4">
          <div>
            <label htmlFor="resetToken" className="label">
              Reset token
            </label>
            <input
              id="resetToken"
              className="input font-mono text-[11px]"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="64-character token"
            />
          </div>
          <div>
            <label htmlFor="resetPassword" className="label">
              New password
            </label>
            <div className="relative">
              <KeyRound
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
              />
              <input
                id="resetPassword"
                type="password"
                autoComplete="new-password"
                className="input !pl-9"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
          </div>
          <div>
            <label htmlFor="resetConfirm" className="label">
              Confirm password
            </label>
            <input
              id="resetConfirm"
              type="password"
              autoComplete="new-password"
              className="input"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          </div>
          {error ? (
            <p className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
              <AlertCircle size={15} className="mt-0.5 shrink-0" /> {error}
            </p>
          ) : null}
          <button type="submit" className="btn-primary w-full" disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Resetting…
              </>
            ) : (
              <>
                Reset password <ArrowRight size={15} />
              </>
            )}
          </button>
        </form>
      )}
    </AuthCard>
  );
}
