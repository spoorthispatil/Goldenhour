import {
  ArrowRight,
  CheckCircle2,
  HeartPulse,
  Siren,
  Stethoscope,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Brand } from '../components/layout/Brand';
import { useHealth } from '../lib/usePolledResource';

const ROLES = [
  { key: 'patient', label: 'Patient', hint: 'Request an ambulance, find hospitals', icon: HeartPulse, tone: 'bg-rose-50 text-rose-600' },
  { key: 'hospital', label: 'Hospital staff', hint: 'Manage beds, stock and incoming patients', icon: Stethoscope, tone: 'bg-brand-50 text-brand-600' },
  { key: 'dispatcher', label: 'Dispatcher', hint: 'Run the emergency queue and fleet', icon: Siren, tone: 'bg-amber-50 text-amber-600' },
];

const POINTS = [
  'Emergency calls ranked by medical severity',
  'Nearest available ambulance, found automatically',
  'Patients matched to a hospital that is ready',
];

const CSS = `
@keyframes gh-drive{from{left:-300px}to{left:100%}}
@keyframes gh-road{to{background-position:-80px 0}}
@keyframes gh-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-9px)}}
@keyframes gh-ecg{from{stroke-dashoffset:100}to{stroke-dashoffset:0}}
@keyframes gh-red{0%,49%{opacity:1}50%,100%{opacity:.2}}
@keyframes gh-blue{0%,49%{opacity:.2}50%,100%{opacity:1}}
`;

function AmbulanceArt() {
  return (
    <svg viewBox="0 0 260 120" width="260" height="120" aria-hidden="true">
      <ellipse cx="124" cy="107" rx="108" ry="5" fill="rgba(0,0,0,.35)" />
      <circle cx="81" cy="14" r="16" fill="#EF4444" style={{ opacity: 0.25, animation: 'gh-red .9s infinite' }} />
      <circle cx="105" cy="14" r="16" fill="#3B82F6" style={{ opacity: 0.25, animation: 'gh-blue .9s infinite' }} />
      <rect x="68" y="12" width="24" height="9" rx="3" fill="#EF4444" style={{ animation: 'gh-red .9s infinite' }} />
      <rect x="94" y="12" width="24" height="9" rx="3" fill="#3B82F6" style={{ animation: 'gh-blue .9s infinite' }} />
      <path d="M18 30a10 10 0 0 1 10-10h112v68H18z" fill="#fff" />
      <path d="M140 38h36q8 0 14 7l26 25q10 6 10 16v2H140z" fill="#F1F5F9" />
      <path d="M148 45h26q5 0 9 4l13 11h-48z" fill="#93B4FF" />
      <rect x="18" y="66" width="208" height="8" fill="#DC2626" />
      <rect x="73" y="28" width="12" height="28" rx="2" fill="#DC2626" />
      <rect x="65" y="36" width="28" height="12" rx="2" fill="#DC2626" />
      <rect x="214" y="82" width="16" height="6" rx="2" fill="#94A3B8" />
      <circle cx="224" cy="78" r="3" fill="#FDE68A" />
      <circle cx="62" cy="90" r="15" fill="#0F172A" />
      <circle cx="62" cy="90" r="6.5" fill="#CBD5E1" />
      <circle cx="182" cy="90" r="15" fill="#0F172A" />
      <circle cx="182" cy="90" r="6.5" fill="#CBD5E1" />
    </svg>
  );
}

