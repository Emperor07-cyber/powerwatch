import { useId } from "react";
import { compact, duration, nf, WEEKDAYS } from "./format";

/* --------------------------- area / line trend --------------------------- */

function smoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

export function TrendChart({
  points,
  color = "var(--amber)",
  height = 200,
  valueFormat = (v: number) => compact(v),
  label,
}: {
  points: { label: string; value: number }[];
  color?: string;
  height?: number;
  valueFormat?: (value: number) => string;
  label?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const W = 760;
  const H = height;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const max = Math.max(1, ...points.map((p) => p.value));
  const niceMax = max * 1.15;
  const stepX = points.length > 1 ? (W - padL - padR) / (points.length - 1) : 0;
  const coords = points.map((p, i) => ({
    x: padL + i * stepX,
    y: padT + (1 - p.value / niceMax) * (H - padT - padB),
  }));
  const line = smoothPath(coords);
  const area = line
    ? `${line} L ${coords[coords.length - 1].x} ${H - padB} L ${coords[0].x} ${H - padB} Z`
    : "";

  return (
    <div className="chart">
      {label && <div className="chart__label">{label}</div>}
      <svg viewBox={`0 0 ${W} ${H}`} className="chart__svg" role="img" aria-label={label ?? "trend"}>
        {[0, 0.5, 1].map((t) => {
          const y = padT + t * (H - padT - padB);
          return (
            <g key={t}>
              <line x1={padL} x2={W - padR} y1={y} y2={y} className="chart__grid" />
              <text x={padL - 10} y={y + 4} className="chart__axis" textAnchor="end">
                {valueFormat(niceMax * (1 - t))}
              </text>
            </g>
          );
        })}
        <defs>
          <linearGradient id={`grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.34" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {area && <path d={area} fill={`url(#grad-${uid})`} />}
        {line && <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" />}
        {coords.map((c, i) => (
          <g key={i}>
            <circle cx={c.x} cy={c.y} r="9" fill="transparent">
              <title>{`${points[i].label}: ${valueFormat(points[i].value)}`}</title>
            </circle>
            <circle cx={c.x} cy={c.y} r="3" fill={color} className="chart__point" />
            <text x={c.x} y={H - 8} className="chart__axis" textAnchor="middle">
              {points[i].label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

/* ------------------------------ column chart ----------------------------- */

export function ColumnChart({
  points,
  color = "var(--amber)",
  unit = "",
}: {
  points: { label: string; value: number }[];
  color?: string;
  unit?: string;
}) {
  const max = Math.max(1, ...points.map((p) => p.value));
  return (
    <div className="columns">
      {points.map((p) => (
        <div className="columns__col" key={p.label} title={`${p.label}: ${nf(p.value)}${unit}`}>
          <span className="columns__value">{Math.round(p.value)}</span>
          <div className="columns__track">
            <div
              className="columns__bar"
              style={{ height: `${Math.max(3, (p.value / max) * 100)}%`, background: color }}
            />
          </div>
          <span className="columns__label">{p.label}</span>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------- bar list ------------------------------- */

export function BarList({
  items,
  metric = "count",
  color = "var(--amber)",
}: {
  items: { label: string; count: number; share?: number; note?: string }[];
  metric?: "count" | "duration";
  color?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <ul className="bars">
      {items.map((item) => (
        <li className="bars__row" key={item.label}>
          <div className="bars__top">
            <span className="bars__label">{item.label}</span>
            <span className="bars__value">
              {metric === "duration" ? duration(item.count) : nf(item.count)}
              {item.note && <span className="bars__note">{item.note}</span>}
            </span>
          </div>
          <div className="bars__track">
            <div
              className="bars__fill"
              style={{ width: `${Math.max(2, (item.count / max) * 100)}%`, background: color }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/* --------------------------------- heatmap ------------------------------- */

export function OutageHeatmap({ matrix }: { matrix: number[][] }) {
  const max = Math.max(1, ...matrix.flat());
  const hours = Array.from({ length: 24 }, (_, h) => h);
  return (
    <div className="heatmap">
      <div className="heatmap__hours">
        {hours.map((h) => (
          <span key={h} className="heatmap__hour">
            {h % 3 === 0 ? String(h).padStart(2, "0") : ""}
          </span>
        ))}
      </div>
      {matrix.map((row, day) => (
        <div className="heatmap__row" key={day}>
          <span className="heatmap__day">{WEEKDAYS[day]}</span>
          <div className="heatmap__cells">
            {row.map((count, hour) => {
              const t = count / max;
              return (
                <div
                  className="heatmap__cell"
                  key={hour}
                  title={`${WEEKDAYS[day]} ${String(hour).padStart(2, "0")}:00 — ${count} outage${count === 1 ? "" : "s"}`}
                  style={{
                    background:
                      count === 0
                        ? "rgba(255,255,255,0.035)"
                        : `color-mix(in srgb, var(--amber) ${Math.round(18 + t * 82)}%, transparent)`,
                  }}
                />
              );
            })}
          </div>
        </div>
      ))}
      <div className="heatmap__legend">
        <span>Fewer</span>
        <div className="heatmap__scale">
          {[0.1, 0.3, 0.5, 0.7, 1].map((t) => (
            <span
              key={t}
              style={{ background: `color-mix(in srgb, var(--amber) ${Math.round(18 + t * 82)}%, transparent)` }}
            />
          ))}
        </div>
        <span>More outages</span>
        <span className="heatmap__max">peak {max}</span>
      </div>
    </div>
  );
}
