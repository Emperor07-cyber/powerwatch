import { API_BASE } from "./api";
import type { Community, Reliability } from "./types";
import { CAUSE_LABELS, PERIOD_OPTIONS, compact, dateStamp, duration, nf, relTime } from "./format";
import { Badge, CommunityPicker, Empty, GradeBadge, Panel, Segmented, Stat } from "./ui";
import { BarList, ColumnChart, TrendChart } from "./charts";

function buildNarrative(data: Reliability): { headline: string; paragraphs: string[]; findings: string[] } {
  const { overall, community, days, communities, notable, totalOutages } = data;
  const worst = [...communities].sort((a, b) => b.saidi - a.saidi)[0];
  const strongest = [...communities].sort((a, b) => a.saidi - b.saidi)[0];

  if (community) {
    const headline = `${community.name} reliability, last ${days} days`;
    const paragraphs = [
      `${community.name} (${community.region}, served by ${community.utility}) recorded ${nf(overall.outageCount)} outages in the reporting period, interrupting ${nf(overall.customerInterruptions)} customer connections for a combined ${compact(overall.customerMinutes)} customer-minutes. That works out to SAIDI ${nf(overall.saidi)} minutes and SAIFI ${overall.saifi.toFixed(2)} per customer, with an average restoration of ${duration(overall.caidi)} (CAIDI).`,
      `Service availability (ASAI) held at ${overall.asai.toFixed(3)}%. The longest single event ran ${duration(overall.longestMin)}, and the least reliable month on record was ${
        [...data.series].sort((a, b) => b.saidi - a.saidi)[0]?.label ?? "—"
      }. Based on SAIDI thresholds this places ${community.name} in grade ${overall.grade}.`,
    ];
    const findings: string[] = [];
    if (notable[0]) {
      findings.push(
        `Largest impact: ${dateStamp(notable[0].startedMs)} — ${nf(notable[0].affected)} customers, ${duration(notable[0].durationMin)} (${CAUSE_LABELS[notable[0].cause]}).`,
      );
    }
    findings.push(
      `${nf(overall.outageCount)} events across ${nf(community.customers)} customers equals roughly ${
        overall.outageCount ? (community.customers / overall.outageCount).toFixed(0) : "∞"
      } customers per event.`,
    );
    findings.push(
      overall.saidi < 240
        ? "Reliability is within a comfortable operating band — maintain vegetation trimming and pole inspections."
        : "Reliability is below target — prioritise feeder inspection, vegetation management and recloser coordination.",
    );
    return { headline, paragraphs, findings };
  }

  const headline = `Network reliability, last ${days} days`;
  const paragraphs = [
    `Across ${nf(communities.length)} communities serving ${compact(overall.customers)} customers, ${nf(totalOutages)} outages were reported in the period, interrupting ${nf(overall.customerInterruptions)} connections for ${compact(overall.customerMinutes)} customer-minutes. Network SAIDI is ${nf(overall.saidi)} minutes and SAIFI is ${overall.saifi.toFixed(2)}, giving a CAIDI of ${duration(overall.caidi)} and ASAI of ${overall.asai.toFixed(3)}%.`,
    worst
      ? `${worst.name} is the weakest performer at SAIDI ${nf(worst.saidi)} (grade ${worst.grade}), while ${strongest?.name} leads at ${nf(strongest?.saidi ?? 0)} (grade ${strongest?.grade}). The ${nf(communities.filter((c) => c.grade === "D" || c.grade === "F").length)} lowest-graded communities account for ${nf(
          [...communities]
            .sort((a, b) => b.saidi - a.saidi)
            .filter((c) => c.grade === "D" || c.grade === "F")
            .reduce((s, c) => s + c.customerMinutes, 0),
        )} customer-minutes of interruption.`
      : "No communities reported outages in this period.",
  ];
  const findings = communities.slice(0, 3).map(
    (c) =>
      `${c.name}: ${nf(c.outageCount)} outages, SAIDI ${nf(c.saidi)} min, longest ${duration(c.longestMin)} — grade ${c.grade}.`,
  );
  return { headline, paragraphs, findings };
}

