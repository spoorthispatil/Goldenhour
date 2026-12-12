import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Device geolocation with the permission prompt handled in one place.
 *
 * `auto` asks for the position as soon as the form appears, but only when the
 * browser has not already blocked the permission, so a denied site is never
 * re-prompted on every render. Manual coordinate entry always stays available.
 */

export interface DeviceLocationNotice {
  tone: 'info' | 'warning';
  text: string;
}

export interface DeviceLocation {
  locating: boolean;
  accuracy: number | null;
  notice: DeviceLocationNotice | null;
  /** Ask the browser for the current position. */
  locate: () => void;
  /** Forget the last accuracy/notice, e.g. after the user types coordinates. */
  clear: () => void;
}

const BLOCKED_NOTICE =
  'Location access is blocked for this site. Allow it in your browser settings, then tap the button again - or type the coordinates.';

export function useDeviceLocation(
  onPosition: (lat: string, lon: string, accuracy: number) => void,
  { auto = false }: { auto?: boolean } = {},
): DeviceLocation {
  const callbackRef = useRef(onPosition);
  callbackRef.current = onPosition;

  const [locating, setLocating] = useState(false);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [notice, setNotice] = useState<DeviceLocationNotice | null>(null);

  const locate = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setNotice({
        tone: 'warning',
        text: 'This browser does not expose your location. Enter the coordinates manually.',
      });
      return;
    }

    setLocating(true);
    setNotice(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const nextAccuracy = Math.round(position.coords.accuracy);
        callbackRef.current(
          position.coords.latitude.toFixed(6),
          position.coords.longitude.toFixed(6),
          nextAccuracy,
        );
        setAccuracy(nextAccuracy);
        setNotice({ tone: 'info', text: 'Coordinates taken from this device.' });
        setLocating(false);
      },
      (failure) => {
        const text =
          failure.code === failure.PERMISSION_DENIED
            ? BLOCKED_NOTICE
            : failure.code === failure.POSITION_UNAVAILABLE
              ? 'Your device could not work out a location. Enter the coordinates manually.'
              : 'Getting your location took too long. Try again, or enter the coordinates manually.';
        setAccuracy(null);
        setNotice({ tone: 'warning', text });
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }, []);

  const clear = useCallback(() => {
    setAccuracy(null);
    setNotice(null);
  }, []);

  useEffect(() => {
    if (!auto) return;
    let cancelled = false;

    const detect = async () => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) return;
      if (navigator.permissions?.query) {
        try {
          const status = await navigator.permissions.query({ name: 'geolocation' });
          if (cancelled) return;
          if (status.state === 'denied') {
            setNotice({ tone: 'warning', text: BLOCKED_NOTICE });
            return;
          }
        } catch {
          // Permissions API is unavailable in this browser; just ask for the location.
        }
      }
      if (!cancelled) locate();
    };

    void detect();
    return () => {
      cancelled = true;
    };
  }, [auto, locate]);

  return { locating, accuracy, notice, locate, clear };
}
