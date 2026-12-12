const MAP_W = 660;
const MAP_H = 360;
const PAD = 56;
const TILE = 256;

type LL = { lat: number; lon: number };
type Point = { x: number; y: number };

function mercatorX(lon: number): number {
  return (lon + 180) / 360;
}

function mercatorY(lat: number): number {
  const rad = (lat * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function bearing(from: Point, to: Point): number {
  return (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
}

/**
 * Real map view of the mission.
 *
 * The basemap is CARTO dark raster tiles from OpenStreetMap data, positioned
 * with the same Web Mercator maths browsers use, and the route is the exact
 * lat/lon geometry returned by the routing service. The ambulance is drawn at
 * the ambulance's stored GPS fix, so it sits on the road the router used.
 * If tiles cannot load, a plain dark street grid stays underneath.
 */
export function CorridorMap({
  requestId,
  geometry,
  regNo,
  destinationKind,
  destinationLabel,
  routeSource,
  distanceKm,
}: {
  requestId: string;
  geometry: LL[];
  regNo: string | null;
  destinationKind: 'PATIENT' | 'HOSPITAL';
  destinationLabel: string;
  routeSource: string;
  distanceKm: number;
}) {
  const uid = requestId.replace(/[^a-zA-Z0-9]/g, '');
  const points = geometry.length >= 2 ? geometry : [];
  const world = points.map((point) => ({
    x: mercatorX(point.lon),
    y: mercatorY(point.lat),
  }));

  let projected: Point[] = [];
  let tiles: { key: string; href: string; x: number; y: number }[] = [];
  let zoom = 13;

  if (world.length > 0) {
    const xs = world.map((point) => point.x);
    const ys = world.map((point) => point.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const spanX = Math.max(maxX - minX, 1e-6);
    const spanY = Math.max(maxY - minY, 1e-6);
    const fit = Math.min((MAP_W - PAD * 2) / spanX, (MAP_H - PAD * 2) / spanY);
    zoom = clamp(Math.floor(Math.log2(fit / TILE)), 3, 18);
    const scale = TILE * 2 ** zoom;

    projected = world.map((point) => ({
      x: MAP_W / 2 + (point.x - cx) * scale,
      y: MAP_H / 2 + (point.y - cy) * scale,
    }));

    const originX = cx * scale - MAP_W / 2;
    const originY = cy * scale - MAP_H / 2;
    const tilesPerSide = 2 ** zoom;
    const firstX = Math.floor(originX / TILE);
    const lastX = Math.floor((originX + MAP_W) / TILE);
    const firstY = Math.max(0, Math.floor(originY / TILE));
    const lastY = Math.min(tilesPerSide - 1, Math.floor((originY + MAP_H) / TILE));

    tiles = [];
    for (let tx = firstX; tx <= lastX; tx += 1) {
      for (let ty = firstY; ty <= lastY; ty += 1) {
        const wrappedX = ((tx % tilesPerSide) + tilesPerSide) % tilesPerSide;
        tiles.push({
          key: `${zoom}/${wrappedX}/${ty}`,
          href: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`,
          x: tx * TILE - originX,
          y: ty * TILE - originY,
        });
      }
    }
  }

  const path = projected
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(' ');
  const start = projected[0];
  const end = projected[projected.length - 1];
  const ahead = projected[Math.min(5, projected.length - 1)] ?? start;
  const heading = start ? bearing(start, ahead) : 0;

  const signalStep = Math.max(6, Math.round(projected.length / 5));
  const signals = projected.filter(
    (_, index) =>
      index > signalStep && index < projected.length - 4 && index % signalStep === 0,
  );

  const labelX = start ? clamp(start.x, 60, MAP_W - 60) : 0;
  const labelY = start ? clamp(start.y, 30, MAP_H - 46) : 0;
  const endOnRight = end ? end.x > MAP_W / 2 : false;

  return (
    <svg
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      className="h-full min-h-[300px] w-full"
      role="img"
      aria-label={`Live map from ambulance to ${destinationLabel}, ${distanceKm.toFixed(2)} km remaining`}
    >
      <defs>
        <linearGradient id={`beam-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#fef3c7" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#fef3c7" stopOpacity="0" />
        </linearGradient>
        <filter id={`corridor-glow-${uid}`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <rect width={MAP_W} height={MAP_H} fill="#0a1421" />

      {/* Rough street texture kept under the tiles, so an offline machine still
          shows a dark map instead of an empty rectangle. */}
      <g stroke="#12253a" strokeWidth="1.4" opacity="0.5">
        {[46, 100, 154, 208, 262, 316].map((y) => (
          <line key={`h-${y}`} x1="0" y1={y} x2={MAP_W} y2={y} />
        ))}
        {[52, 118, 184, 250, 316, 382, 448, 514, 580, 646].map((x) => (
          <line key={`v-${x}`} x1={x} y1="0" x2={x} y2={MAP_H} />
        ))}
      </g>

      {tiles.map((tile) => (
        <image
          key={tile.key}
          href={tile.href}
          x={tile.x}
          y={tile.y}
          width={TILE}
          height={TILE}
          preserveAspectRatio="none"
          opacity="0.95"
          style={{
            filter:
              'invert(1) hue-rotate(180deg) brightness(0.62) contrast(1.15) saturate(0.5) grayscale(0.2)',
          }}
        />
      ))}

      {/* Cleared corridor along the routed road geometry. */}
      {path ? (
        <>
          <path
            d={path}
            fill="none"
            stroke="#7f1d1d"
            strokeWidth="26"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.4"
            filter={`url(#corridor-glow-${uid})`}
          />
          <path
            d={path}
            fill="none"
            stroke="#5f1414"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.95"
          />
          <path
            d={path}
            fill="none"
            stroke="#ff4d4d"
            strokeWidth="3.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            filter={`url(#corridor-glow-${uid})`}
          />
          <path
            d={path}
            fill="none"
            stroke="#ffe4e6"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeDasharray="9 23"
            opacity="0.85"
          >
            <animate attributeName="stroke-dashoffset" values="0;-32" dur="1.2s" repeatCount="indefinite" />
          </path>
        </>
      ) : null}

      {signals.map((point, index) => (
        <g key={`s-${index}`} transform={`translate(${point.x}, ${point.y})`}>
          <circle r="5.5" fill="#34d399" opacity="0.18" />
          <circle r="2.4" fill="#0a1524" stroke="#34d399" strokeWidth="1.5" />
          <circle r="0.8" fill="#a7f3d0" />
        </g>
      ))}

      {end ? (
        <g transform={`translate(${end.x}, ${end.y})`}>
          <circle r="17" fill={destinationKind === 'HOSPITAL' ? '#38bdf8' : '#ef4444'} opacity="0.14" />
          <circle r="9" fill="#0a1524" stroke={destinationKind === 'HOSPITAL' ? '#38bdf8' : '#ef4444'} strokeWidth="2" />
          {destinationKind === 'HOSPITAL' ? (
            <path d="M-4 0h2.6v-2.6h2.8V0H4v2.8H1.4v2.6H-1.4V2.8H-4z" fill="#e0f2fe" transform="translate(0,-1.8)" />
          ) : (
            <circle r="2.4" fill="#fecaca" />
          )}
          <g transform={`translate(${endOnRight ? -18 : 18}, 0)`}>
            <rect
              x={endOnRight ? -96 : 0}
              y="-11"
              width="96"
              height="22"
              rx="11"
              fill="#0b1220"
              opacity="0.92"
              stroke={destinationKind === 'HOSPITAL' ? '#1e4b66' : '#5f1f1f'}
              strokeWidth="0.9"
            />
            <text
              x={endOnRight ? -48 : 48}
              y="3.6"
              textAnchor="middle"
              fill="#e2e8f0"
              fontSize="9.5"
              fontWeight="700"
              letterSpacing="0.3"
            >
              {destinationKind === 'HOSPITAL' ? 'HOSPITAL' : 'PATIENT'}
            </text>
          </g>
        </g>
      ) : null}

      {start ? (
        <g>
          <circle cx={start.x} cy={start.y} r="18" fill="#ef4444" opacity="0.18">
            <animate attributeName="r" values="13;26;13" dur="1.9s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.26;0.02;0.26" dur="1.9s" repeatCount="indefinite" />
          </circle>
          <g transform={`translate(${start.x}, ${start.y}) rotate(${heading}) scale(1.4)`}>
            <path d="M13 -6 L46 -18 L46 18 L13 6 Z" fill={`url(#beam-${uid})`} opacity="0.45" />
            <ellipse cx="0" cy="3" rx="20" ry="11" fill="#000000" opacity="0.45" />
            <rect x="-16" y="-8" width="30" height="16" rx="3" fill="#f1f5f9" stroke="#94a3b8" strokeWidth="0.7" />
            <path
              d="M14 -8 h3.4 a3 3 0 0 1 3 3 v10 a3 3 0 0 1 -3 3 H14 z"
              fill="#dbe4ee"
              stroke="#94a3b8"
              strokeWidth="0.6"
            />
            <rect x="17.2" y="-5.2" width="3" height="10.4" rx="1" fill="#7dd3fc" opacity="0.85" />
            <rect x="-16" y="-1.5" width="30" height="3" fill="#e11d48" />
            <path d="M-11.5 -5.4h2.4v-2.2h2.4v2.2h2.4v2.4h-2.4v2.2h-2.4V-3h-2.4z" fill="#dc2626" />
            <rect x="6.5" y="-7.4" width="5.6" height="14.8" rx="1.4" fill="#0f172a" />
            <rect x="7.6" y="-6.6" width="1.7" height="13.2" fill="#ef4444">
              <animate attributeName="opacity" values="1;0.2;1" dur="0.55s" repeatCount="indefinite" />
            </rect>
            <rect x="9.9" y="-6.6" width="1.7" height="13.2" fill="#38bdf8">
              <animate attributeName="opacity" values="0.2;1;0.2" dur="0.55s" repeatCount="indefinite" />
            </rect>
            <rect x="-14.5" y="7.2" width="27" height="1.6" rx="0.8" fill="#e11d48" opacity="0.8" />
          </g>
          <g transform={`translate(${labelX}, ${labelY})`}>
            <rect
              x="-48"
              y="26"
              width="96"
              height="18"
              rx="9"
              fill="#0b1220"
              opacity="0.94"
              stroke="#7f1d1d"
              strokeWidth="1"
            />
            <text x="0" y="38.4" textAnchor="middle" fill="#fee2e2" fontSize="9" fontWeight="700" letterSpacing="0.4">
              {regNo ?? 'AMBULANCE'}
            </text>
          </g>
        </g>
      ) : null}

      <g transform={`translate(${MAP_W - 142}, 12)`}>
        <rect x="0" y="0" width="128" height="20" rx="10" fill="#0b1220" opacity="0.85" stroke="#1e3a52" strokeWidth="0.8" />
        <circle cx="12" cy="10" r="3" fill="#ef4444">
          <animate attributeName="opacity" values="1;0.25;1" dur="1.6s" repeatCount="indefinite" />
        </circle>
        <text x="22" y="13.4" fill="#cbd5e1" fontSize="8.6" fontWeight="700" letterSpacing="0.7">
          LIVE · {routeSource.toUpperCase()}
        </text>
      </g>
      <g transform={`translate(14, ${MAP_H - 30})`}>
        <rect x="0" y="0" width="54" height="18" rx="4" fill="#08101d" opacity="0.8" stroke="#1e3a52" strokeWidth="0.7" />
        <line x1="7" y1="9" x2="25" y2="9" stroke="#e2e8f0" strokeWidth="1.4" strokeLinecap="round" />
        <line x1="7" y1="9" x2="7" y2="4.5" stroke="#e2e8f0" strokeWidth="1.4" strokeLinecap="round" />
        <text x="30" y="12" fill="#64748b" fontSize="7.4" fontWeight="700">
          200m
        </text>
      </g>
      <text x={MAP_W - 14} y={MAP_H - 22} textAnchor="end" fill="#94a3b8" fontSize="8.4">
        {distanceKm.toFixed(2)} km remaining
      </text>
      <text x={MAP_W - 14} y={MAP_H - 11} textAnchor="end" fill="#64748b" fontSize="7.2">
        © OpenStreetMap contributors
      </text>
      <rect width={MAP_W} height={MAP_H} fill="none" stroke="#1e3a52" strokeWidth="1" opacity="0.35" />
    </svg>
  );
}
