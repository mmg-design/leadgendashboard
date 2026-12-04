import { getDb } from "./db";

export type ConversionType = "pageview" | "event" | "click" | "form_submit" | "scroll_depth" | "time_on_page" | "ghl_form" | "hubspot_form";

// Trigger types the dashboard owns end-to-end (fired by our own snippet, no
// pre-existing GA4/GTM setup required). "pageview" and "event" are the two
// exceptions: pageview uses GA4's automatic page_view, and "event" reads back
// a real event a client already had instrumented before this system existed.
// "ghl_form" and "hubspot_form" aren't GA4 at all: their conversionValue is a
// GoHighLevel or HubSpot form ID, counted from that CRM's own submission
// records (see lib/ghl.ts and lib/hubspot.ts).
export const SNIPPET_TRIGGER_TYPES: ConversionType[] = ["click", "form_submit", "scroll_depth", "time_on_page"];

export interface GoalConfig {
  id: string;
  conversionType: ConversionType;
  conversionValue: string; // meaning depends on type - see each trigger's setup step
  label?: string;
  scopePagePath?: string; // optional: only fire on this page (click/form_submit/scroll_depth/time_on_page)
}

// Deterministic GA4 event name for a dashboard-owned trigger, shared between the
// tracking snippet (which fires it) and the GA4 query (which reads it back).
export function syntheticEventName(goalId: string): string {
  return `mmg_${goalId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 30)}`;
}

export interface ClientConfig {
  name: string;
  slug: string;
  domain: string;
  iconUrl?: string;
  integrations: {
    googleAnalytics?: {
      enabled: boolean;
      propertyId: string;
    };
    clarity?: {
      enabled: boolean;
      projectId: string;
      // Clarity export tokens are per project. Never sent to the browser; the
      // clients API swaps it for `hasApiToken`.
      apiToken?: string;
      hasApiToken?: boolean;
    };
    seRanking?: {
      enabled: boolean;
      projectId: string;
      auditHealthScore?: number;
    };
    // Google Search Console property, e.g. "sc-domain:example.com" or
    // "https://www.example.com/". Same service account as GA4.
    searchConsole?: {
      enabled: boolean;
      property: string;
    };
    // Webflow site API token for the Agents tab's "Apply to Webflow". Like the
    // Clarity token, it never reaches the browser (swapped for hasApiToken).
    // siteId/siteName are looked up from the token when it's saved.
    webflow?: {
      enabled: boolean;
      siteId: string;
      siteName?: string;
      apiToken?: string;
      hasApiToken?: boolean;
    };
    // The client's site code on GitHub, for agents that carry tasks out: they
    // work on a branch, the dashboard opens the pull request. previewUrl turns
    // a Cloudflare version ID into its preview address, e.g.
    // "https://{version}-ipl-website.mmgstudio.workers.dev" (Vercel previews
    // are found without it). Uses the GITHUB_AGENT_TOKEN env var.
    github?: {
      enabled: boolean;
      repo: string; // "owner/name"
      baseBranch?: string; // defaults to "main"
      dir?: string; // where the site lives in the repo ("" = the root)
      previewUrl?: string;
    };
    // Where the website is built, chosen in settings. Decides how agents work
    // on it: "github" changes the code and opens a pull request, "webflow"
    // changes the Webflow site, "other" means drafts only.
    site?: {
      platform: "webflow" | "github" | "other";
    };
    // GoHighLevel sub-account Private Integration token, for "ghl_form" lead
    // events. Never reaches the browser (swapped for hasApiToken); the name and
    // timezone are looked up from the sub-account when the token is saved.
    gohighlevel?: {
      enabled: boolean;
      locationId: string;
      locationName?: string;
      timezone?: string;
      apiToken?: string;
      hasApiToken?: boolean;
    };
    // HubSpot Private App token, for "hubspot_form" lead events. Never reaches
    // the browser (swapped for hasApiToken); the portal ID and timezone are
    // looked up from the account when the token is saved.
    hubspot?: {
      enabled: boolean;
      portalId?: string;
      timezone?: string;
      apiToken?: string;
      hasApiToken?: boolean;
    };
    clickup?: {
      enabled: boolean;
      listIds: string[];
      workspaceId?: string;
      teamMemberIds?: string[];
      engagementStartDate?: string;
    };
    // Optional: links each conversion event to its PostHog session replay list.
    // Not part of the tracking pipeline - no snippet or GA4 changes depend on
    // this being set, so it's a no-op everywhere until a client configures it.
    posthog?: {
      enabled: boolean;
      projectId: string;
      host?: string; // defaults to https://us.posthog.com
    };
    // Client feedback alerts: the Slack channel this client's comments post to
    // (blank uses SLACK_CHANNEL_ID), and whether commenters are emailed when
    // the team replies or changes a comment's status (on unless turned off).
    feedbackAlerts?: {
      slackChannel?: string;
      emailClients?: boolean;
    };
    // The site the review tool shows, when it isn't the live domain (a staging
    // build like client.webflow.io). Only the review tool uses it: Search
    // Console, Clarity, SE Ranking, backlinks and the agents stay on domain.
    reviewSite?: {
      domain: string;
    };
  };
  goals: GoalConfig[];
  actionItemsState: ActionItemsState;
  displayPrefs: DisplayPrefs;
}

// Traffic sources (grouped source keys, e.g. "linkedin") and pages (normalized
// paths) hidden from the Overview lists. Saved per client, so they're hidden
// for everyone; totals still include them.
export interface DisplayPrefs {
  hiddenSources: string[];
  hiddenPages: string[];
}

