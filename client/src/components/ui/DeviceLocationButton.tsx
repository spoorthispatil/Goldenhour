import { AlertTriangle, CheckCircle2, Crosshair, Loader2 } from 'lucide-react';
import type { DeviceLocation } from '../../lib/useDeviceLocation';

/**
 * "Use my location" control shown next to coordinate inputs. It reports the
 * permission prompt, the accuracy of the fix and any blocked/denied reason.
 */
export function DeviceLocationButton({
  location,
  label = 'Use my location',
  hint,
}: {
  location: DeviceLocation;
  label?: string;
  hint?: string;
}) {
  const { locating, accuracy, notice, locate } = location;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={locate}
          className="btn-secondary !py-2 text-[12px]"
          disabled={locating}
        >
          {locating ? (
            <>
              <Loader2 size={14} className="animate-spin" /> Locating…
            </>
          ) : (
            <>
              <Crosshair size={14} /> {label}
            </>
          )}
        </button>
        {locating ? (
          <span className="text-[11px] text-ink-400">
            Asking your browser for the device location…
          </span>
        ) : accuracy !== null ? (
          <span className="text-[11px] text-ink-400">
            Device location · within {accuracy} m
          </span>
        ) : hint ? (
          <span className="text-[11px] text-ink-400">{hint}</span>
        ) : null}
      </div>

      {notice ? (
        <div
          className={
            notice.tone === 'info'
              ? 'flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12px] text-emerald-800'
              : 'flex gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12px] text-amber-800'
          }
        >
          {notice.tone === 'info' ? (
            <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
          ) : (
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          )}
          {notice.text}
        </div>
      ) : null}
    </div>
  );
}
