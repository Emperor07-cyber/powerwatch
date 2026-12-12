import type { Bootstrap, LiveEvent, Outage } from "./types";
import { CAUSE_LABELS, clock, compact, duration, nf, relTime } from "./format";
import { Badge, Empty, Panel, Stat } from "./ui";
import { MapView } from "./MapView";

/** "Ketu · Alapere" for street-scoped outages, "Ketu" for whole-community ones. */
function place(o: Outage): string {
  return [o.community?.name ?? "Unknown community", o.zone].filter(Boolean).join(" · ");
}

export function LiveView({
  data,
  now,
  liveEvents,
  connected,
  selectedId,
  onSelectCommunity,
  onReport,
  onConfirm,
  onSweep,
}: {
  data: Bootstrap;
  now: number;
  liveEvents: LiveEvent[];
  connected: boolean;
  selectedId: string | null;
  onSelectCommunity: (id: string) => void;
  onReport: (kind: "outage" | "restoration", communityId?: string, zone?: string) => void;
  onConfirm: (id: number) => void;
  onSweep: () => void;
}) {
  const { stats, active, activity, communities } = data;
  const selected = communities.find((c) => c.id === selectedId) ?? null;
  const selectedOpen = active.filter((o) => o.communityId === selectedId);
  const selectedActive = selectedOpen[0] ?? null;

  return (
    <div className="view">
      <div className="stat-row">
        <Stat
          label="Open outages"
          value={nf(stats.activeOutages)}
          note={`${stats.openCommunities} of ${stats.communities} communities`}
          tone={stats.activeOutages ? "warn" : "good"}
        />
        <Stat
          label="Customers in the dark"
          value={compact(stats.customersAffected)}
          note={`of ${compact(stats.customers)} served`}
          tone="critical"
        />
        <Stat
          label="Restored · last 24h"
          value={nf(stats.restored24h)}
          note={`${stats.outages30d} outages logged in 30 days`}
        />
        <Stat
          label="Average restoration"
          value={duration(stats.avgRestore30d)}
          note="Mean outage length, last 30 days"
          tone="good"
        />
      </div>

      <div className="live-grid">
        <Panel
          title="Service map"
          subtitle={`${communities.length} communities · ${connected ? "live" : "reconnecting"}`}
          action={
            <button type="button" className="btn btn--ghost" onClick={() => onReport("outage", selectedId ?? undefined)}>
              + Report an outage
            </button>
          }
        >
          <MapView
            communities={communities}
            active={active}
            selectedId={selectedId}
            onSelect={onSelectCommunity}
          />

          {selected && (
            <div className="map-selection">
              <div>
                <p className="map-selection__name">{selected.name}</p>
                <p className="map-selection__meta">
                  {selected.region} · {selected.utility} · {nf(selected.customers)} customers
                </p>
              </div>
              <div className="map-selection__actions">
                {selectedActive ? (
                  <>
                    <Badge tone="warn" dot>
                      Out {duration(selectedActive.durationMin)}
                    </Badge>
                    {selectedOpen.length > 1 && <Badge>{selectedOpen.length} open</Badge>}
                    <button
                      type="button"
                      className="btn btn--small btn--success"
                      onClick={() =>
                        onReport(
                          "restoration",
                          selected.id,
                          selectedOpen.length === 1 ? selectedActive.zone ?? undefined : undefined,
                        )
                      }
                    >
                      Power is back
                    </button>
                  </>
                ) : (
                  <>
                    <Badge tone="good" dot>
                      Normal
                    </Badge>
                    <button
                      type="button"
                      className="btn btn--small"
                      onClick={() => onReport("outage", selected.id)}
                    >
                      Report outage here
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </Panel>

        <div className="live-side">
          <Panel
            title="Open outages"
            subtitle="Community-reported, awaiting restoration"
            action={
              <div className="panel__actions">
                {stats.staleCandidates > 0 && (
                  <button type="button" className="btn btn--small btn--ghost" onClick={onSweep}>
                    Clear stale ({stats.staleCandidates})
                  </button>
                )}
                <span className="live-dot" data-live={connected} />
              </div>
            }
          >
            {active.length === 0 ? (
              <Empty>
                <strong>All clear.</strong> No open outages across the network right now.
                {stats.staleCandidates > 0 &&
                  ` ${stats.staleCandidates} report${stats.staleCandidates === 1 ? " has" : "s have"} been open over ${stats.staleHours}h — clear them when you're sure.`}
              </Empty>
            ) : (
              <ul className="outage-list">
                {active.map((o) => (
                  <li className="outage-card" key={o.id}>
                    <div className="outage-card__top">
                      <span className="pulse-dot" />
                      <h3>{o.community?.name ?? "Unknown community"}</h3>
                      <span className="outage-card__timer">{duration(o.durationMin)}</span>
                    </div>
                    <p className="outage-card__meta">
                      {o.zone ? `${o.zone} · ` : ""}
                      {CAUSE_LABELS[o.cause]} · since {clock(o.startedMs)} · {nf(o.affected)} customers
                    </p>
                    {o.notes && (
                      <p className="outage-card__note">
                        “{o.notes}”
                        {o.reporter && <span> — {o.reporter}</span>}
                      </p>
                    )}
                    <div className="outage-card__foot">
                      <span className="outage-card__confirms">{nf(o.confirms)} confirmed</span>
                      <div className="outage-card__actions">
                        <button type="button" className="btn btn--small btn--ghost" onClick={() => onConfirm(o.id)}>
                          I see this too
                        </button>
                        <button
                          type="button"
                          className="btn btn--small btn--success"
                          onClick={() => onReport("restoration", o.communityId, o.zone ?? undefined)}
                        >
                          Power is back
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          {liveEvents.length > 0 && (
            <Panel title="New on the wire" subtitle="Pushed over the live connection">
              <ul className="feed feed--live">
                {liveEvents.slice(0, 4).map((e) => (
                  <li key={`${e.outage.id}-${e.kind}`} className="feed__item">
                    <span className={`feed__mark feed__mark--${e.kind === "restored" ? "good" : "warn"}`} />
                    <div className="feed__body">
                      <p className="feed__title">
                        {e.kind === "confirmed"
                          ? `Another neighbour confirmed ${place(e.outage)}`
                          : e.kind === "restored"
                            ? `Power restored in ${place(e.outage)}`
                            : `New outage in ${place(e.outage)}`}
                      </p>
                      <p className="feed__meta">
                        {CAUSE_LABELS[e.outage.cause]} · {nf(e.outage.affected)} customers · {relTime(e.at, now)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel title="Recent activity" subtitle="Last 10 days across all communities">
            {activity.length === 0 ? (
              <Empty>No reports yet. Be the first to log an outage.</Empty>
            ) : (
              <ul className="feed">
                {activity.slice(0, 9).map((a) => (
                  <li key={`${a.id}-${a.kind}`} className="feed__item">
                    <span className={`feed__mark feed__mark--${a.kind === "restored" ? "good" : "warn"}`} />
                    <div className="feed__body">
                      <p className="feed__title">
                        {a.community?.name}
                        <span className={`feed__tag feed__tag--${a.kind}`}>
                          {a.kind === "restored" ? "restored" : "reported"}
                        </span>
                      </p>
                      <p className="feed__meta">
                        {CAUSE_LABELS[a.cause]} · {nf(a.affected)} affected · {relTime(a.at, now)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