export function ReliabilityView({
  data,
  days,
  onDays,
  community,
  onCommunity,
  communities,
  onReport,
}: {
  data: Reliability;
  days: number;
  onDays: (days: number) => void;
  community: string;
  onCommunity: (id: string) => void;
  communities: Community[];
  onReport: (communityId?: string) => void;
}) {
  const { overall, series, notable, communities: scores } = data;
  const narrative = buildNarrative(data);
  const current = data.community;
  const csvHref = `${API_BASE}/api/outages.csv?days=${days}&community=${community}`;

  return (
    <div className="view">
      <div className="view-toolbar">
        <div>
          <p className="eyebrow">Reliability report</p>
          <h1 className="view-title">{current ? current.name : "All communities"}</h1>
          <p className="view-sub">
            {current
              ? `${current.region} · ${current.utility} · ${nf(current.customers)} customers`
              : `${nf(communities.length)} communities · ${compact(overall.customers)} customers served`}
            {" · "}
            {dateStamp(data.from)} – {dateStamp(data.now)}
          </p>
        </div>
        <div className="toolbar">
          <CommunityPicker value={community} onChange={onCommunity} communities={communities} />
          <Segmented label="Reporting period" value={days} onChange={onDays} options={PERIOD_OPTIONS} />
          <a className="btn btn--ghost" href={csvHref} download>
            Export CSV
          </a>
          {current && (
            <button type="button" className="btn btn--primary" onClick={() => onReport(current.id)}>
              Report outage
            </button>
          )}
        </div>
      </div>

      <div className="stat-row stat-row--five">
        <Stat label="SAIDI" value={`${nf(overall.saidi)}`} note="minutes per customer" tone={overall.saidi > 400 ? "warn" : "default"} />
        <Stat label="SAIFI" value={overall.saifi.toFixed(2)} note="interruptions per customer" />
        <Stat label="CAIDI" value={duration(overall.caidi)} note="average restoration" />
        <Stat label="ASAI" value={`${overall.asai.toFixed(3)}%`} note="service availability" tone="good" />
        <Stat label="Longest event" value={duration(overall.longestMin)} note={`${nf(overall.outageCount)} outages in period`} tone="warn" />
      </div>

      <Panel
        title="Generated summary"
        subtitle="Written from the reported data — ready to paste into a community update"
        action={<GradeBadge grade={overall.grade} />}
      >
        <article className="report">
          <h3 className="report__headline">{narrative.headline}</h3>
          {narrative.paragraphs.map((p, i) => (
            <p key={i} className="report__para">
              {p}
            </p>
          ))}
          <ul className="report__findings">
            {narrative.findings.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </article>
      </Panel>

      <div className="grid-2">
        <Panel title="SAIDI trend" subtitle="Minutes lost per customer, by month">
          {series.length > 0 ? (
            <TrendChart
              points={series.map((s) => ({ label: s.label, value: s.saidi }))}
              valueFormat={(v) => `${Math.round(v)}m`}
            />
          ) : (
            <Empty>No data for this period.</Empty>
          )}
        </Panel>
        <Panel title="Outage volume" subtitle="Reported events per month">
          <ColumnChart points={series.map((s) => ({ label: s.label, value: s.outages }))} />
        </Panel>
      </div>

      {!current && scores.length > 0 && (
        <Panel title="Community ranking" subtitle="Worst SAIDI first">
          <BarList
            items={scores.slice(0, 8).map((s) => ({
              label: `${s.name} (${s.grade})`,
              count: s.saidi,
              note: `${nf(s.outageCount)} outages`,
            }))}
            metric="duration"
          />
        </Panel>
      )}

      <Panel title="Notable events" subtitle="Ranked by customer-minutes interrupted">
        {notable.length === 0 ? (
          <Empty>No outages in this period.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table table--compact">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Community</th>
                  <th>Cause</th>
                  <th className="num">Affected</th>
                  <th className="num">Duration</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {notable.map((o) => (
                  <tr key={o.id}>
                    <td>
                      {dateStamp(o.startedMs)}
                      <span className="cell-sub">{relTime(o.startedMs, data.now)}</span>
                    </td>
                    <td>{o.community?.name ?? "—"}</td>
                    <td>{CAUSE_LABELS[o.cause]}</td>
                    <td className="num">{nf(o.affected)}</td>
                    <td className="num">{duration(o.durationMin)}</td>
                    <td>
                      {o.restoredMs ? (
                        <Badge tone="good">Restored</Badge>
                      ) : (
                        <Badge tone="warn" dot>
                          Ongoing
                        </Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