function normalizeDisplayPrefs(raw: string | null): DisplayPrefs {
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  try {
    const parsed = raw ? JSON.parse(raw) : {};
    return { hiddenSources: strings(parsed?.hiddenSources), hiddenPages: strings(parsed?.hiddenPages) };
  } catch {
    return { hiddenSources: [], hiddenPages: [] };
  }
}

export interface ActionItemsState {
  dismissed: string[]; // insight keys the user has X'd out
  order: string[]; // insight keys in the user's manual priority order
}

const EMPTY_ACTION_ITEMS_STATE: ActionItemsState = { dismissed: [], order: [] };

function normalizeActionItemsState(raw: string | null): ActionItemsState {
  if (!raw) return EMPTY_ACTION_ITEMS_STATE;
  try {
    const parsed = JSON.parse(raw);
    return {
      dismissed: Array.isArray(parsed?.dismissed) ? parsed.dismissed.filter((s: unknown) => typeof s === "string") : [],
      order: Array.isArray(parsed?.order) ? parsed.order.filter((s: unknown) => typeof s === "string") : [],
    };
  } catch {
    return EMPTY_ACTION_ITEMS_STATE;
  }
}

// Accepts either the current array shape or the legacy single-goal-object shape,
// and backfills an id for older records that predate multi-goal support.
function normalizeGoals(raw: string | null): GoalConfig[] {
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  const list: Partial<GoalConfig>[] = Array.isArray(parsed) ? parsed : [parsed];
  return list
    .filter((g) => g && g.conversionType && g.conversionValue)
    .map((g, i) => ({
      id: g.id || `goal-${i}`,
      conversionType: g.conversionType as ConversionType,
      conversionValue: g.conversionValue as string,
      label: g.label,
      scopePagePath: g.scopePagePath,
    }));
}

function rowToConfig(row: Record<string, unknown>): ClientConfig {
  return {
    name: row.name as string,
    slug: row.slug as string,
    domain: row.domain as string,
    iconUrl: (row.icon_url as string) || undefined,
    integrations: JSON.parse(row.integrations as string),
    goals: normalizeGoals(row.goals as string | null),
    actionItemsState: normalizeActionItemsState(row.action_items_state as string | null),
    displayPrefs: normalizeDisplayPrefs(row.display_prefs as string | null),
  };
}

export async function getAllClients(): Promise<ClientConfig[]> {
  const db = await getDb();
  const result = await db.execute("SELECT * FROM clients ORDER BY sort_order IS NULL, sort_order, id");
  return result.rows.map((row) => rowToConfig(row as Record<string, unknown>));
}

export async function getClient(slug: string): Promise<ClientConfig | null> {
  const db = await getDb();
  const result = await db.execute({
    sql: "SELECT * FROM clients WHERE slug = ?",
    args: [slug],
  });
  if (result.rows.length === 0) return null;
  return rowToConfig(result.rows[0] as Record<string, unknown>);
}

export async function createClient(config: Omit<ClientConfig, "goals" | "actionItemsState" | "displayPrefs">): Promise<void> {
  const db = await getDb();
  await db.execute({
    sql: "INSERT INTO clients (slug, name, domain, icon_url, integrations) VALUES (?, ?, ?, ?, ?)",
    args: [config.slug, config.name, config.domain, config.iconUrl || null, JSON.stringify(config.integrations)],
  });
}

export async function updateClient(
  slug: string,
  updates: {
    name?: string;
    domain?: string;
    iconUrl?: string;
    integrations?: ClientConfig["integrations"];
    goals?: GoalConfig[];
    actionItemsState?: ActionItemsState;
    displayPrefs?: DisplayPrefs;
  }
): Promise<void> {
  const db = await getDb();
  const current = await getClient(slug);
  if (!current) throw new Error("Client not found");

  const newName = updates.name !== undefined ? updates.name : current.name;
  const newDomain = updates.domain !== undefined ? updates.domain : current.domain;
  const newIconUrl = updates.iconUrl !== undefined ? updates.iconUrl : current.iconUrl;
  const newIntegrations = updates.integrations
    ? { ...current.integrations, ...updates.integrations }
    : current.integrations;
  const newGoals = updates.goals !== undefined ? updates.goals : current.goals;
  const newActionItemsState = updates.actionItemsState !== undefined ? updates.actionItemsState : current.actionItemsState;
  const newDisplayPrefs = updates.displayPrefs !== undefined ? normalizeDisplayPrefs(JSON.stringify(updates.displayPrefs)) : current.displayPrefs;

  await db.execute({
    sql: "UPDATE clients SET name = ?, domain = ?, icon_url = ?, integrations = ?, goals = ?, action_items_state = ?, display_prefs = ? WHERE slug = ?",
    args: [
      newName,
      newDomain,
      newIconUrl || null,
      JSON.stringify(newIntegrations),
      JSON.stringify(newGoals),
      JSON.stringify(newActionItemsState),
      JSON.stringify(newDisplayPrefs),
      slug,
    ],
  });
}

export async function deleteClient(slug: string): Promise<void> {
  const db = await getDb();
  await db.execute({ sql: "DELETE FROM clients WHERE slug = ?", args: [slug] });
  await db.execute({ sql: "DELETE FROM analytics_cache WHERE client_slug = ?", args: [slug] });
}

export async function reorderClients(slugs: string[]): Promise<void> {
  const db = await getDb();
  await Promise.all(
    slugs.map((slug, index) =>
      db.execute({ sql: "UPDATE clients SET sort_order = ? WHERE slug = ?", args: [index, slug] })
    )
  );
}

export async function clientExists(slug: string): Promise<boolean> {
  const db = await getDb();
  const result = await db.execute({
    sql: "SELECT 1 FROM clients WHERE slug = ?",
    args: [slug],
  });
  return result.rows.length > 0;
}
