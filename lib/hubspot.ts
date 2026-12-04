import type { ClientConfig } from "./clients";

// HubSpot Private App token (Settings → Integrations → Private Apps; scope:
// "forms"). Lead events of type "hubspot_form" are counted straight from
// HubSpot's form submission records, so they include history from before the
// event was added and don't depend on anything firing on the client's site.

const API = "https://api.hubapi.com";
const DAY = 86_400_000;

export class HubspotError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function hubspot<T>(token: string, path: string, params: Record<string, string | number> = {}): Promise<T> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const res = await fetch(`${API}${path}${qs.toString() ? `?${qs}` : ""}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = text.slice(0, 240);
    try {
      const body = JSON.parse(text) as { message?: string };
      message = body.message || message;
    } catch { /* plain text */ }
    if (res.status === 401) message = "HubSpot rejected the token. Create a new Private App in Settings → Integrations → Private Apps and paste its token.";
    if (res.status === 403) message = `The HubSpot token is missing a permission (${message}). Give the Private App the "forms" scope.`;
    if (res.status === 429) message = "HubSpot is rate limiting requests. Wait a minute and try again.";
    throw new HubspotError(message, res.status);
  }
  return (await res.json()) as T;
}

export function hubspotAuth(config: ClientConfig) {
  const h = config.integrations.hubspot;
  return h?.enabled && h.apiToken ? { token: h.apiToken, timezone: h.timezone || "America/New_York" } : null;
}

export async function getAccountInfo(token: string) {
  const data = await hubspot<{ portalId?: number; timeZone?: string }>(token, "/account-info/v3/details");
  if (!data.portalId) throw new HubspotError("HubSpot didn't return account details for that token.", 404);
  return { portalId: String(data.portalId), timezone: data.timeZone || "" };
}

export interface HubspotForm { id: string; name: string }

export async function listForms(token: string): Promise<HubspotForm[]> {
  const all: HubspotForm[] = [];
  let after: string | undefined;
  for (let page = 1; page <= 20; page++) {
    const data = await hubspot<{ results?: { id: string; name: string }[]; paging?: { next?: { after?: string } } }>(
      token,
      "/marketing/v3/forms",
      { limit: 100, ...(after ? { after } : {}) }
    );
    all.push(...(data.results || []).map((f) => ({ id: f.id, name: f.name })));
    after = data.paging?.next?.after;
    if (!after) break;
  }
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

interface RawSubmission {
  submittedAt: number; // epoch ms
  pageUrl?: string;
}

// Every submission of one form, newest first, down to (and a little past) startAt.
async function formSubmissions(token: string, formId: string, startAt: number): Promise<RawSubmission[]> {
  const all: RawSubmission[] = [];
  let after: string | undefined;
  for (let page = 1; page <= 100; page++) {
    const data = await hubspot<{ results?: RawSubmission[]; paging?: { next?: { after?: string } } }>(
      token,
      `/form-integrations/v1/submissions/forms/${formId}`,
      { limit: 50, ...(after ? { after } : {}) }
    );
    const rows = data.results || [];
    all.push(...rows);
    const oldest = rows[rows.length - 1]?.submittedAt;
    after = data.paging?.next?.after;
    if (!after || (oldest !== undefined && oldest < startAt)) break;
  }
  return all;
}

// HubSpot doesn't attach UTM source/medium to legacy form submissions, only
// the landing page URL. Read utm_source/utm_medium off it when the page itself
// carries them; otherwise fall back to the referring page's host via "direct".
function sourceMedium(pageUrl: string | undefined): string {
  if (!pageUrl) return "(direct) / (none)";
  try {
    const url = new URL(pageUrl);
    const source = url.searchParams.get("utm_source");
    const medium = url.searchParams.get("utm_medium");
    if (source) return `${source} / ${medium || "(not set)"}`;
    return "(direct) / (none)";
  } catch {
    return "(direct) / (none)";
  }
}

// A day (YYYY-MM-DD) in the given timezone, and day arithmetic on it.
function dayIn(timezone: string, date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
function shiftDay(day: string, by: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY).toISOString().slice(0, 10);
}

// Submissions per day between two days, inclusive, in the account's timezone.
export async function dailySubmissions(auth: NonNullable<ReturnType<typeof hubspotAuth>>, formId: string, from: string, to: string) {
  // Ask one day past the start so a late-evening submission on `from` (in the
  // account's timezone, which can trail UTC) isn't missed by the epoch cutoff.
  const startAt = Date.parse(`${shiftDay(from, -1)}T00:00:00Z`);
  const rows = await formSubmissions(auth.token, formId, startAt);
  const byDay = new Map<string, { count: number; sources: Map<string, number> }>();
  for (const row of rows) {
    const day = dayIn(auth.timezone, new Date(row.submittedAt));
    if (day < from || day > to) continue;
    const entry = byDay.get(day) || { count: 0, sources: new Map() };
    entry.count++;
    const source = sourceMedium(row.pageUrl);
    entry.sources.set(source, (entry.sources.get(source) || 0) + 1);
    byDay.set(day, entry);
  }
  return byDay;
}

// The funnel's lead-event result for a HubSpot form, in the same shape as the
// GA4 and GHL ones: the last `days` complete days (ending `lagDays` back), the
// period before it, a daily series, and the top sources.
export async function hubspotGoalResult(auth: NonNullable<ReturnType<typeof hubspotAuth>>, formId: string, days: number, lagDays: number) {
  const end = shiftDay(dayIn(auth.timezone, new Date()), -lagDays);
  const start = shiftDay(end, -(days - 1));
  const previousStart = shiftDay(start, -days);
  const byDay = await dailySubmissions(auth, formId, previousStart, end);

  let count = 0;
  let previousCount = 0;
  const daily: { date: string; count: number }[] = [];
  const sources = new Map<string, number>();
  for (let day = start; day <= end; day = shiftDay(day, 1)) daily.push({ date: day, count: byDay.get(day)?.count || 0 });
  for (const [day, entry] of byDay) {
    if (day < start) {
      previousCount += entry.count;
      continue;
    }
    count += entry.count;
    for (const [source, n] of entry.sources) sources.set(source, (sources.get(source) || 0) + n);
  }

  return {
    count,
    previousCount,
    change: previousCount > 0 ? Math.round(((count - previousCount) / previousCount) * 100) : null,
    daily,
    sources: [...sources].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([source, n]) => ({ source, count: n })),
  };
}
