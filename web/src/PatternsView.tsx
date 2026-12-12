import type { Community, PatternsResponse } from "./types";
import { PERIOD_OPTIONS, duration, nf, WEEKDAYS } from "./format";
import { Badge, CommunityPicker, Empty, Panel, Segmented, Stat } from "./ui";
import { BarList, ColumnChart, OutageHeatmap, TrendChart } from "./charts";

export function PatternsView({
  data,
  days,
  onDays,
  community,
  onCommunity,
  communities,
}: {
  data: PatternsResponse;
  days: number;
  onDays: (days: number) => void;
  community: string;
  onCommunity: (id: string) => void;
  communities: Community[];
}) {
  const { patterns } = data;
  const peakHour = patterns.hourCounts.indexOf(Math.max(...patterns.hourCounts));
  const peakDay = patterns.weekdayCounts.indexOf(Math.max(...patterns.weekdayCounts));
  const topCause = patterns.causes[0];
  const current = data.community;

  if (patterns.total === 0) {
    return (
      <div className="view">
        <div className="view-toolbar">
          <div>
            <p className="eyebrow">Outage patterns</p>
            <h1 className="view-title">{current ? current.name : "All communities"}</h1>
          </div>
          <PeriodControls days={days} onDays={onDays} community={community} onCommunity={onCommunity} communities={communities} />
        </div>
        <Panel title="No outages in this window">
          <Empty>Widen the reporting period to see seasonal and time-of-day patterns.</Empty>
        </Panel>
      </div>
    );
  }

  return (
    <div className="view">
      <div className="view-toolbar">
        <div>
          <p className="eyebrow">Outage patterns</p>
          <h1 className="view-title">{current ? current.name : "All communities"}</h1>
          <p className="view-sub">
            {nf(patterns.total)} events analysed · {days} day window
          </p>
        </div>
        <PeriodControls days={days} onDays={onDays} community={community} onCommunity={onCommunity} communities={communities} />
      </div>

      <div className="stat-row">
        <Stat
          label="Peak hour"
          value={`${String(peakHour).padStart(2, "0")}:00`}
          note={`${nf(patterns.hourCounts[peakHour])} outages start in this hour`}
          tone="warn"
        />
        <Stat label="Busiest day" value={WEEKDAYS[peakDay]} note={`${nf(patterns.weekdayCounts[peakDay])} reported starts`} />
        <Stat label="Median duration" value={duration(patterns.medianDuration)} note={`Mean ${duration(patterns.avgDuration)}`} />
        <Stat
          label="Top cause"
          value={topCause ? topCause.label : "—"}
          note={topCause ? `${Math.round(topCause.share * 100)}% of events` : "No causes recorded"}
        />
      </div>

      <Panel
        title="When outages hit"
        subtitle="Reported outage starts by weekday and hour of day (Lagos local time)"
        action={<Badge tone="info">Peak {String(peakHour).padStart(2, "0")}:00–{String((peakHour + 1) % 24).padStart(2, "0")}:00</Badge>}
      >
        <OutageHeatmap matrix={patterns.hourMatrix} />
      </Panel>

      <div className="grid-2">
        <Panel title="Seasonality" subtitle="Outage starts per month">
          <ColumnChart points={patterns.monthly.map((m) => ({ label: m.label, value: m.outages }))} />
        </Panel>
        <Panel title="Restoration time trend" subtitle="Average outage length per month">
          <TrendChart
            points={patterns.monthly.map((m) => ({ label: m.label, value: m.avgDuration }))}
            color="var(--teal)"
            valueFormat={(v) => duration(v)}
          />
        </Panel>
      </div>

      <div className="grid-2">
        <Panel title="Causes" subtitle="Share of events, with average restoration">
          <BarList
            items={patterns.causes.map((c) => ({
              label: c.label,
              count: c.count,
              note: `avg ${duration(c.avgDuration)}`,
            }))}
          />
        </Panel>
        <Panel title="How long outages last" subtitle="Distribution of restoration times">
          <BarList
            items={patterns.durations.map((d) => ({ label: d.label, count: d.count }))}
            color="var(--blue)"
          />
          <p className="panel-note">
            {patterns.worstDay
              ? `Worst day in the window: ${new Date(`${patterns.worstDay.date}T12:00:00Z`).toLocaleDateString("en-US", {
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                  timeZone: "UTC",
                })} with ${nf(patterns.worstDay.count)} reported outages.`
              : ""}
          </p>
        </Panel>
      </div>

      <Panel title="Outage volume by community" subtitle="Events in the selected window, most frequent first">
        <BarList
          items={[...data.reliability]
            .sort((a, b) => b.outageCount - a.outageCount)
            .map((r) => ({
              label: r.name,
              count: r.outageCount,
              note: `grade ${r.grade}`,
            }))}
          color="var(--teal)"
        />
      </Panel>
    </div>
  );
}

function PeriodControls({
  days,
  onDays,
  community,
  onCommunity,
  communities,
}: {
  days: number;
  onDays: (days: number) => void;
  community: string;
  onCommunity: (id: string) => void;
  communities: Community[];
}) {
  return (
    <div className="toolbar">
      <CommunityPicker value={community} onChange={onCommunity} communities={communities} />
      <Segmented label="Reporting period" value={days} onChange={onDays} options={PERIOD_OPTIONS} />
    </div>
  );
}
