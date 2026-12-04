"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { StatCard } from "@/components/dashboard/stat-card";
import { getHealth } from "@/lib/health";
import { TrafficChart } from "@/components/dashboard/traffic-chart";
import { ChangeLog } from "@/components/dashboard/change-log";
import { SourceBars } from "@/components/dashboard/source-bars";
import { TopPages } from "@/components/dashboard/top-pages";
import { DeviceSplit } from "@/components/dashboard/device-split";
import { labelPages, type ClaritySummary, type GaDevice } from "@/lib/page-behavior";
import type { RankedKeyword } from "@/lib/keyword-insights";
import { normalizePath } from "@/lib/page-behavior";
import type { IndexStatus } from "@/lib/gsc";
import type { GscData } from "@/components/dashboard/search-console";
import { SearchPerformance } from "@/components/dashboard/search-performance";
import { WorkSummary } from "@/components/dashboard/work-summary";
import { Attribution } from "@/components/dashboard/attribution";
import { CustomReportGenerator } from "@/components/dashboard/custom-report-generator";
import { AiVisibilityTab } from "@/components/dashboard/ai-visibility";
import { AgentsTab } from "@/components/dashboard/agents";
import { LinksTab } from "@/components/dashboard/links";
import { KeywordMapTab } from "@/components/dashboard/keyword-map";
import { ClientFeedback } from "@/components/dashboard/client-feedback";
import { ClientPortal } from "@/components/dashboard/client-portal";
import { GaServiceAccountHint } from "@/components/dashboard/ga-service-account-hint";
import type { GoalConfig } from "@/lib/clients";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import AccountMenu, { useViewer } from "@/components/account-menu";
import { GitHubSetup, PlatformPicker, type Platform } from "@/components/website-setup";
import {
  Activity,
  Eye,
  Users,
  Building2,
  ArrowDownUp,
  Settings,
  Save,
  X,
  Loader2,
  Check,
  ImageIcon,
  UploadCloud,
  RefreshCw,
  LayoutDashboard,
  Link2,
  Route,
  FileChartColumn,
  Sparkles,
  Bot,
  MessageSquare,
  Presentation,
  Map as MapIcon,
  ListChecks,
} from "lucide-react";

interface GAData {
  comparison?: { label?: string };
  summary: {
    sessions: number;
    previousSessions?: number;
    sessionsChange?: number | null;
    pageviews: number;
    uniqueVisitors: number;
    avgSessionDuration: string;
    bounceRate: string;
    engagementRate?: string;
    engagedSessions?: number;
    conversions: { id: string; page: string; label?: string; count: number; previousCount?: number; change: number | null; sources?: { source: string; count: number }[] }[];
  };
  dailySessions: { date: string; sessions: number; pageviews: number; topPages?: { page: string; views: number }[] }[];
  topSources: { source: string; sessions: number }[];
  topPages: { page: string; views: number; engagementScore?: number; avgDuration?: number }[];
  devices?: GaDevice[];
  dailySources?: { date: string; source: string; sessions: number }[];
}

interface SERankingData {
  totalKeywords: number;
  movedUp: number;
  movedDown: number;
  top5: RankedKeyword[];
  allKeywords?: RankedKeyword[];
  currentVisibility: number | null;
  visibilityHistory: { date: string; score: number }[];
  aiVisibilityScore: number | null;
  aiOverviewCount: number;
  top10Count: number;
  averagePosition: number | null;
  newRankingsThisMonth: number;
}

interface ClickUpData {
  activeTaskCount: number;
  completedThisMonthCount: number;
  overdueCount: number;
  phaseGroups: { phase: string; count: number }[];
  activityFeed: { id: string; name: string; phase: string; completedAt: string }[];
  tasksWithComments: {
    id: string;
    name: string;
    phase: string;
    latestComment: string;
    commentDate: string;
  }[];
  teamMembers: { name: string; email: string; color?: string }[];
  engagementStartDate: string | null;
  timeTrackedThisMonthMs: number;
}

interface ClientConfig {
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
      hasApiToken?: boolean;
    };
    searchConsole?: {
      enabled: boolean;
      property: string;
    };
    seRanking?: {
      enabled: boolean;
      projectId: string;
    };
    webflow?: {
      enabled: boolean;
      siteId: string;
      siteName?: string;
      hasApiToken?: boolean;
    };
    gohighlevel?: {
      enabled: boolean;
      locationId: string;
      locationName?: string;
      hasApiToken?: boolean;
    };
    hubspot?: {
      enabled: boolean;
      portalId?: string;
      hasApiToken?: boolean;
    };
    clickup?: {
      enabled: boolean;
      listIds: string[];
      engagementStartDate?: string;
    };
    posthog?: {
      enabled: boolean;
      projectId: string;
      host?: string;
    };
    github?: {
      enabled: boolean;
      repo: string;
      previewUrl?: string;
    };
    site?: { platform: Platform };
    reviewSite?: { domain: string };
  };
  goals?: GoalConfig[];
  actionItemsState?: { dismissed: string[]; order: string[] };
  displayPrefs?: { hiddenSources: string[]; hiddenPages: string[] };
}

type SettingsIntegrations = {
  googleAnalytics: { enabled: boolean; propertyId: string };
  clarity: { enabled: boolean; projectId: string; apiToken?: string };
  searchConsole: { enabled: boolean; property: string };
  seRanking: { enabled: boolean; projectId: string };
  clickup: { enabled: boolean; listIds: string[]; engagementStartDate?: string };
  posthog: { enabled: boolean; projectId: string; host?: string };
  reviewSite: { domain: string };
  site?: { platform: Platform };
  // Only sent with a newly pasted token or to disconnect; otherwise the saved one is kept.
  webflow?: { enabled: boolean; siteId: string; apiToken?: string };
  gohighlevel?: { enabled: boolean; locationId: string; apiToken?: string };
  hubspot?: { enabled: boolean; apiToken?: string };
};

