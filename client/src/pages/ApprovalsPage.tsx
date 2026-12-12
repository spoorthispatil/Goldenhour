import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { PageHeader } from '../components/layout/PageHeader';
import { Card, CardHeader, EmptyState, LoadingBlock } from '../components/ui/Card';
import { api, describeApiError } from '../lib/api';
import type { PendingStaff } from '../lib/types';

export function ApprovalsPage() {
  const [staff, setStaff] = useState<PendingStaff[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [working, setWorking] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get<{ staff: PendingStaff[] }>('/admin/staff');
      setStaff(response.data.staff);
      setError(null);
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (userId: string, action: 'APPROVE' | 'REJECT') => {
    setWorking(userId);
    setError(null);
    setNotice(null);
    try {
      const response = await api.patch<{ message: string }>(`/admin/staff/${userId}`, {
        action,
        reason: reasons[userId]?.trim() || undefined,
      });
      setNotice(response.data.message);
      await load();
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setWorking('');
    }
  };

  return (
    <AppShell
      title="Staff approvals"
      subtitle="Approve hospital staff accounts before they can sign in"
      onRefresh={() => void load()}
    >
      <Link
        to="/dispatcher"
        className="mb-4 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-500 transition hover:text-brand-600"
      >
        <ArrowLeft size={14} /> Back to command center
      </Link>

      <PageHeader
        eyebrow="Operations admin"
        title="Pending hospital staff"
        description="A hospital registration creates its first staff login as PENDING. Approving it lets that staff member sign in; rejecting it records the reason."
        action={
          <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => void load()}>
            <RefreshCw size={15} /> Refresh
          </button>
        }
      />

      {error ? (
        <div className="mb-4 flex gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {error}
        </div>
      ) : null}
      {notice ? (
        <div className="mb-4 flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[12px] text-emerald-800">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> {notice}
        </div>
      ) : null}

      <Card>
        <CardHeader
          title="Awaiting approval"
          subtitle="Hospital staff only"
          icon={ShieldCheck}
          action={
            <span className="rounded-md bg-ink-100 px-2 py-1 text-[11px] font-semibold text-ink-600">
              {staff.length}
            </span>
          }
        />
        {loading && staff.length === 0 ? <LoadingBlock label="Loading pending staff" /> : null}
        {!loading && staff.length === 0 ? (
          <EmptyState
            title="No pending accounts"
            description="New hospital staff registrations will appear here for approval."
          />
        ) : null}
        {staff.length > 0 ? (
          <ul className="divide-y divide-ink-200/60">
            {staff.map((user) => (
              <li key={user.userId} className="px-5 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold text-ink-900">{user.username}</span>
                  <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-ink-600">
                    hospital staff
                  </span>
                  {user.hospitalName ? (
                    <span className="text-[11.5px] text-ink-500">{user.hospitalName}</span>
                  ) : null}
                  <span className="ml-auto text-[10.5px] text-ink-400">
                    registered {new Date(user.createdAt).toLocaleString('en-IN')}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-ink-500">
                  {user.fullName ?? 'No full name'} · {user.email ?? 'No email'} · approval{' '}
                  {user.approvalStatus}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <input
                    className="input max-w-[320px] !py-1.5"
                    placeholder="Rejection reason (optional)"
                    maxLength={300}
                    aria-label={`Reason for ${user.username}`}
                    value={reasons[user.userId] ?? ''}
                    onChange={(event) =>
                      setReasons((previous) => ({
                        ...previous,
                        [user.userId]: event.target.value,
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="btn-primary !px-3 !py-1.5"
                    onClick={() => void decide(user.userId, 'APPROVE')}
                    disabled={working === user.userId}
                  >
                    <CheckCircle2 size={14} /> Approve
                  </button>
                  <button
                    type="button"
                    className="btn-secondary !px-3 !py-1.5 !text-critical"
                    onClick={() => void decide(user.userId, 'REJECT')}
                    disabled={working === user.userId}
                  >
                    <XCircle size={14} /> Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
    </AppShell>
  );
}
