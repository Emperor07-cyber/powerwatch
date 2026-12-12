import { useEffect, useMemo, useRef, useState } from "react";
import { submitReport } from "./api";
import { CAUSE_LABELS, duration, fromWATInput, relTime, toWATInput } from "./format";
import type { Community, Outage } from "./types";
import { Spinner } from "./ui";

const CAUSE_OPTIONS = ["weather", "equipment", "vegetation", "wildlife", "overload", "planned", "unknown"];

export function ReportSheet({
  open,
  onClose,
  communities,
  zones,
  active,
  initialCommunity,
  initialKind,
  initialZone,
  onSubmitted,
}: {
  open: boolean;
  onClose: () => void;
  communities: Community[];
  zones: string[];
  active: Outage[];
  initialCommunity: string;
  initialKind: "outage" | "restoration";
  initialZone: string;
  onSubmitted: (message: string) => void;
}) {
  const [kind, setKind] = useState<"outage" | "restoration">(initialKind);
  const [communityId, setCommunityId] = useState(initialCommunity);
  const [zone, setZone] = useState(initialZone);
  const [startedAt, setStartedAt] = useState(toWATInput(Date.now()));
  const [cause, setCause] = useState("unknown");
  const [affected, setAffected] = useState("");
  const [reporter, setReporter] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstField = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (!open) return;
    setKind(initialKind);
    setCommunityId(initialCommunity || communities[0]?.id || "");
    setZone(initialZone);
    setStartedAt(toWATInput(Date.now()));
    setCause("unknown");
    setAffected("");
    setError(null);
    setBusy(false);
    const t = setTimeout(() => firstField.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [open, initialKind, initialCommunity, initialZone, communities]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  const community = communities.find((c) => c.id === communityId) ?? null;
  const openOutage = useMemo(() => {
    const open = active.filter((o) => o.communityId === communityId);
    const wanted = zone.trim().toLowerCase();
    return open.find((o) => wanted && o.zone?.toLowerCase() === wanted) ?? open[0] ?? null;
  }, [active, communityId, zone]);

  if (!open) return null;

  const restorationBlocked = kind === "restoration" && !openOutage;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const atMs = fromWATInput(startedAt);
    if (!Number.isFinite(atMs)) {
      setError("Choose a valid date and time.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await submitReport({
        communityId,
        zone: zone.trim(),
        kind,
        startedAt: new Date(atMs).toISOString(),
        cause,
        affected: affected === "" ? 0 : Number(affected),
        reporter,
        notes,
      });
      const name = community?.name ?? "your community";
      const where = zone.trim() ? `${name} · ${zone.trim()}` : name;
      onSubmitted(
        result.merged
          ? `This outage is already logged in ${where} — your report added a confirmation.`
          : kind === "outage"
            ? `Outage reported in ${where}. Neighbours can now confirm it.`
            : `Restoration logged for ${where}. Reliability figures updated.`,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send that report.");
      setBusy(false);
    }
  }

  return (
    <div className="sheet-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="report-title">
        <header className="sheet__head">
          <div>
            <p className="eyebrow">Community report</p>
            <h2 id="report-title">What's happening on the grid?</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close report form">
            ✕
          </button>
        </header>

        <form className="sheet__body" onSubmit={handleSubmit}>
          <div className="field">
            <span className="field__label">Report type</span>
            <div className="choice">
              <button
                type="button"
                className={`choice__option ${kind === "outage" ? "is-active" : ""}`}
                onClick={() => setKind("outage")}
              >
                <strong>Power is out</strong>
                <span>Start a new outage report</span>
              </button>
              <button
                type="button"
                className={`choice__option ${kind === "restoration" ? "is-active" : ""}`}
                onClick={() => setKind("restoration")}
              >
                <strong>Power is back</strong>
                <span>Log a restoration time</span>
              </button>
            </div>
          </div>

          <label className="field">
            <span className="field__label">Community</span>
            <select
              ref={firstField}
              className="input"
              value={communityId}
              onChange={(e) => setCommunityId(e.target.value)}
              required
            >
              {communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {c.region}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span className="field__label">
              Street, estate or feeder <span className="field__hint">optional</span>
            </span>
            <input
              className="input"
              list="powerwatch-zones"
              maxLength={60}
              placeholder="e.g. Alapere, Ojota Road feeder"
              value={zone}
              onChange={(e) => setZone(e.target.value)}
            />
            <datalist id="powerwatch-zones">
              {zones.map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
            <span className="field__hint">
              {zone.trim()
                ? `Logged against ${zone.trim()} only — ${community?.name ?? "the community"} is not marked out as a whole.`
                : "Name the street if only part of the community lost power. Leave blank only if the whole area is out."}
            </span>
          </label>

          {kind === "restoration" && (
            <div className={`inline-note ${restorationBlocked ? "inline-note--warn" : ""}`}>
              {openOutage ? (
                <>
                  Open outage{openOutage.zone ? ` on ${openOutage.zone}` : ""}: started{" "}
                  {relTime(openOutage.startedMs)}, running{" "}
                  <strong>{duration(openOutage.durationMin)}</strong>, {openOutage.affected.toLocaleString()} customers
                  affected.
                </>
              ) : (
                <>No open outage is logged here. Report the outage first, then log the restoration.</>
              )}
            </div>
          )}

          <label className="field">
            <span className="field__label">
              {kind === "outage" ? "When did it start?" : "When did power return?"}{" "}
              <span className="field__hint">Lagos time (WAT)</span>
            </span>
            <input
              className="input"
              type="datetime-local"
              value={startedAt}
              max={toWATInput(Date.now())}
              onChange={(e) => setStartedAt(e.target.value)}
              required
            />
            <span className="field__hint">
              Entered as West Africa Time (UTC+1) — the same clock the rest of PowerWatch shows.
            </span>
          </label>

          <div className="field">
            <span className="field__label">Suspected cause</span>
            <div className="chips">
              {CAUSE_OPTIONS.map((value) => (
                <button
                  type="button"
                  key={value}
                  className={`chip ${cause === value ? "is-active" : ""}`}
                  onClick={() => setCause(value)}
                >
                  {CAUSE_LABELS[value]}
                </button>
              ))}
            </div>
          </div>

          {kind === "outage" && (
            <label className="field">
              <span className="field__label">
                Customers affected <span className="field__hint">optional estimate</span>
              </span>
              <input
                className="input"
                type="number"
                min={1}
                max={community?.customers ?? 1_000_000}
                placeholder={community ? `up to ${community.customers.toLocaleString()}` : "e.g. 240"}
                value={affected}
                onChange={(e) => setAffected(e.target.value)}
              />
              <span className="field__hint">
                Leave blank and we'll estimate {zone.trim() ? "2%" : "8%"} of{" "}
                {community?.name ?? "the community"}.
              </span>
            </label>
          )}

          <div className="field-row">
            <label className="field">
              <span className="field__label">Your name <span className="field__hint">optional</span></span>
              <input
                className="input"
                maxLength={60}
                placeholder="Neighbour, block captain…"
                value={reporter}
                onChange={(e) => setReporter(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field__label">Notes <span className="field__hint">optional</span></span>
              <input
                className="input"
                maxLength={400}
                placeholder="Street, landmarks, what you saw…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
          </div>

          {error && <div className="alert">{error}</div>}

          <div className="sheet__foot">
            <p className="sheet__disclaimer">
              Reports are public and help neighbours and local crews. No account needed.
            </p>
            <button type="submit" className="btn btn--primary" disabled={busy || restorationBlocked}>
              {busy ? <Spinner label="Sending" /> : kind === "outage" ? "Report outage" : "Log restoration"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
