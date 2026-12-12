import { useCallback, useEffect, useRef, useState } from "react";
import { API_BASE, api, confirmOutage, sweepStaleOutages } from "./api";
import type { Bootstrap, LiveEvent, PatternsResponse, Reliability } from "./types";
import { LiveView } from "./LiveView";
import { CommunitiesView } from "./CommunitiesView";
import { ReliabilityView } from "./ReliabilityView";
import { PatternsView } from "./PatternsView";
import { ReportSheet } from "./ReportSheet";
import { Spinner } from "./ui";
import { relTime } from "./format";

type Tab = "live" | "communities" | "reliability" | "patterns";

const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: "live", label: "Live grid", hint: "Outages right now" },
  { id: "communities", label: "Communities", hint: "Reliability ranking" },
  { id: "reliability", label: "Reliability", hint: "Generated reports" },
  { id: "patterns", label: "Patterns", hint: "Seasonality & causes" },
];

export default function App() {
  const [tab, setTab] = useState<Tab>("live");
  const [days, setDays] = useState(90);
  const [patternDays, setPatternDays] = useState(365);
  const [community, setCommunity] = useState("all");
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [reliability, setReliability] = useState<Reliability | null>(null);
  const [patterns, setPatterns] = useState<PatternsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [connected, setConnected] = useState(false);
  const [liveEvents, setLiveEvents] = useState<LiveEvent[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportKind, setReportKind] = useState<"outage" | "restoration">("outage");
  const [reportTarget, setReportTarget] = useState("");
  const [reportZone, setReportZone] = useState("");
  const [now, setNow] = useState(Date.now());
  const socketRef = useRef<WebSocket | null>(null);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    api
      .bootstrap()
      .then((data) => {
        if (!cancelled) {
          setBootstrap(data);
          setError(null);
        }
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [version]);

  const needsReliability = tab === "reliability" || tab === "communities";
  // The community table always ranks every community, even if a report is scoped to one.
  const reliabilityScope = tab === "communities" ? "all" : community;
  useEffect(() => {
    if (!needsReliability) return;
    let cancelled = false;
    api
      .reliability(days, reliabilityScope)
      .then((data) => !cancelled && setReliability(data))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [needsReliability, days, reliabilityScope, version]);

  useEffect(() => {
    if (tab !== "patterns") return;
    let cancelled = false;
    api
      .patterns(patternDays, community)
      .then((data) => !cancelled && setPatterns(data))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [tab, patternDays, community, version]);

  // Live connection: pushes new reports and restorations as they happen.
  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    const connect = () => {
      if (closed) return;
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const socket = new WebSocket(`${proto}://${location.host}${API_BASE}/ws`);
      socketRef.current = socket;

      socket.onopen = () => {
        attempt = 0;
        setConnected(true);
      };
      socket.onclose = () => {
        setConnected(false);
        if (closed) return;
        attempt = Math.min(attempt + 1, 6);
        retry = setTimeout(connect, Math.min(1000 * 2 ** attempt, 15000));
      };
      socket.onerror = () => socket.close();
      socket.onmessage = (event) => {
        let msg: { type?: string; outage?: LiveEvent["outage"]; at?: number };
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg.type === "heartbeat") {
          setConnected(true);
          return;
        }
        if (msg.type === "outage:stale") {
          refresh();
          return;
        }
        if (!msg.outage) return;
        const kind: LiveEvent["kind"] =
          msg.type === "outage:new" ? "new" : msg.type === "outage:restored" ? "restored" : "confirmed";
        const item: LiveEvent = { kind, outage: msg.outage, at: msg.at ?? Date.now() };
        setLiveEvents((prev) => [item, ...prev].slice(0, 12));
        if (kind !== "confirmed") {
          const place = [item.outage.community?.name ?? "community", item.outage.zone]
            .filter(Boolean)
            .join(" · ");
          setToast(kind === "new" ? `New outage · ${place}` : `Restored · ${place}`);
        }
        refresh();
      };
    };

    connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      const socket = socketRef.current;
      if (!socket) return;
      // Closing a socket mid-handshake logs a browser warning; defer until open.
      if (socket.readyState === WebSocket.CONNECTING) {
        socket.onopen = () => socket.close();
      } else {
        socket.close();
      }
    };
  }, [refresh]);

  // Deployed, each request can reach a different function instance, so a broadcast
  // over the WebSocket only reaches clients on the same instance. Refresh on a
  // timer instead of depending on it, and catch up when a background tab returns.
  useEffect(() => {
    const POLL_MS = 20_000;
    const tick = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const interval = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  const openReport = (kind: "outage" | "restoration", communityId?: string, zone?: string) => {
    setReportKind(kind);
    setReportTarget(communityId ?? (community !== "all" ? community : selectedId ?? ""));
    setReportZone(zone ?? "");
    setReportOpen(true);
  };

  const handleConfirm = async (id: number) => {
    try {
      await confirmOutage(id);
      setToast("Confirmation added — thanks for the ground truth.");
      refresh();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not confirm that outage.");
    }
  };

  const handleSweep = async () => {
    try {
      const closed = await sweepStaleOutages();
      setToast(
        closed
          ? `Cleared ${closed} outage${closed === 1 ? "" : "s"} left open without a restoration report.`
          : "No stale outages to clear.",
      );
      refresh();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not clear stale outages.");
    }
  };

  const pickCommunityForReport = (id: string) => openReport("outage", id);

  const activeTab = TABS.find((t) => t.id === tab)!;

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__inner">
          <button
            type="button"
            className="brand"
            onClick={() => setTab("live")}
            aria-label="PowerWatch home"
          >
            <span className="brand__mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20">
                <path d="M14 2 4 14h6l-1 8 10-12h-6l1-8Z" fill="currentColor" />
              </svg>
            </span>
            <span className="brand__text">
              <strong>PowerWatch</strong>
              <small>Outage intelligence · Lagos</small>
            </span>
          </button>

          <nav className="nav" aria-label="Primary">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`nav__link ${tab === t.id ? "is-active" : ""}`}
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                title={t.hint}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div className="topbar__right">
            <span className={`conn ${connected ? "is-live" : ""}`} title={connected ? "Live connection active" : "Reconnecting"}>
              <span className="conn__dot" />
              <span className="conn__label">{connected ? "Live" : "Offline"}</span>
            </span>
            <button type="button" className="btn btn--primary" onClick={() => openReport("outage")}>
              <span aria-hidden="true">＋</span> Report outage
            </button>
          </div>
        </div>
      </header>

      <main className="main">
        {error && (
          <div className="alert alert--page" role="alert">
            <span>{error}</span>
            <button type="button" className="btn btn--small btn--ghost" onClick={refresh}>
              Retry
            </button>
          </div>
        )}

        {!bootstrap ? (
          <div className="boot">
            <Spinner label="Loading PowerWatch" />
            <p>Connecting to the grid feed…</p>
          </div>
        ) : (
          <>
            {tab === "live" && (
              <LiveView
                data={bootstrap}
                now={now}
                liveEvents={liveEvents}
                connected={connected}
                selectedId={selectedId}
                onSelectCommunity={(id) => setSelectedId((cur) => (cur === id ? null : id))}
                onReport={openReport}
                onConfirm={handleConfirm}
                onSweep={handleSweep}
              />
            )}

            {tab === "communities" &&
              (reliability ? (
                <CommunitiesView
                  scores={reliability.communities}
                  days={days}
                  onPick={(id) => {
                    setCommunity(id);
                    setTab("reliability");
                  }}
                  onReport={pickCommunityForReport}
                />
              ) : (
                <div className="boot">
                  <Spinner label="Loading communities" />
                </div>
              ))}

            {tab === "reliability" &&
              (reliability ? (
                <ReliabilityView
                  data={reliability}
                  days={days}
                  onDays={setDays}
                  community={community}
                  onCommunity={setCommunity}
                  communities={bootstrap.communities}
                  onReport={(id) => openReport("outage", id)}
                />
              ) : (
                <div className="boot">
                  <Spinner label="Building reliability report" />
                </div>
              ))}

            {tab === "patterns" &&
              (patterns ? (
                <PatternsView
                  data={patterns}
                  days={patternDays}
                  onDays={setPatternDays}
                  community={community}
                  onCommunity={setCommunity}
                  communities={bootstrap.communities}
                />
              ) : (
                <div className="boot">
                  <Spinner label="Analysing outage patterns" />
                </div>
              ))}
          </>
        )}
      </main>

      <footer className="footer">
        <div>
          <strong>PowerWatch</strong> · community-sourced outage intelligence for {bootstrap?.stats.communities ?? 12} Lagos communities
        </div>
        <div className="footer__meta">
          {bootstrap ? `${bootstrap.stats.customers.toLocaleString()} customers tracked` : ""} · seeded demonstration dataset ·
          not an official utility feed · last sync {bootstrap ? relTime(bootstrap.now, now) : "—"}
        </div>
      </footer>

      <ReportSheet
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        communities={bootstrap?.communities ?? []}
        zones={bootstrap?.zones ?? []}
        active={bootstrap?.active ?? []}
        initialCommunity={reportTarget || bootstrap?.communities[0]?.id || ""}
        initialKind={reportKind}
        initialZone={reportZone}
        onSubmitted={(message) => {
          setToast(message);
          refresh();
        }}
      />

      {toast && (
        <div className="toast" role="status">
          <span className="toast__dot" />
          {toast}
        </div>
      )}

      <span className="sr-only" aria-live="polite">
        {activeTab.label} view
      </span>
    </div>
  );
}
