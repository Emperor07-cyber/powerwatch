import type { ReactNode } from "react";
import { gradeTone } from "./format";

export function Panel({
  children,
  title,
  subtitle,
  action,
  className = "",
  flush = false,
}: {
  children: ReactNode;
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section className={`panel ${flush ? "panel--flush" : ""} ${className}`}>
      {(title || action) && (
        <header className="panel__head">
          <div>
            {title && <h2 className="panel__title">{title}</h2>}
            {subtitle && <p className="panel__subtitle">{subtitle}</p>}
          </div>
          {action && <div className="panel__action">{action}</div>}
        </header>
      )}
      <div className="panel__body">{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  note,
  tone = "default",
  icon,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: "default" | "warn" | "good" | "critical";
  icon?: ReactNode;
}) {
  return (
    <div className={`stat stat--${tone}`}>
      <div className="stat__label">
        {icon && <span className="stat__icon">{icon}</span>}
        {label}
      </div>
      <div className="stat__value">{value}</div>
      {note && <div className="stat__note">{note}</div>}
    </div>
  );
}

export function GradeBadge({ grade, size = "md" }: { grade: string; size?: "sm" | "md" }) {
  return (
    <span className={`grade grade--${gradeTone(grade)} grade--${size}`} title={`Reliability grade ${grade}`}>
      {grade}
    </span>
  );
}

export function Badge({
  children,
  tone = "neutral",
  dot = false,
}: {
  children: ReactNode;
  tone?: "neutral" | "warn" | "good" | "bad" | "info";
  dot?: boolean;
}) {
  return (
    <span className={`badge badge--${tone}`}>
      {dot && <span className="badge__dot" />}
      {children}
    </span>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label?: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={`segmented__option ${o.value === value ? "is-active" : ""}`}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function CommunityPicker({
  value,
  onChange,
  communities,
}: {
  value: string;
  onChange: (id: string) => void;
  communities: { id: string; name: string }[];
}) {
  return (
    <select
      className="input input--select"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Choose community"
    >
      <option value="all">All communities</option>
      {communities.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <span className="loading__dot" />
      <span className="loading__dot" />
      <span className="loading__dot" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
