import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  KeyRound,
  Loader2,
  Mail,
  Save,
  ShieldCheck,
  User,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { PageHeader } from '../components/layout/PageHeader';
import { Card, CardHeader, LoadingBlock } from '../components/ui/Card';
import { api, describeApiError } from '../lib/api';
import type { AccountDetails } from '../lib/types';

export function AccountPage() {
  const [account, setAccount] = useState<AccountDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const [verifyToken, setVerifyToken] = useState('');
  const [devToken, setDevToken] = useState<string | null>(null);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const hydrate = useCallback((next: AccountDetails) => {
    setAccount(next);
    setFullName(next.fullName ?? '');
    setEmail(next.email ?? '');
    setPhone(next.phone ?? '');
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get<{ account: AccountDetails }>('/account');
      hydrate(response.data.account);
      setError(null);
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setLoading(false);
    }
  }, [hydrate]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveProfile = async () => {
    setSavingProfile(true);
    setProfileError(null);
    setProfileNotice(null);
    try {
      const response = await api.patch<{ account: AccountDetails; message: string }>(
        '/account',
        {
          fullName: fullName.trim() || null,
          email: email.trim() || null,
          phone: phone.trim() || null,
        },
      );
      hydrate(response.data.account);
      setProfileNotice(response.data.message);
    } catch (err) {
      setProfileError(describeApiError(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async () => {
    setPasswordError(null);
    setPasswordNotice(null);
    if (newPassword.length < 8) {
      setPasswordError('The new password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('The new passwords do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      const response = await api.post<{ message: string }>('/account/change-password', {
        currentPassword,
        newPassword,
      });
      setPasswordNotice(response.data.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setPasswordError(describeApiError(err));
    } finally {
      setSavingPassword(false);
    }
  };

  const requestVerification = async () => {
    setVerifyError(null);
    setVerifyNotice(null);
    setDevToken(null);
    try {
      const response = await api.post<{
        message: string;
        delivery: { status: string; detail: string | null; devToken?: string };
        account?: AccountDetails;
      }>('/account/email/verification');
      setVerifyNotice(response.data.message);
      if (response.data.delivery.devToken) {
        setDevToken(response.data.delivery.devToken);
        setVerifyToken(response.data.delivery.devToken);
      }
      if (response.data.account) hydrate(response.data.account);
    } catch (err) {
      setVerifyError(describeApiError(err));
    }
  };

  const verifyEmail = async () => {
    setVerifyError(null);
    setVerifyNotice(null);
    setVerifying(true);
    try {
      const response = await api.post<{ message: string; account: AccountDetails }>(
        '/account/email/verify',
        { token: verifyToken.trim() },
      );
      hydrate(response.data.account);
      setVerifyNotice(response.data.message);
      setVerifyToken('');
      setDevToken(null);
    } catch (err) {
      setVerifyError(describeApiError(err));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <AppShell title="My account" subtitle="Profile, email verification and password">
      <PageHeader
        eyebrow="Account management"
        title={account?.fullName || account?.username || 'My account'}
        description="Your username identifies the account; full name, email and password can be changed here. Hospital staff accounts also show their approval state."
      />

      {error ? (
        <div className="mb-4 flex gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {error}
        </div>
      ) : null}

      {loading && !account ? (
        <Card>
          <LoadingBlock label="Loading your account" />
        </Card>
      ) : null}

      {account ? (
        <div className="grid gap-5 xl:grid-cols-2">
          <Card>
            <CardHeader title="Profile" subtitle="Name and email on this account" icon={User} />
            <div className="card-pad space-y-3">
              <div className="rounded-xl bg-ink-100/60 px-3.5 py-2.5 text-[11.5px] text-ink-600">
                Username <span className="font-semibold text-ink-900">{account.username}</span>
                {' · '}
                {account.role.toLowerCase()}
                {account.hospitalName ? ` · ${account.hospitalName}` : ''}
                {account.patientName ? ` · ${account.patientName}` : ''}
              </div>
              <div>
                <label htmlFor="fullName" className="label">Full name</label>
                <input
                  id="fullName"
                  className="input"
                  value={fullName}
                  maxLength={100}
                  onChange={(event) => setFullName(event.target.value)}
                  placeholder="How your name appears on reports"
                />
              </div>
              <div>
                <label htmlFor="email" className="label">Email address</label>
                <input
                  id="email"
                  type="email"
                  className="input"
                  value={email}
                  maxLength={160}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                />
                <p className="mt-1 text-[10.5px] text-ink-400">
                  Changing the address clears its verified state until you verify it again.
                </p>
              </div>
              <div>
                <label htmlFor="phone" className="label">
                  Mobile number
                </label>
                <input
                  id="phone"
                  type="tel"
                  className="input"
                  value={phone}
                  maxLength={20}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="+919845012345"
                />
                <p className="mt-1 text-[10.5px] text-ink-400">
                  Hospital staff: used for the SMS alert when the hospital has no alert
                  phone of its own.
                </p>
              </div>
              {profileError ? (
                <p className="text-[11.5px] text-red-700">{profileError}</p>
              ) : null}
              {profileNotice ? (
                <p className="text-[11.5px] font-medium text-emerald-700">{profileNotice}</p>
              ) : null}
              <button
                type="button"
                className="btn-primary"
                onClick={() => void saveProfile()}
                disabled={savingProfile}
              >
                <Save size={15} /> {savingProfile ? 'Saving…' : 'Save profile'}
              </button>
            </div>
          </Card>

          <div className="space-y-5">
            <Card>
              <CardHeader
                title="Email verification"
                subtitle="Confirms this address belongs to you"
                icon={Mail}
                action={
                  account.emailVerified ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-[10.5px] font-bold text-emerald-700">
                      <BadgeCheck size={12} /> verified
                    </span>
                  ) : (
                    <span className="rounded-md bg-amber-50 px-2 py-1 text-[10.5px] font-bold text-amber-700">
                      unverified
                    </span>
                  )
                }
              />
              <div className="card-pad space-y-3">
                <p className="text-[11.5px] text-ink-600">
                  {account.email
                    ? account.emailVerified
                      ? `${account.email} is verified.`
                      : `${account.email} is not verified yet.`
                    : 'Add an email address above to enable verification.'}
                </p>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void requestVerification()}
                  disabled={!account.email || account.emailVerified}
                >
                  <Mail size={15} /> Send verification email
                </button>
                {verifyNotice ? (
                  <p className="text-[11.5px] font-medium text-emerald-700">{verifyNotice}</p>
                ) : null}
                {devToken ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                    Email is not configured on this server, so the development token is
                    shown here and filled in below.
                  </div>
                ) : null}
                {verifyError ? (
                  <p className="text-[11.5px] text-red-700">{verifyError}</p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <input
                    className="input min-w-0 flex-1 !py-1.5 font-mono text-[11px]"
                    aria-label="Verification token"
                    placeholder="Paste the 64-character token"
                    value={verifyToken}
                    onChange={(event) => setVerifyToken(event.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-secondary !px-3 !py-1.5"
                    onClick={() => void verifyEmail()}
                    disabled={verifying || !verifyToken.trim()}
                  >
                    {verifying ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
                    Verify
                  </button>
                </div>
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Change password"
                subtitle="At least 8 characters"
                icon={KeyRound}
              />
              <div className="card-pad space-y-3">
                <div>
                  <label htmlFor="currentPassword" className="label">Current password</label>
                  <input
                    id="currentPassword"
                    type="password"
                    autoComplete="current-password"
                    className="input"
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="newPassword" className="label">New password</label>
                    <input
                      id="newPassword"
                      type="password"
                      autoComplete="new-password"
                      className="input"
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="confirmPassword" className="label">Confirm</label>
                    <input
                      id="confirmPassword"
                      type="password"
                      autoComplete="new-password"
                      className="input"
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                    />
                  </div>
                </div>
                {passwordError ? (
                  <p className="text-[11.5px] text-red-700">{passwordError}</p>
                ) : null}
                {passwordNotice ? (
                  <p className="text-[11.5px] font-medium text-emerald-700">{passwordNotice}</p>
                ) : null}
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void changePassword()}
                  disabled={savingPassword}
                >
                  <KeyRound size={15} /> {savingPassword ? 'Changing…' : 'Change password'}
                </button>
              </div>
            </Card>

            {account.approvalStatus !== 'APPROVED' ? (
              <Card>
                <CardHeader title="Account approval" icon={ShieldCheck} />
                <p className="card-pad text-[12px] text-ink-600">
                  Status:{' '}
                  <span className="font-semibold text-ink-900">{account.approvalStatus}</span>. A
                  dispatcher approves hospital staff accounts before they can sign in.
                </p>
              </Card>
            ) : null}
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
