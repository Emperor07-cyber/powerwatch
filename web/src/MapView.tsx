import { useMemo, useState } from "react";
import type { CommunityLive, Outage } from "./types";
import { compact, duration, relTime } from "./format";

const W = 760;
const H = 430;
const PAD_X = 58;
const PAD_Y = 46;

export function MapView({
  communities,
  active,
  selectedId,
  onSelect,
}: {
  communities: CommunityLive[];
  active: Outage[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);

  const points = useMemo(() => {
    const lngs = communities.map((c) => c.lng);
    const lats = communities.map((c) => c.lat);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const spanLng = maxLng - minLng || 1;
    const spanLat = maxLat - minLat || 1;
    const proj = (lng: number, lat: number) => ({
      x: PAD_X + ((lng - minLng) / spanLng) * (W - PAD_X * 2),
      y: H - PAD_Y - ((lat - minLat) / spanLat) * (H - PAD_Y * 2),
    });
    return communities.map((c) => ({ c, ...proj(c.lng, c.lat) }));
  }, [communities]);

  // A community can have several open street-level outages; show the longest one.
  const outageFor = (id: string) =>
    [...active].filter((o) => o.communityId === id).sort((a, b) => b.durationMin - a.durationMin)[0] ??
    null;
  const activeIds = new Set(active.map((o) => o.communityId));
  const hoveredCommunity = communities.find((c) => c.id === hovered) ?? null;
  const hoveredPoint = points.find((p) => p.c.id === hovered);
  const hoveredOutage = hovered ? outageFor(hovered) : null;

  const radius = (customers: number) => 6 + Math.sqrt(customers / 1000) * 2.3;

  return (
    <div className="map">
      <div className="map__canvas">
        <svg viewBox={`0 0 ${W} ${H}`} className="map__svg" role="img" aria-label="Map of communities and outage status">
          <defs>
            <radialGradient id="mapGlow" cx="50%" cy="40%" r="70%">
              <stop offset="0%" stopColor="#12222c" stopOpacity="0.9" />
              <stop offset="100%" stopColor="#080e12" stopOpacity="1" />
            </radialGradient>
          </defs>
          <rect x="0" y="0" width={W} height={H} fill="url(#mapGlow)" rx="14" />

          <g className="map__grid">
            {Array.from({ length: 12 }, (_, i) => (
              <line key={`v${i}`} x1={PAD_X + i * 58} x2={PAD_X + i * 58} y1={24} y2={H - 24} />
            ))}
            {Array.from({ length: 7 }, (_, i) => (
              <line key={`h${i}`} x1={24} x2={W - 24} y1={40 + i * 58} y2={40 + i * 58} />
            ))}
          </g>

          {/* River and green space give the projection a sense of place. */}
          <path
            d="M 30 330 C 150 300, 210 350, 320 315 S 500 250, 600 300 S 720 275, 745 250"
            fill="none"
            stroke="#1d4756"
            strokeWidth="14"
            strokeLinecap="round"
            opacity="0.55"
          />
          <path
            d="M 30 330 C 150 300, 210 350, 320 315 S 500 250, 600 300 S 720 275, 745 250"
            fill="none"
            stroke="#2a6a7d"
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.6"
          />
          <rect x="96" y="96" width="88" height="58" rx="8" fill="#14261f" opacity="0.7" />
          <rect x="560" y="120" width="74" height="52" rx="8" fill="#14261f" opacity="0.7" />
          <text x="140" y="130" className="map__poi" textAnchor="middle">LAGOS LAGOON</text>
          <text x="597" y="150" className="map__poi" textAnchor="middle">LEKKI CONSERVATION</text>

          {points.map(({ c, x, y }) => {
            const isActive = activeIds.has(c.id);
            const isSelected = c.id === selectedId;
            const r = radius(c.customers);
            return (
              <g
                key={c.id}
                className={`map__node ${isActive ? "is-active" : ""} ${isSelected ? "is-selected" : ""}`}
                onClick={() => onSelect(c.id)}
                onMouseEnter={() => setHovered(c.id)}
                onMouseLeave={() => setHovered((h) => (h === c.id ? null : h))}
                onFocus={() => setHovered(c.id)}
                onBlur={() => setHovered((h) => (h === c.id ? null : h))}
                role="button"
                tabIndex={0}
                aria-label={`${c.name}, ${isActive ? "outage reported" : "normal service"}`}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(c.id);
                  }
                }}
              >
                {isActive && <circle cx={x} cy={y} r={r + 12} className="map__pulse" />}
                <circle cx={x} cy={y} r={r + 7} className="map__halo" />
                <circle cx={x} cy={y} r={r} className="map__dot" />
                {isSelected && <circle cx={x} cy={y} r={r + 5} className="map__selected-ring" />}
                <text x={x} y={y + r + 15} className="map__label" textAnchor="middle">
                  {c.name}
                </text>
              </g>
            );
          })}
        </svg>

        {hoveredCommunity && hoveredPoint && (
          <div
            className="map__tooltip"
            style={{
              left: `${(hoveredPoint.x / W) * 100}%`,
              top: `${(hoveredPoint.y / H) * 100}%`,
            }}
          >
            <strong>{hoveredCommunity.name}</strong>
            <span>{hoveredCommunity.region} · {hoveredCommunity.utility}</span>
            <span>{compact(hoveredCommunity.customers)} customers</span>
            {hoveredOutage ? (
              <span className="map__tooltip-alert">
                {hoveredOutage.zone ? `${hoveredOutage.zone} · ` : ""}
                Outage since {relTime(hoveredOutage.startedMs)} · {duration(hoveredOutage.durationMin)}
              </span>
            ) : (
              <span className="map__tooltip-ok">
                Normal service{hoveredCommunity.lastRestoredMs ? ` · restored ${relTime(hoveredCommunity.lastRestoredMs)}` : ""}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="map__legend">
        <span className="map__legend-item">
          <i className="map__swatch map__swatch--ok" /> Normal service
        </span>
        <span className="map__legend-item">
          <i className="map__swatch map__swatch--out" /> Outage reported
        </span>
        <span className="map__legend-item map__legend-note">Dot size = customers served</span>
      </div>
    </div>
  );
}