type ClientsResponse = {
  clients?: ClientConfig[];
};

const SECTIONS = [
  ["overview", "Overview", LayoutDashboard],
  ["agents", "Agents", Bot],
  ["attribution", "Lead Funnel", Route],
  ["ai-visibility", "AI Visibility", Sparkles],
  ["keyword-map", "Keyword Map", MapIcon],
  ["links", "Links", Link2],
  ["report-generator", "Custom Reports", FileChartColumn],
  ["feedback", "Client Feedback", MessageSquare],
  ["portal", "Client Page", Presentation],
] as const;

type Section = (typeof SECTIONS)[number][0];

const MAX_ICON_BYTES = 15 * 1024 * 1024;
const NONE_HIDDEN: string[] = [];
const ICON_FILE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "svg"];

function isSupportedIconFile(file: File) {
  if (file.type.startsWith("image/")) return true;

  const extension = file.name.split(".").pop()?.toLowerCase();
  return extension ? ICON_FILE_EXTENSIONS.includes(extension) : false;
}

export default function ClientDashboard() {
  const viewer = useViewer();
  const params = useParams();
  const clientSlug = params.client as string;

  const [range, setRange] = useState("7d");
  // ?section=<key> opens that tab: portal after Connect Gmail, keyword-map,
  // agents from the Work board, and so on.
  const searchParams = useSearchParams();
  const [activeSection, setActiveSection] = useState<Section>(() => {
    const wanted = searchParams.get("section");
    return (SECTIONS.find(([key]) => key === wanted)?.[0] as Section | undefined) ?? "overview";
  });
  // On phones, keep the active section visible in the horizontal tab strip
  // (e.g. when landing on ?section=portal or jumping from Links to Agents).
  const activeTabRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeTabRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeSection]);
  // "Open in Agents" from the Links tab lands on Agents filtered to link tasks.
  const [agentsCategory, setAgentsCategory] = useState<"all" | "links">("all");
  const [clientName, setClientName] = useState(
    clientSlug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
  );
  const [clientConfig, setClientConfig] = useState<ClientConfig | null>(null);
  const [ga, setGa] = useState<GAData | null>(null);
  const [gaLoading, setGaLoading] = useState(false);
  const [gaError, setGaError] = useState<string | null>(null);
  const [clarity, setClarity] = useState<ClaritySummary | null>(null);
  const [gsc, setGsc] = useState<GscData | null>(null);
  const [indexByPath, setIndexByPath] = useState<Record<string, IndexStatus>>({});
  const [seRanking, setSeRanking] = useState<SERankingData | null>(null);
  const [seRankingLoading, setSeRankingLoading] = useState(false);
  const [seRankingError, setSeRankingError] = useState<string | null>(null);
  const [clickUp, setClickUp] = useState<ClickUpData | null>(null);
  const [clickUpLoading, setClickUpLoading] = useState(false);
  const [clickUpError, setClickUpError] = useState<string | null>(null);

  // Settings panel state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [iconUploading, setIconUploading] = useState(false);
  const [iconUploadError, setIconUploadError] = useState<string | null>(null);
  const [iconDragging, setIconDragging] = useState(false);
  const iconInputRef = useRef<HTMLInputElement | null>(null);
  const [settingsForm, setSettingsForm] = useState({
    name: "",
    domain: "",
    reviewSite: "", // staging site shown in the review tool; blank = the live domain
    iconUrl: "",
    gaPropertyId: "",
    clarityProjectId: "",
    clarityApiToken: "", // only ever holds a newly pasted token; the saved one never reaches the browser
    searchConsoleProperty: "",
    seRankingProjectId: "",
    clickupListIds: "",
    clickupEngagementStart: "",
    posthogProjectId: "",
    posthogHost: "",
    webflowApiToken: "", // only ever holds a newly pasted token
    ghlLocationId: "",
    ghlApiToken: "", // only ever holds a newly pasted token
    hubspotApiToken: "", // only ever holds a newly pasted token
  });
  // "Where is this website built?" (saved with the other settings).
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [githubNotice, setGithubNotice] = useState<string | null>(null);
  // ?github=connected|error after the GitHub app flow: reopen settings at Website.
  useEffect(() => {
    const gh = searchParams.get("github");
    if (!gh) return;
    setSettingsOpen(true);
    setGithubNotice(gh === "connected" ? "GitHub is connected. Pick this client's repo below." : null);
    if (gh === "error") setSaveError(searchParams.get("reason") || "GitHub didn't finish connecting.");
    setTimeout(() => document.getElementById("website-settings")?.scrollIntoView({ behavior: "smooth", block: "center" }), 400);
  }, [searchParams]);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function readUploadResponse(res: Response) {
    const text = await res.text();
    if (!text) return {};

    try {
      return JSON.parse(text) as { iconUrl?: string; error?: string };
    } catch {
      return { error: text.slice(0, 160) };
    }
  }

  useEffect(() => {
    if (clientConfig) {
      setSettingsForm({
        name: clientConfig.name || "",
        domain: clientConfig.domain || "",
        reviewSite: clientConfig.integrations?.reviewSite?.domain || "",
        iconUrl: clientConfig.iconUrl || "",
        gaPropertyId: clientConfig.integrations?.googleAnalytics?.propertyId || "",
        clarityProjectId: clientConfig.integrations?.clarity?.projectId || "",
        clarityApiToken: "",
        searchConsoleProperty: clientConfig.integrations?.searchConsole?.property || "",
        seRankingProjectId: clientConfig.integrations?.seRanking?.projectId || "",
        clickupListIds: (clientConfig.integrations?.clickup?.listIds || []).join(", "),
        clickupEngagementStart: clientConfig.integrations?.clickup?.engagementStartDate || "",
        posthogProjectId: clientConfig.integrations?.posthog?.projectId || "",
        posthogHost: clientConfig.integrations?.posthog?.host || "",
        webflowApiToken: "",
        ghlLocationId: clientConfig.integrations?.gohighlevel?.locationId || "",
        ghlApiToken: "",
        hubspotApiToken: "",
      });
      const i = clientConfig.integrations;
      // Back from connecting GitHub: show the GitHub setup.
      setPlatform(searchParams.get("github") ? "github" : i?.site?.platform ?? (i?.github?.enabled ? "github" : i?.webflow?.hasApiToken ? "webflow" : null));
    }
  }, [clientConfig, searchParams]);

  async function uploadIcon(file: File | undefined) {
    if (!file) return;

    if (!isSupportedIconFile(file)) {
      setIconUploadError("Use a PNG, JPG, WebP, GIF, or SVG image.");
      return;
    }

    if (file.size > MAX_ICON_BYTES) {
      setIconUploadError("Icon must be 15MB or smaller.");
      return;
    }

    setIconUploading(true);
    setIconUploadError(null);

    try {
      const formData = new FormData();
      formData.append("slug", clientSlug);
      formData.append("icon", file);

      const res = await fetch("/api/clients/icon", {
        method: "POST",
        body: formData,
      });
      const data = await readUploadResponse(res);

      if (!res.ok || !data.iconUrl) {
        throw new Error(data.error || `Upload failed with status ${res.status}`);
      }

      const iconUrl = data.iconUrl;
      setSettingsForm((current) => ({ ...current, iconUrl }));
      setClientConfig((current) => current ? { ...current, iconUrl } : current);
    } catch (err) {
      setIconUploadError(err instanceof Error ? err.message : "Failed to upload icon");
    } finally {
      setIconUploading(false);
      if (iconInputRef.current) iconInputRef.current.value = "";
    }
  }

  function handleIconInputChange(e: ChangeEvent<HTMLInputElement>) {
    uploadIcon(e.target.files?.[0]);
  }

  function handleIconDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setIconDragging(false);
    uploadIcon(e.dataTransfer.files?.[0]);
  }

  async function handleSaveSettings(disconnect?: "webflow" | "gohighlevel" | "hubspot") {
    setSaving(true);
    setSaveSuccess(false);
    setSaveError(null);
    try {
      const clickupListIds = settingsForm.clickupListIds
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const integrations: SettingsIntegrations = {
        googleAnalytics: settingsForm.gaPropertyId
          ? { enabled: true, propertyId: settingsForm.gaPropertyId }
          : { enabled: false, propertyId: "" },
        // Leaving the token blank keeps the saved one (the API carries it over).
        clarity: settingsForm.clarityProjectId
          ? {
              enabled: true,
              projectId: settingsForm.clarityProjectId,
              ...(settingsForm.clarityApiToken.trim() ? { apiToken: settingsForm.clarityApiToken.trim() } : {}),
            }
          : { enabled: false, projectId: "" },
        searchConsole: settingsForm.searchConsoleProperty.trim()
          ? { enabled: true, property: settingsForm.searchConsoleProperty.trim() }
          : { enabled: false, property: "" },
        seRanking: settingsForm.seRankingProjectId
          ? { enabled: true, projectId: settingsForm.seRankingProjectId }
          : { enabled: false, projectId: "" },
        // The start date also powers the client portal's "Since we started",
        // so it's kept even when the client has no ClickUp lists.
        clickup: {
          enabled: clickupListIds.length > 0,
          listIds: clickupListIds,
          engagementStartDate: settingsForm.clickupEngagementStart || undefined,
        },
        posthog: settingsForm.posthogProjectId
          ? { enabled: true, projectId: settingsForm.posthogProjectId, host: settingsForm.posthogHost || undefined }
          : { enabled: false, projectId: "" },
        // Blank clears it, so the review tool goes back to the live domain.
        reviewSite: { domain: settingsForm.reviewSite.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "") },
        ...(platform ? { site: { platform } } : {}),
        ...(disconnect === "webflow"
          ? { webflow: { enabled: false, siteId: "" } }
          : settingsForm.webflowApiToken.trim()
          ? { webflow: { enabled: true, siteId: "", apiToken: settingsForm.webflowApiToken.trim() } }
          : {}),
        ...(disconnect === "gohighlevel"
          ? { gohighlevel: { enabled: false, locationId: "" } }
          : settingsForm.ghlApiToken.trim()
          ? { gohighlevel: { enabled: true, locationId: settingsForm.ghlLocationId.trim(), apiToken: settingsForm.ghlApiToken.trim() } }
          : {}),
        ...(disconnect === "hubspot"
          ? { hubspot: { enabled: false } }
          : settingsForm.hubspotApiToken.trim()
          ? { hubspot: { enabled: true, apiToken: settingsForm.hubspotApiToken.trim() } }
          : {}),
      };

      const res = await fetch("/api/clients", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: clientSlug,
          name: settingsForm.name,
          domain: settingsForm.domain.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "") || undefined,
          iconUrl: settingsForm.iconUrl,
          integrations,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setSaveError(body.error || "Couldn't save settings.");
      }
      if (res.ok) {
        setSaveSuccess(true);
        setSettingsForm((f) => ({ ...f, webflowApiToken: "", ghlApiToken: "", hubspotApiToken: "" }));
        setClientName(settingsForm.name);
        const data = await fetch("/api/clients").then((r) => r.json()) as ClientsResponse;
        const match = data.clients?.find((c) => c.slug === clientSlug);
        if (match) setClientConfig(match);
        if (settingsForm.clarityApiToken.trim()) fetchClarity();
        setTimeout(() => setSaveSuccess(false), 2000);
      }
    } catch (err) {
      console.error("Failed to save settings:", err);
    } finally {
      setSaving(false);
    }
  }

  function fetchClientConfig() {
    return fetch(`/api/clients`)
      .then((r) => r.json())
      .then((data: ClientsResponse) => {
        const match = data.clients?.find((c) => c.slug === clientSlug);
        if (match) {
          setClientName(match.name);
          setClientConfig(match);
        }
      })
      .catch(() => {});
  }

  // Load client config
  useEffect(() => {
    fetchClientConfig();
  }, [clientSlug]); // eslint-disable-line react-hooks/exhaustive-deps

  // Clarity follows the same 7d/30d/90d window as GA
  function fetchClarity() {
    fetch(`/api/clarity?client=${clientSlug}&range=${range}`)
      .then((r) => r.json())
      .then((data) => setClarity(data.error ? null : data))
      .catch(() => setClarity(null));
  }
  useEffect(() => { fetchClarity(); }, [clientSlug, range]); // eslint-disable-line react-hooks/exhaustive-deps

  function fetchSeRanking(refresh = false) {
    if (!clientConfig?.integrations?.seRanking?.enabled) return;
    setSeRankingLoading(true);
    setSeRankingError(null);
    const url = `/api/seranking?client=${clientSlug}${refresh ? `&_t=${Date.now()}` : ""}`;
    fetch(url)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) setSeRankingError(data.error);
        else setSeRanking(data);
      })
      .catch(() => setSeRankingError("Failed to load SE Ranking data"))
      .finally(() => setSeRankingLoading(false));
  }

  function fetchClickUp(refresh = false) {
    if (!clientConfig?.integrations?.clickup?.enabled) return;
    setClickUpLoading(true);
    setClickUpError(null);
    const url = `/api/clickup?client=${clientSlug}${refresh ? `&_t=${Date.now()}` : ""}`;
    fetch(url)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) setClickUpError(data.error);
        else setClickUp(data);
      })
      .catch(() => setClickUpError("Failed to load ClickUp data"))
      .finally(() => setClickUpLoading(false));
  }

  function fetchGa(refresh = false) {
    setGaLoading(true);
    const url = `/api/ga?client=${clientSlug}&range=${range}${refresh ? `&_t=${Date.now()}` : ""}`;
    fetch(url)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) {
          setGaError(data.details || data.error);
          setGa(null);
        } else {
          setGaError(null);
          setGa(data);
        }
      })
      .catch(() => setGaError("Failed to load analytics"))
      .finally(() => setGaLoading(false));
  }

  // Data loaders re-run when the client's domain or integrations change, not
  // on every config save (hiding a page shouldn't refetch Search Console).
  const integrationsKey = clientConfig ? JSON.stringify([clientConfig.domain, clientConfig.integrations]) : null;

  // Search Console: real queries per page, then index status for the top pages.
  useEffect(() => {
    if (!clientConfig) return;
    fetch(`/api/gsc?client=${clientSlug}&range=${range}`)
      .then((r) => r.json())
      .then((data: GscData) => setGsc(data))
      .catch(() => setGsc({ status: "error", message: "Couldn't load Search Console data." }));
  }, [clientSlug, range, integrationsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function gscOrigin() {
    return gsc?.origin || `https://${(clientConfig?.domain || "").replace(/^https?:\/\//, "").replace(/\/$/, "")}`;
  }

  async function inspectPaths(paths: string[], fresh = false) {
    // Inspect the exact URL Google reports for the page when there is one (a
    // trailing slash or www difference makes Google call the page "unknown").
    const origin = gscOrigin();
    const urlByPath = new Map(
      paths.map((p) => [p, gsc?.pages?.find((g) => g.path === p)?.url || `${origin}${p}`])
    );
    const res = await fetch("/api/gsc/inspect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client: clientSlug, urls: [...urlByPath.values()], fresh }),
    });
    const json = (await res.json()) as { results?: Record<string, IndexStatus> };
    const next: Record<string, IndexStatus> = {};
    for (const [path, url] of urlByPath) {
      const status = json.results?.[url];
      if (status) next[path] = status;
    }
    setIndexByPath((current) => ({ ...current, ...next }));
  }

  const topPagePaths = (ga?.topPages || []).slice(0, 10).map((p) => normalizePath(p.page)).join("|");
  useEffect(() => {
    if (gsc?.status !== "ok" || !topPagePaths) return;
    inspectPaths(topPagePaths.split("|")).catch(() => {});
  }, [gsc?.status, topPagePaths]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load SE Ranking (only when enabled)
  useEffect(() => { fetchSeRanking(); }, [clientSlug, integrationsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load ClickUp (only when enabled)
  useEffect(() => { fetchClickUp(); }, [clientSlug, integrationsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load GA4
  useEffect(() => { fetchGa(); }, [clientSlug, range]); // eslint-disable-line react-hooks/exhaustive-deps

  const seRankingEnabled = !!clientConfig?.integrations?.seRanking?.enabled;
  const clickupEnabled = !!clientConfig?.integrations?.clickup?.enabled;
  const labeledPages = useMemo(
    () => labelPages(ga?.topPages || [], clarity?.pages),
    [ga, clarity]
  );

  // Sources and pages hidden from the Overview lists, saved on the client so
  // they're hidden for everyone. Totals still count them.
  const hiddenSources = clientConfig?.displayPrefs?.hiddenSources ?? NONE_HIDDEN;
  const hiddenPages = clientConfig?.displayPrefs?.hiddenPages ?? NONE_HIDDEN;

  // Kept in a ref so two quick clicks build on each other instead of the
  // second save overwriting the first.
  const prefsRef = useRef({ hiddenSources, hiddenPages });
  useEffect(() => { prefsRef.current = { hiddenSources, hiddenPages }; }, [hiddenSources, hiddenPages]);

  function toggleHidden(kind: "hiddenSources" | "hiddenPages", key: string) {
    if (!clientConfig) return;
    const list = prefsRef.current[kind];
    const next = { ...prefsRef.current, [kind]: list.includes(key) ? list.filter((k) => k !== key) : [...list, key] };
    prefsRef.current = next;
    setClientConfig((c) => (c ? { ...c, displayPrefs: next } : c));
    fetch("/api/clients", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: clientSlug, displayPrefs: next }),
    }).catch(() => {});
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header
        className="bg-white border-b border-[#001A2E]/[0.08]"
      >
        <div className="max-w-[1680px] mx-auto px-4 md:px-12 2xl:px-16 py-4 md:py-6 flex flex-wrap md:flex-nowrap items-center justify-between max-md:gap-3">
          <div className="flex items-center gap-3 md:gap-4 max-md:min-w-0">
            <Link
              href="/#clients"
              aria-label="All Clients"
              className="max-md:shrink-0 text-[15px] text-muted-foreground hover:text-foreground transition-colors"
            >
              &larr;<span className="hidden md:inline"> All Clients</span>
            </Link>
            <div className="w-px h-4 bg-border max-md:shrink-0" />
            {clientConfig?.iconUrl ? (
              <span className="relative size-8 overflow-hidden rounded-lg shrink-0">
                <Image
                  src={clientConfig.iconUrl}
                  alt={`${clientName} icon`}
                  fill
                  sizes="32px"
                  unoptimized={clientConfig.iconUrl.startsWith("data:")}
                  className="object-cover"
                />
              </span>
            ) : (
              <div className="w-8 h-8 rounded-lg bg-[#001A2E]/8 flex items-center justify-center shrink-0">
                <Building2 size={16} className="text-[#001A2E]/40" />
              </div>
            )}
            <h1 className="max-md:min-w-0 max-md:truncate text-[1.625rem] md:text-[clamp(2rem,3vw,2.75rem)] font-headline font-normal tracking-tight text-[#001A2E]">
              {clientName}
            </h1>
          </div>
          <div className="flex items-center gap-3 max-md:shrink-0">
            <Tabs value={range} onValueChange={setRange}>
              <TabsList className="h-8">
                <TabsTrigger value="7d" className="text-xs px-3 h-7">7d</TabsTrigger>
                <TabsTrigger value="30d" className="text-xs px-3 h-7">30d</TabsTrigger>
                <TabsTrigger value="90d" className="text-xs px-3 h-7">90d</TabsTrigger>
              </TabsList>
            </Tabs>
            {viewer && (
              <Link
                href={`/work?client=${encodeURIComponent(clientSlug)}`}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-[14px] font-medium text-muted-foreground transition-colors duration-200 hover:bg-muted/50 hover:text-foreground"
                title="This client's tasks on the Work board"
              >
                <ListChecks size={16} /> Work
              </Link>
            )}
            {viewer?.isOwner && (
              <button
                onClick={() => setSettingsOpen(!settingsOpen)}
                className={`p-2 rounded-lg transition-colors ${
                  settingsOpen
                    ? "bg-[#001A2E]/10 text-[#001A2E]"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
                title="Client Settings"
              >
                <Settings size={16} />
              </button>
            )}
            <AccountMenu />
          </div>
        </div>
      </header>

      {/* Settings Panel */}
      {settingsOpen && (
        <div className="bg-white border-b border-[#001A2E]/[0.08] shadow-sm">
          <div className="max-w-[1680px] mx-auto px-4 md:px-12 2xl:px-16 py-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-[17px] font-semibold text-[#001A2E] tracking-tight">
                Client Settings
              </h2>
              <button
                onClick={() => setSettingsOpen(false)}
                className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
              >
                <X size={14} />
              </button>
            </div>

            {/* Website: where it's built decides how agents work on it */}
            <div id="website-settings" className="mb-6 space-y-3 rounded-2xl border border-[#001A2E]/[0.08] bg-[#F6FAFB] p-4">
              <div>
                <div className="text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">Website</div>
                <p className="mt-0.5 text-[14px] text-[#01384C]">Where is this website built? Agents use this to make changes for review.</p>
              </div>
              <PlatformPicker value={platform} onChange={setPlatform} />
              {platform === "github" && <div className="rounded-xl border border-border bg-white p-4"><GitHubSetup clientSlug={clientSlug} notice={githubNotice} /></div>}
              {platform === "webflow" && (
                <div className="space-y-3 rounded-xl border border-border bg-white p-4">
                  <div>
                    <label className="text-[14px] font-medium text-foreground/70 mb-1 block">Webflow Site API Token</label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={settingsForm.webflowApiToken}
                      onChange={(e) => setSettingsForm({ ...settingsForm, webflowApiToken: e.target.value })}
                      placeholder={
                        clientConfig?.integrations?.webflow?.hasApiToken
                          ? `Connected to ${clientConfig.integrations.webflow.siteName || "Webflow"}. Paste a new token to replace it.`
                          : "Lets agents apply changes to this site"
                      }
                      className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                    />
                    <p className="text-[12px] text-[#097388]/75 mt-0.5">
                      Webflow: Site settings → Apps &amp; integrations → API access → Generate API token, with Sites, Pages, and CMS set to read and write.
                      {clientConfig?.integrations?.webflow?.hasApiToken && (
                        <>
                          {" "}
                          <button type="button" onClick={() => handleSaveSettings("webflow")} className="underline hover:text-[#001A2E]">Disconnect</button>
                        </>
                      )}
                    </p>
                  </div>
                  <p className="text-[13px] text-muted-foreground">With the token saved, agents draft fixes and you can apply SEO changes from the Agents tab. Agents making changes on Webflow&apos;s staging site by themselves is coming next.</p>
                </div>
              )}
              {platform === "other" && <p className="text-[13px] text-muted-foreground">Agents write drafts for this site. Someone on the team makes the change.</p>}
              {platform && platform !== "github" && <p className="text-[12px] text-[#097388]/75">Click Save Changes to keep this choice.</p>}
            </div>

            <div className="grid gap-6 md:grid-cols-3">
              {/* General */}
              <div className="space-y-3">
                <div className="text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
                  General
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">Client Name</label>
                  <input
                    type="text"
                    value={settingsForm.name}
                    onChange={(e) => setSettingsForm({ ...settingsForm, name: e.target.value })}
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">Website Domain</label>
                  <input
                    type="text"
                    value={settingsForm.domain}
                    onChange={(e) => setSettingsForm({ ...settingsForm, domain: e.target.value })}
                    placeholder="example.com"
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  <p className="text-[12px] text-[#097388]/75 mt-0.5">The live site&apos;s domain. Used to match Search Console, Clarity, and AI citations.</p>
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">Review site <span className="font-normal text-foreground/50">(optional)</span></label>
                  <input
                    type="text"
                    value={settingsForm.reviewSite}
                    onChange={(e) => setSettingsForm({ ...settingsForm, reviewSite: e.target.value })}
                    placeholder="client.webflow.io"
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  <p className="text-[12px] text-[#097388]/75 mt-0.5">A staging site to show on the client&apos;s review link instead of the live one. Only the review link uses it: data and existing comments stay as they are. Leave blank to review the live site.</p>
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">Project Icon</label>
                  <label
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIconDragging(true);
                    }}
                    onDragLeave={() => setIconDragging(false)}
                    onDrop={handleIconDrop}
                    className={`relative flex size-24 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed bg-background transition-colors ${
                      iconDragging
                        ? "border-[#001A2E] bg-[#001A2E]/5"
                        : "border-border hover:border-[#001A2E]/40 hover:bg-[#001A2E]/[0.03]"
                    }`}
                    title="Upload project icon"
                  >
                    <input
                      ref={iconInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                      className="sr-only"
                      onChange={handleIconInputChange}
                    />
                    {settingsForm.iconUrl ? (
                      <Image
                        src={settingsForm.iconUrl}
                        alt={`${settingsForm.name || clientName} icon preview`}
                        fill
                        sizes="96px"
                        unoptimized={settingsForm.iconUrl.startsWith("data:")}
                        className="object-cover"
                      />
                    ) : (
                      <ImageIcon size={24} className="text-[#001A2E]/35" />
                    )}
                    <span className="absolute inset-x-0 bottom-0 flex h-7 items-center justify-center bg-white/90 text-[#001A2E] shadow-[0_-1px_0_rgba(0,26,46,0.08)]">
                      {iconUploading ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <UploadCloud size={13} />
                      )}
                    </span>
                  </label>
                  {iconUploadError && (
                    <p className="mt-1 text-[12px] text-red-600">{iconUploadError}</p>
                  )}
                </div>
              </div>

              {/* Analytics */}
              <div className="space-y-3">
                <div className="text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Analytics
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">GA4 Property ID</label>
                  <input
                    type="text"
                    value={settingsForm.gaPropertyId}
                    onChange={(e) => setSettingsForm({ ...settingsForm, gaPropertyId: e.target.value })}
                    placeholder="properties/123456789"
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  <div className="mt-1.5">
                    <GaServiceAccountHint />
                  </div>
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">Clarity Project ID</label>
                  <input
                    type="text"
                    value={settingsForm.clarityProjectId}
                    onChange={(e) => setSettingsForm({ ...settingsForm, clarityProjectId: e.target.value })}
                    placeholder="abc123xyz"
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  {settingsForm.clarityProjectId && (
                    <>
                      <input
                        type="password"
                        autoComplete="off"
                        value={settingsForm.clarityApiToken}
                        onChange={(e) => setSettingsForm({ ...settingsForm, clarityApiToken: e.target.value })}
                        placeholder={
                          clientConfig?.integrations?.clarity?.hasApiToken
                            ? "Token saved. Paste a new one to replace it."
                            : "Clarity API token for this project"
                        }
                        className="w-full mt-2 px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                      />
                      <p className="text-[12px] text-[#097388]/75 mt-0.5">
                        Clarity → Settings → Data Export → Generate new API token. Each project needs its own.
                      </p>
                    </>
                  )}
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">Search Console Property</label>
                  <input
                    type="text"
                    value={settingsForm.searchConsoleProperty}
                    onChange={(e) => setSettingsForm({ ...settingsForm, searchConsoleProperty: e.target.value })}
                    placeholder="sc-domain:example.com"
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  <p className="text-[12px] text-[#097388]/75 mt-0.5">
                    Optional. Found automatically once the service account above is added to the property in Search Console (Full permission). Fill in only to override.
                  </p>
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">PostHog Project ID</label>
                  <input
                    type="text"
                    value={settingsForm.posthogProjectId}
                    onChange={(e) => setSettingsForm({ ...settingsForm, posthogProjectId: e.target.value })}
                    placeholder="Optional - leave blank to skip"
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  <p className="text-[12px] text-[#097388]/75 mt-0.5">Adds a link to session recordings on each conversion event. Not required.</p>
                  {settingsForm.posthogProjectId && (
                    <input
                      type="text"
                      value={settingsForm.posthogHost}
                      onChange={(e) => setSettingsForm({ ...settingsForm, posthogHost: e.target.value })}
                      placeholder="https://us.posthog.com (default)"
                      className="w-full mt-2 px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                    />
                  )}
                </div>
              </div>

              {/* SEO & Project Work */}
              <div className="space-y-3">
                <div className="text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
                  SEO &amp; Project Work
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">SE Ranking Project ID</label>
                  <input
                    type="text"
                    value={settingsForm.seRankingProjectId}
                    onChange={(e) => setSettingsForm({ ...settingsForm, seRankingProjectId: e.target.value })}
                    placeholder="123456"
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  <p className="text-[12px] text-[#097388]/75 mt-0.5">From the SE Ranking project URL</p>
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">GoHighLevel Location ID</label>
                  <input
                    type="text"
                    value={settingsForm.ghlLocationId}
                    onChange={(e) => setSettingsForm({ ...settingsForm, ghlLocationId: e.target.value })}
                    placeholder="ve9EPM428h8vShlRW1KT"
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  <p className="text-[12px] text-[#097388]/75 mt-0.5">The ID after /location/ in the sub-account&apos;s GoHighLevel URL</p>
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">GoHighLevel Private Integration Token</label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={settingsForm.ghlApiToken}
                    onChange={(e) => setSettingsForm({ ...settingsForm, ghlApiToken: e.target.value })}
                    placeholder={
                      clientConfig?.integrations?.gohighlevel?.hasApiToken
                        ? `Connected to ${clientConfig.integrations.gohighlevel.locationName || "GoHighLevel"}. Paste a new token to replace it.`
                        : "Counts GoHighLevel form submissions as leads"
                    }
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  <p className="text-[12px] text-[#097388]/75 mt-0.5">
                    In the sub-account: Settings → Private Integrations → Create new integration, with the Forms (read) and Locations (read) scopes.
                    {clientConfig?.integrations?.gohighlevel?.hasApiToken && (
                      <>
                        {" "}
                        <button type="button" onClick={() => handleSaveSettings("gohighlevel")} className="underline hover:text-[#001A2E]">Disconnect</button>
                      </>
                    )}
                  </p>
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">HubSpot Private App Token</label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={settingsForm.hubspotApiToken}
                    onChange={(e) => setSettingsForm({ ...settingsForm, hubspotApiToken: e.target.value })}
                    placeholder={
                      clientConfig?.integrations?.hubspot?.hasApiToken
                        ? `Connected to HubSpot portal ${clientConfig.integrations.hubspot.portalId || ""}. Paste a new token to replace it.`
                        : "Counts HubSpot form submissions as leads"
                    }
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  <p className="text-[12px] text-[#097388]/75 mt-0.5">
                    Settings → Integrations → Private Apps → Create a private app, with the Forms scope.
                    {clientConfig?.integrations?.hubspot?.hasApiToken && (
                      <>
                        {" "}
                        <button type="button" onClick={() => handleSaveSettings("hubspot")} className="underline hover:text-[#001A2E]">Disconnect</button>
                      </>
                    )}
                  </p>
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">ClickUp List IDs</label>
                  <input
                    type="text"
                    value={settingsForm.clickupListIds}
                    onChange={(e) => setSettingsForm({ ...settingsForm, clickupListIds: e.target.value })}
                    placeholder="901234567, 901234568"
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                  <p className="text-[12px] text-[#097388]/75 mt-0.5">Comma-separated, from ClickUp list URLs</p>
                </div>
                <div>
                  <label className="text-[14px] font-medium text-foreground/70 mb-1 block">Engagement Start Date</label>
                  <input
                    type="date"
                    value={settingsForm.clickupEngagementStart}
                    onChange={(e) => setSettingsForm({ ...settingsForm, clickupEngagementStart: e.target.value })}
                    className="w-full px-3 py-2 text-[15px] border border-border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-[#001A2E]/20 focus:border-[#001A2E]/30"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 mt-6 pt-4 border-t border-border/50">
              <button
                onClick={() => handleSaveSettings()}
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 text-[15px] font-medium text-white bg-[#0CA4C3] rounded-lg hover:bg-[#0394B2] disabled:opacity-50 transition-colors"
              >
                {saving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : saveSuccess ? (
                  <Check size={14} />
                ) : (
                  <Save size={14} />
                )}
                {saving ? "Saving..." : saveSuccess ? "Saved!" : "Save Changes"}
              </button>
              <button
                onClick={() => setSettingsOpen(false)}
                className="px-4 py-2 text-[15px] font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                Cancel
              </button>
              {saveError && <span className="text-[14px] text-red-600">{saveError}</span>}
            </div>
          </div>
        </div>
      )}

      {/* Dashboard */}
      <main className="max-w-[1680px] mx-auto px-4 md:px-12 2xl:px-16 py-6 md:py-14">
        {gaError && (
          <div className="mb-6 p-4 bg-red-50 text-red-700 rounded-lg text-[15px] border border-red-100">
            {gaError}
          </div>
        )}

        {/* ── Phone section strip (below md) ── */}
        <nav
          aria-label="Dashboard sections"
          className="md:hidden -mx-4 mb-6 px-4 flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {SECTIONS.map(([key, label, Icon]) => {
            const active = activeSection === key;
            return (
              <button
                key={key}
                ref={active ? activeTabRef : undefined}
                onClick={() => { setActiveSection(key); setAgentsCategory("all"); }}
                aria-current={active ? "page" : undefined}
                className={`shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl text-[14px] font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "bg-white text-[#001A2E] border border-border shadow-[0_1px_2px_rgba(0,26,46,0.04),0_4px_16px_rgba(0,26,46,0.05)]"
                    : "border border-transparent text-muted-foreground hover:text-[#001A2E] hover:bg-white/70"
                }`}
              >
                <Icon size={15} className={active ? "text-[#0CA4C3]" : ""} />
                {label}
              </button>
            );
          })}
        </nav>

        <div className="md:flex md:gap-8 md:items-start">
          {/* ── Sidebar ── */}
          <aside className="hidden md:block w-[190px] shrink-0">
            <nav className="space-y-1.5 xl:sticky xl:top-8">
              {SECTIONS.map(([key, label, Icon]) => {
                const active = activeSection === key;
                return (
                  <button
                    key={key}
                    onClick={() => { setActiveSection(key); setAgentsCategory("all"); }}
                    aria-current={active ? "page" : undefined}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[15px] font-medium transition-colors ${
                      active
                        ? "bg-white text-[#001A2E] border border-border shadow-[0_1px_2px_rgba(0,26,46,0.04),0_4px_16px_rgba(0,26,46,0.05)]"
                        : "border border-transparent text-muted-foreground hover:text-[#001A2E] hover:bg-white/70"
                    }`}
                  >
                    <Icon size={16} className={active ? "text-[#0CA4C3]" : ""} />
                    {label}
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* ── Main content ── */}
          <div className="min-w-0 md:flex-1">
            {activeSection === "portal" ? (
              <ClientPortal clientSlug={clientSlug} clientName={clientName} />
            ) : activeSection === "feedback" ? (
              <ClientFeedback clientSlug={clientSlug} clientName={clientName} />
            ) : activeSection === "agents" ? (
              <AgentsTab key={agentsCategory} clientSlug={clientSlug} clientName={clientName} initialCategory={agentsCategory} />
            ) : activeSection === "keyword-map" ? (
              <KeywordMapTab clientSlug={clientSlug} clientName={clientName} onOpenAgents={() => { setAgentsCategory("all"); setActiveSection("agents"); }} />
            ) : activeSection === "links" ? (
              <LinksTab clientSlug={clientSlug} clientName={clientName} onOpenAgents={() => { setAgentsCategory("links"); setActiveSection("agents"); }} />
            ) : activeSection === "ai-visibility" ? (
              <AiVisibilityTab clientSlug={clientSlug} clientName={clientName} range={range} />
            ) : activeSection === "report-generator" ? (
              <CustomReportGenerator clientSlug={clientSlug} clientName={clientName} />
            ) : activeSection === "attribution" ? (
              <Attribution
                clientSlug={clientSlug}
                goals={clientConfig?.goals || []}
                ga={ga}
                loading={gaLoading}
                range={range}
                posthog={clientConfig?.integrations?.posthog}
                onGoalsSaved={() => { fetchClientConfig(); fetchGa(true); }}
                onRefresh={() => fetchGa(true)}
              />
            ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_380px] gap-8 items-start">
          {/* ── Left column ── */}
          <div className="min-w-0 space-y-8">
            {/* Search Performance */}
            <SearchPerformance
              data={seRanking}
              loading={seRankingLoading}
              error={seRankingError}
              enabled={seRankingEnabled}
              onRefresh={() => fetchSeRanking(true)}
              clientSlug={clientSlug}
            />

            {/* Website Performance */}
            <div className="space-y-6">
              <div className="flex items-center justify-between px-1">
                <div>
                  <div className="text-[13px] font-semibold uppercase tracking-[0.12em] text-[#0394B2] mb-1.5">Analytics overview</div>
                  <h2 className="font-headline text-[28px] text-[#001A2E]">Website Performance</h2>
                </div>
                <button
                  onClick={() => fetchGa(true)}
                  disabled={gaLoading}
                  title="Refresh website performance data"
                  className="p-1 rounded-md text-[#097388]/55 hover:text-muted-foreground hover:bg-muted/40 transition-colors disabled:opacity-30"
                >
                  <RefreshCw size={12} className={gaLoading ? "animate-spin" : ""} />
                </button>
              </div>

              {/* Stat cards */}
              <div className="grid gap-5 grid-cols-2 md:grid-cols-4 auto-rows-fr items-stretch">
                <StatCard
                  title="Sessions"
                  value={ga?.summary.sessions?.toLocaleString() || "-"}
                  subtitle={`Last ${range}`}
                  icon={<Activity size={16} />}
                  tooltip="How many times someone visited the site. If one person comes back 3 times, that's 3 sessions."
                  health={ga ? getHealth("sessions", ga.summary.sessions, range) : null}
                />
                <StatCard
                  title="Pageviews"
                  value={ga?.summary.pageviews?.toLocaleString() || "-"}
                  subtitle={`Last ${range}`}
                  icon={<Eye size={16} />}
                  tooltip="Total pages looked at across all visits. Higher than sessions means people are exploring."
                  health={
                    ga && ga.summary.sessions > 0
                      ? getHealth("pagesPerSession", ga.summary.pageviews / ga.summary.sessions)
                      : null
                  }
                />
                <StatCard
                  title="Unique Visitors"
                  value={ga?.summary.uniqueVisitors?.toLocaleString() || "-"}
                  subtitle={`Last ${range}`}
                  icon={<Users size={16} />}
                  tooltip="How many different people visited. Repeat visits from the same person only count once."
                />
                <StatCard
                  title="Engagement Rate"
                  value={ga?.summary.engagementRate || ga?.summary.bounceRate || "-"}
                  subtitle={ga?.summary.avgSessionDuration ? `Avg ${ga.summary.avgSessionDuration}` : "-"}
                  icon={<ArrowDownUp size={16} />}
                  tooltip="% of sessions where the user actively engaged - scrolled, clicked, or stayed 10+ seconds. GA4's replacement for bounce rate. 60%+ is healthy."
                />
              </div>

              {/* Traffic chart */}
              {ga?.dailySessions && <TrafficChart data={ga.dailySessions} dailySources={ga.dailySources} clientSlug={clientSlug} />}

              {/* What changed on the site, and what moved after */}
              <ChangeLog clientSlug={clientSlug} range={range} />

              {/* Sources (+ device split) + Top Pages */}
              {(ga?.topSources || ga?.topPages) && (
                <div className="grid max-md:grid-cols-1 gap-6 md:grid-cols-2">
                  <div className="max-md:min-w-0 space-y-6">
                    {ga?.topSources && (
                      <SourceBars
                        data={ga.topSources}
                        totalSessions={ga.summary.sessions}
                        hidden={hiddenSources}
                        onToggleHidden={(key) => toggleHidden("hiddenSources", key)}
                      />
                    )}
                    {ga?.devices && <DeviceSplit devices={ga.devices} clarityDevices={clarity?.devices} />}
                  </div>
                  {ga?.topPages && (
                    <TopPages
                      data={ga.topPages}
                      labels={labeledPages}
                      keywords={seRanking?.allKeywords}
                      keywordsEnabled={seRankingEnabled}
                      clientSlug={clientSlug}
                      gsc={gsc}
                      indexByPath={indexByPath}
                      onRecheckIndex={(path) => inspectPaths([path], true)}
                      hidden={hiddenPages}
                      onToggleHidden={(path) => toggleHidden("hiddenPages", path)}
                    />
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ── Right column ── */}
          <div className="self-start xl:sticky xl:top-8">
            <WorkSummary
              clientName={clientName}
              clientDomain={clientConfig?.domain || ""}
              data={clickUp}
              loading={clickUpLoading}
              enabled={clickupEnabled}
              error={clickUpError}
              onRefresh={() => fetchClickUp(true)}
            />
          </div>
        </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
