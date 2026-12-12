import { useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2, MapPin, Search } from 'lucide-react';
import { api, describeApiError } from '../../lib/api';
import type { GeocodeResult } from '../../lib/types';

/**
 * Address lookup backed by /api/dispatch/geocode. Choosing a result fills the
 * caller's coordinates; if the geocoder is unreachable the caller's manual
 * latitude/longitude fields still work.
 */
export function AddressSearch({
  onPick,
  label = 'Search an address',
  placeholder = 'e.g. KIMS Hospital, Hubballi',
}: {
  onPick: (result: GeocodeResult) => void;
  label?: string;
  placeholder?: string;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    const value = query.trim();
    if (value.length < 3) {
      setError('Enter at least 3 characters.');
      return;
    }
    setSearching(true);
    setError(null);
    setSearched(true);
    try {
      const response = await api.get<{ results: GeocodeResult[] }>('/dispatch/geocode', {
        params: { q: value },
      });
      setResults(response.data.results);
      if (response.data.results.length === 0) {
        setError('No address matched. Enter the coordinates manually.');
      }
    } catch (err) {
      setError(describeApiError(err));
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div>
      <label htmlFor="addressQuery" className="label">
        {label}
      </label>
      <form onSubmit={(event) => void search(event)} className="flex gap-2">
        <div className="relative flex-1">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
          />
          <input
            id="addressQuery"
            className="input !pl-9"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setError(null);
            }}
            placeholder={placeholder}
          />
        </div>
        <button type="submit" className="btn-secondary !px-3" disabled={searching}>
          {searching ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
          Search
        </button>
      </form>

      {error ? <p className="mt-1 text-[11px] text-amber-700">{error}</p> : null}

      {results.length > 0 ? (
        <ul className="mt-2 space-y-1 rounded-xl border border-ink-200/70 p-1.5">
          {results.map((result) => (
            <li key={`${result.lat},${result.lon},${result.label}`}>
              <button
                type="button"
                className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-ink-100/60"
                onClick={() => {
                  onPick(result);
                  setResults([]);
                  setQuery(result.label);
                  setSearched(false);
                }}
              >
                <MapPin size={13} className="mt-0.5 shrink-0 text-brand-600" />
                <span className="min-w-0">
                  <span className="block text-[11.5px] leading-snug text-ink-800">
                    {result.label}
                  </span>
                  <span className="block text-[10px] text-ink-400">
                    {result.lat.toFixed(5)}, {result.lon.toFixed(5)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {searched && !searching && results.length === 0 && !error ? (
        <p className="mt-1 text-[11px] text-ink-400">
          No results. Type the coordinates manually.
        </p>
      ) : null}
    </div>
  );
}
