import { useMemo, useState } from "react";
import type { CommunityScore } from "./types";
import { duration, nf } from "./format";
import { Badge, GradeBadge, Panel, Segmented } from "./ui";

type SortKey = "saidi" | "saifi" | "outageCount" | "name";

export function CommunitiesView({
  scores,
  days,
  onPick,
  onReport,
}: {
  scores: CommunityScore[];
  days: number;
  onPick: (id: string) => void;
  onReport: (communityId: string) => void;
}) {
  const [sort, setSort] = useState<SortKey>("saidi");
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const filtered = scores.filter((s) => {
      if (!query.trim()) return true;
      const q = query.toLowerCase();
      return (
        s.name.toLowerCase().includes(q) ||
        s.region.toLowerCase().includes(q) ||
        s.utility.toLowerCase().includes(q)
      );
    });
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "outageCount") return b.outageCount - a.outageCount;
      if (sort === "saifi") return b.saifi - a.saifi;
      return b.saidi - a.saidi;
    });
    return sorted;
  }, [scores, sort, query]);

  const worstSaidi = Math.max(1, ...scores.map((s) => s.saidi));

  return (
    <div className="view">
      <Panel
        title="Community reliability"
        subtitle={`Outage performance across the last ${days} days. Lower is better.`}
        action={
          <div className="toolbar">
            <input
              className="input input--search"
              placeholder="Search community, region, utility"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search communities"
            />
            <Segmented
              label="Sort communities"
              value={sort}
              onChange={(v) => setSort(v as SortKey)}
              options={[
                { value: "saidi", label: "SAIDI" },
                { value: "saifi", label: "SAIFI" },
                { value: "outageCount", label: "Outages" },
                { value: "name", label: "A–Z" },
              ]}
            />
          </div>
        }
        flush
      >
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Community</th>
                <th className="num">Customers</th>
                <th className="num">Outages</th>
                <th className="num">SAIDI</th>
                <th className="num col-hide-sm">SAIFI</th>
                <th className="num col-hide-sm">CAIDI</th>
                <th className="num col-hide-sm">Longest</th>
                <th>Grade</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td>
                    <button type="button" className="row-link" onClick={() => onPick(s.id)}>
                      {s.name}
                    </button>
                    <div className="cell-sub">
                      {s.region} · {s.utility}
                      {s.ongoing > 0 && (
                        <span className="cell-flag">
                          <Badge tone="warn" dot>
                            {s.ongoing} open
                          </Badge>
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="num">{nf(s.customers)}</td>
                  <td className="num">{nf(s.outageCount)}</td>
                  <td className="num">
                    <div className="metric-cell">
                      <span>{nf(s.saidi)}</span>
                      <div className="metric-bar">
                        <div
                          className="metric-bar__fill"
                          style={{ width: `${Math.min(100, (s.saidi / worstSaidi) * 100)}%` }}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="num col-hide-sm">{s.saifi.toFixed(2)}</td>
                  <td className="num col-hide-sm">{duration(s.caidi)}</td>
                  <td className="num col-hide-sm">{duration(s.longestMin)}</td>
                  <td>
                    <GradeBadge grade={s.grade} />
                  </td>
                  <td className="num">
                    <button
                      type="button"
                      className="btn btn--small btn--ghost"
                      onClick={() => onReport(s.id)}
                      title={`Report an outage in ${s.name}`}
                    >
                      Report
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="table-empty">
                    No communities match “{query}”.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className="table-foot">
          <span>
            <strong>SAIDI</strong> minutes lost per customer · <strong>SAIFI</strong> interruptions per customer ·{" "}
            <strong>CAIDI</strong> average restoration
          </span>
          <span>
            Grades: A &lt; 120 · B &lt; 240 · C &lt; 400 · D &lt; 600 · F ≥ 600 SAIDI minutes
          </span>
        </footer>
      </Panel>
    </div>
  );
}