export function LandingPage() {
  const { data: health } = useHealth(20000);

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-[1.1fr_1fr]">
      <style>{CSS}</style>

      <aside className="relative flex min-h-[470px] flex-col overflow-hidden bg-gradient-to-br from-navy-950 via-navy-800 to-brand-800 px-7 pb-36 pt-8 text-white lg:min-h-screen lg:px-12 lg:pt-10">
        <div className="absolute inset-0 grid-lines opacity-40" aria-hidden="true" />
        <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-critical/25 blur-[110px]" aria-hidden="true" />
        <div className="absolute -left-20 top-1/2 h-72 w-72 rounded-full bg-brand-500/30 blur-[110px]" aria-hidden="true" />

        <svg className="absolute inset-x-0 bottom-[140px] h-20 w-full" viewBox="0 0 600 80" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 40H110l15 0 10-30 15 60 12-30h98l12 0 10-20 10 35 8-15h300" fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          <path d="M0 40H110l15 0 10-30 15 60 12-30h98l12 0 10-20 10 35 8-15h300" pathLength={100} fill="none" stroke="#93B4FF" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" style={{ strokeDasharray: '14 86', animation: 'gh-ecg 3s linear infinite' }} />
        </svg>

        <div className="relative mb-12 origin-left scale-[2.1]">
          <Brand inverted />
        </div>

        <div className="relative my-auto max-w-3xl py-8">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-4 py-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-white/80">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-critical" /> Every minute counts
          </span>
          <h1 className="mt-5 text-[42px] font-extrabold leading-[1.05] tracking-tight text-white sm:text-[56px] xl:text-[76px]">
            Help, on the way <span className="text-brand-300">faster.</span>
          </h1>
          <ul className="mt-8 hidden space-y-3.5 sm:block">
            {POINTS.map((point) => (
              <li key={point} className="flex items-start gap-3 text-[17px] text-white/80">
                <CheckCircle2 size={21} className="mt-0.5 shrink-0 text-emerald-300" />
                {point}
              </li>
            ))}
          </ul>
        </div>


        <div className="absolute inset-x-0 bottom-0 h-16 border-t border-white/10 bg-navy-950">
          <div
            className="absolute inset-x-0 top-1/2 h-[3px]"
            style={{
              backgroundImage: 'repeating-linear-gradient(90deg, rgba(255,255,255,.35) 0 40px, transparent 40px 80px)',
              backgroundSize: '80px 3px',
              animation: 'gh-road .6s linear infinite',
            }}
          />
        </div>
        <div className="absolute bottom-[10px]" style={{ animation: 'gh-drive 9s linear infinite' }}>
          <AmbulanceArt />
        </div>
      </aside>

      <main className="relative flex items-center justify-center overflow-hidden px-5 py-12">
        <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-brand-100 blur-[90px]" aria-hidden="true" />
        <div className="absolute -bottom-24 -left-16 h-64 w-64 rounded-full bg-red-100 blur-[90px]" aria-hidden="true" />

        <div className="relative w-full max-w-md">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-400 text-white shadow-glow">
            <HeartPulse size={24} />
          </span>
          <h2 className="mt-4 text-[28px] font-bold tracking-tight text-ink-900">Welcome to GoldenHour</h2>
          <p className="mt-1.5 text-[14px] text-ink-500">Sign in to continue, or create a new account.</p>

          <p className="mb-2 mt-7 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-400">Sign in as</p>
          <ul className="space-y-2.5">
            {ROLES.map((role) => (
              <li key={role.key}>
                <Link
                  to={`/login?role=${role.key}`}
                  className="group flex items-center gap-3.5 rounded-2xl border border-ink-200 bg-white/90 px-4 py-3 shadow-sm backdrop-blur transition hover:-translate-y-0.5 hover:border-brand-400 hover:shadow-card"
                >
                  <span className={`grid h-11 w-11 place-items-center rounded-xl ${role.tone}`}>
                    <role.icon size={20} />
                  </span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block text-[14.5px] font-semibold text-ink-900">{role.label}</span>
                    <span className="block text-[12.5px] text-ink-500">{role.hint}</span>
                  </span>
                  <ArrowRight size={16} className="text-ink-300 transition group-hover:translate-x-1 group-hover:text-brand-600" />
                </Link>
              </li>
            ))}
          </ul>

          <div className="my-6 flex items-center gap-3 text-[12px] text-ink-400">
            <span className="h-px flex-1 bg-ink-200" /> New here? <span className="h-px flex-1 bg-ink-200" />
          </div>

          <Link to="/register?role=patient" className="btn-primary w-full justify-center !bg-gradient-to-r !from-brand-600 !to-brand-500 !py-3 shadow-glow">
            Create an account
          </Link>
          <p className="mt-3 text-center text-[12.5px] text-ink-500">
            Registering a hospital or staff account?{' '}
            <Link to="/register?role=hospital" className="font-semibold text-brand-600 hover:underline">
              Register here
            </Link>
          </p>

          <p className="mt-9 flex items-center justify-center gap-1.5 text-[11.5px] text-ink-400">
            <span className={`h-1.5 w-1.5 rounded-full ${health ? 'bg-emerald-500' : 'bg-ink-300'}`} />
            {health ? 'System online' : 'Connecting to server...'} - Demo data, Hubballi
          </p>
        </div>
      </main>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="grid min-h-screen place-items-center bg-canvas px-5">
      <div className="card max-w-md p-8 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-red-50 text-critical">
          <Siren size={22} />
        </span>
        <h1 className="mt-4 text-[20px] font-bold text-ink-900">Page not found</h1>
        <p className="mt-1.5 text-[13px] text-ink-500">
          This route is either not built yet or the address is incorrect.
        </p>
        <Link to="/" className="btn-primary mt-5">
          Back to GoldenHour <ArrowRight size={15} />
        </Link>
      </div>
    </div>
  );
}
