import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, Clock3, Loader2, Mail, Siren, XCircle } from 'lucide-react';
import { api, describeApiError } from '../lib/api';
import { SeverityBadge } from '../components/ui/Badges';
import type { Severity } from '../lib/types';

interface OfferDetails {
  hospitalName: string;
  requestId: string;
  severity: Severity;
  patientName: string;
  patientAge: number;
  ambulanceRegNo: string;
  bedType: string;
  expiresAt: string | null;
  state: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'CLOSED';
  canDecide: boolean;
}

/**
 * Opened from the alert email or SMS on whatever phone is at hand, so the
 * hospital can answer without signing in on a laptop. The signed token in the
 * URL is the authorisation and names this one offer.
 */
export function OfferLinkPage() {
  const { token = '' } = useParams();
  const [offer, setOffer] = useState<OfferDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState<'ACCEPT' | 'DECLINE' | ''>('');
  const [result, setResult] = useState<{ status: string; message: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    void (async () => {
      try {
        const response = await api.get<OfferDetails>(`/offers/${token}`);
        setOffer(response.data);
      } catch (err) {
        setError(describeApiError(err));
      }
    })();
  }, [token]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const decide = async (action: 'ACCEPT' | 'DECLINE') => {
    setWorking(action);
    setError(null);
    try {
      const response = await api.post<{ status: string; message: string }>(
        `/offers/${token}/decision`,
        { action },
      );
      setResult({ status: response.data.status, message: response.data.message });
      setOffer((current) =>
        current
          ? { ...current, state: action === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED', canDecide: false }
          : current,
      );
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setWorking('');
    }
  };

  const secondsLeft = offer?.expiresAt
    ? Math.max(0, Math.round((new Date(offer.expiresAt).getTime() - now) / 1000))
    : null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-lg rounded-2xl border border-ink-200/70 bg-white p-6 shadow-sm">
        <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.12em] text-brand-600">
          <Siren size={14} /> GoldenHour emergency offer
        </p>

        {!offer && !error ? (
          <p className="mt-4 flex items-center gap-2 text-[13px] text-ink-500">
            <Loader2 size={15} className="animate-spin" /> Loading the offer…
          </p>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-[12.5px] text-red-700">
            {error}
            <p className="mt-2 text-[11.5px] text-red-600/80">
              Sign in and open the hospital dashboard to answer this offer instead.
            </p>
            <Link to="/login" className="mt-2 inline-block text-[12px] font-semibold text-brand-600 hover:underline">
              Open GoldenHour
            </Link>
          </div>
        ) : null}

        {offer ? (
          <div className="mt-4 space-y-4">
            <div>
              <h1 className="text-[20px] font-bold text-ink-900">
                {offer.hospitalName}
              </h1>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-600">
                <span className="font-semibold text-ink-900">{offer.requestId}</span>
                <SeverityBadge severity={offer.severity} />
                <span>
                  {offer.patientName}, {offer.patientAge} years
                </span>
              </p>
            </div>

            <dl className="grid gap-2 rounded-xl border border-ink-200/70 bg-canvas/40 px-3.5 py-3 text-[12px] text-ink-700 sm:grid-cols-2">
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-400">
                  Ambulance
                </dt>
                <dd className="font-semibold">{offer.ambulanceRegNo}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-400">
                  Bed reserved
                </dt>
                <dd className="font-semibold">{offer.bedType}</dd>
              </div>
            </dl>

            {secondsLeft !== null && offer.state === 'PENDING' ? (
              <p
                className={`flex items-center gap-1.5 text-[12px] font-semibold tabular-nums ${
                  secondsLeft <= 60 ? 'text-red-700' : 'text-amber-700'
                }`}
              >
                <Clock3 size={13} />
                {secondsLeft > 0
                  ? `Answer within ${Math.floor(secondsLeft / 60)}:${String(
                      secondsLeft % 60,
                    ).padStart(2, '0')}`
                  : 'Deadline passed - the call is being re-routed'}
              </p>
            ) : null}

            {offer.canDecide ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                  onClick={() => void decide('ACCEPT')}
                  disabled={Boolean(working)}
                >
                  <CheckCircle2 size={15} />
                  {working === 'ACCEPT' ? 'Accepting…' : 'Accept patient'}
                </button>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-4 py-2 text-[12.5px] font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60"
                  onClick={() => void decide('DECLINE')}
                  disabled={Boolean(working)}
                >
                  <XCircle size={15} />
                  {working === 'DECLINE' ? 'Declining…' : 'Decline'}
                </button>
              </div>
            ) : (
              <p className="rounded-xl border border-ink-200/70 bg-canvas/40 px-3.5 py-3 text-[12.5px] text-ink-700">
                {offer.state === 'ACCEPTED'
                  ? 'This patient is confirmed for your hospital.'
                  : offer.state === 'DECLINED'
                    ? 'This offer was declined; the call has been re-routed.'
                    : offer.state === 'EXPIRED'
                      ? 'The acceptance window passed; the call has been re-routed.'
                      : 'This offer is no longer open.'}
              </p>
            )}

            {result ? (
              <p className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-[12px] text-emerald-800">
                <Mail size={14} className="mt-0.5 shrink-0" />
                <span>{result.message}</span>
              </p>
            ) : null}

            <p className="text-[10.5px] text-ink-400">
              This link is tied to one offer and expires with it. The in-app dashboard
              always shows the same decision.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
