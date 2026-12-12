import type { Bootstrap, PatternsResponse, Reliability } from "./types";

/**
 * Deployed, the API is a Vercel Function at /api/powerwatch; locally the Bun dev
 * server answers at the origin root.
 */
export const API_BASE = import.meta.env.VITE_API_BASE ?? "";

const url = (path: string) => `${API_BASE}${path}`;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const api = {
  bootstrap: () => getJson<Bootstrap>(url("/api/bootstrap")),
  reliability: (days: number, community: string) =>
    getJson<Reliability>(url(`/api/reliability?days=${days}&community=${community}`)),
  patterns: (days: number, community: string) =>
    getJson<PatternsResponse>(url(`/api/patterns?days=${days}&community=${community}`)),
};

export interface ReportPayload {
  communityId: string;
  zone: string;
  kind: "outage" | "restoration";
  startedAt: string;
  cause: string;
  affected: number;
  reporter: string;
  notes: string;
}

export interface ReportResult {
  /** True when the report corroborated an outage that was already open. */
  merged: boolean;
}

export async function submitReport(payload: ReportPayload): Promise<ReportResult> {
  const res = await fetch(url("/api/reports"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let message = `Report failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }
  const body = (await res.json().catch(() => null)) as { merged?: boolean } | null;
  return { merged: Boolean(body?.merged) };
}

export async function sweepStaleOutages(): Promise<number> {
  const res = await fetch(url("/api/outages/sweep"), { method: "POST" });
  if (!res.ok) throw new Error("Could not clear stale outages.");
  const body = (await res.json().catch(() => null)) as { closed?: number } | null;
  return Number(body?.closed ?? 0);
}

export async function confirmOutage(id: number): Promise<void> {
  const res = await fetch(url(`/api/outages/${id}/confirm`), { method: "POST" });
  if (!res.ok) throw new Error("Could not add your confirmation.");
}
