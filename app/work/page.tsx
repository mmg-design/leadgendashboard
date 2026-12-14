"use client";

import { FormEvent, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Bot, CalendarDays, Check, Clock, Maximize2, ExternalLink, Loader2, MessageSquare, Pencil, Play, Plus, Send, Square, Trash2, UserRound, X } from "lucide-react";
import { clock, duration, refreshTimer, startTimerOn, stopTimer, useElapsed, useTimer } from "@/components/timer";
import AccountMenu from "@/components/account-menu";
import { Avatar, ClientLogo } from "@/components/avatar";
import AgentQueue from "@/components/agent-queue";
import { ClientPicker, useBoardDrag } from "@/components/work-board";

// Delegated work. The owner sees every task and creates them, handing each to a
// team member, an agent, or both. Everyone else sees their own queue and moves
// their tasks along. Clients never see this page.

type Status = "todo" | "in_progress" | "review" | "done";
type Priority = "low" | "normal" | "high" | "urgent";
interface Task {
  id: number; clientSlug: string | null; title: string; notes: string | null; status: Status; priority: Priority;
  assigneeId: number | null; agentTaskKey: string | null; pagePath: string | null; dueDate: string | null;
  estimateMinutes: number | null; commentCount: number; completedAt: string | null; dismissedAt?: string | null; trackedSeconds?: number; source?: string;
  agentRun?: { status: RunStatus; round: number; prUrl: string | null; previewUrl: string | null } | null;
}
type RunStatus = "queued" | "running" | "finishing" | "done" | "no_changes" | "failed";
interface AgentRun {
  id: number; round: number; status: RunStatus; feedback: string | null; ghRunUrl: string | null; prUrl: string | null;
  previewUrl: string | null; summary: string | null; error: string | null; createdAt: string; finishedAt: string | null;
}
const runActive = (s?: RunStatus) => s === "queued" || s === "running" || s === "finishing";
interface TimeEntry { id: number; memberId: number; memberName: string; memberPhoto?: string | null; startedAt: string; endedAt: string | null; durationSeconds: number | null; note: string | null; source: string; editedAt: string | null }
interface Person { id: number; name: string; title: string; photoVersion?: string | null }
interface Client { slug: string; name: string; logo?: string | null; agentMode?: "github" | "needs_token" | null }
interface Comment { id: number; authorId: number | null; authorName: string; body: string; createdAt: string }
interface AgentOut { summary?: string; proposedChange?: string; clientReply?: string; steps?: { title: string; detail: string }[] }

const COLUMNS: { status: Status; label: string; dot: string }[] = [
  { status: "todo", label: "To do", dot: "#94a3b8" },
  { status: "in_progress", label: "In progress", dot: "#2a78d6" },
  { status: "review", label: "In review", dot: "#e0a100" },
  { status: "done", label: "Done", dot: "#1baf7a" },
];
const PRIORITY: Record<Priority, { label: string; cls: string }> = {
  urgent: { label: "Urgent", cls: "bg-red-50 text-red-700 border-red-200" },
  high: { label: "High", cls: "bg-orange-50 text-orange-700 border-orange-200" },
  normal: { label: "Normal", cls: "bg-slate-50 text-slate-600 border-slate-200" },
  low: { label: "Low", cls: "bg-slate-50 text-slate-500 border-slate-200" },
};
const fieldBase = "rounded-lg border border-border bg-white px-3 py-2.5 text-[15px] outline-none focus:border-[#0CA4C3]/50 focus:ring-2 focus:ring-[#0CA4C3]/15";
const field = `w-full ${fieldBase}`;
const today = () => new Date().toISOString().slice(0, 10);
const hours = (m: number | null) => (m == null ? "" : String(Math.round((m / 60) * 100) / 100));

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "Something went wrong.");
  return data as T;
}

export default function WorkPage() {
  return <Suspense><Work /></Suspense>;
}

function Work() {
  const router = useRouter();
  const params = useSearchParams();
  const openId = Number(params.get("task")) || null;
  const [data, setData] = useState<{ tasks: Task[]; people: Person[]; clients: Client[]; isOwner: boolean; me: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clientFilter, setClientFilter] = useState(() => params.get("client") || "");
  const [personFilter, setPersonFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [running, setRunning] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [dismissed, setDismissed] = useState<Task[] | null>(null); // the last ones dismissed, for Undo
  const saving = useRef({ open: 0, count: 0 });
  const timer = useTimer();
  const timing = timer?.running?.taskId ?? null;

  async function toggleTimer(taskId: number) {
    try {
      if (timing === taskId) await stopTimer(); else await startTimerOn(taskId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't update the timer.");
    }
    reload();
  }

  // A list fetched before a move finished saving is out of date: drop it, since
  // that move reloads when it's done. Keeps cards from jumping back and forth.
  const reload = useCallback(() => {
    const at = saving.current.count;
    api<NonNullable<typeof data>>("/api/work-tasks")
      .then((d) => { if (!saving.current.open && saving.current.count === at) setData(d); })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    let alive = true;
    api<NonNullable<typeof data>>("/api/work-tasks").then((d) => alive && setData(d)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, []);

  const person = useMemo(() => new Map(data?.people.map((p) => [p.id, p]) || []), [data]);
  const tasks = (data?.tasks || []).filter((t) =>
    (!clientFilter || t.clientSlug === clientFilter) &&
    (!personFilter || (personFilter === "agent" ? !!t.agentTaskKey && !t.assigneeId : personFilter === "none" ? !t.assigneeId : t.assigneeId === Number(personFilter))));

  const openCounts = useMemo(() => {
    const n = new Map<string, number>();
    for (const t of data?.tasks || []) if (t.clientSlug && t.status !== "done") n.set(t.clientSlug, (n.get(t.clientSlug) || 0) + 1);
    return n;
  }, [data]);
  const picked = tasks.filter((t) => selected.has(t.id));
  const { drag, over, ghost, boardProps } = useBoardDrag<Status>({ selected: new Set(picked.map((t) => t.id)), setSelected, onDrop: moveTasks });
  const dragged = drag ? tasks.find((t) => t.id === drag.id) : undefined;
  const dropOn = drag && over && tasks.some((t) => drag.ids.includes(t.id) && t.status !== over) ? over : null;

  function pickClient(slug: string) {
    setClientFilter(slug);
    setSelected(new Set());
    router.replace(`/work${slug ? `?client=${encodeURIComponent(slug)}` : ""}`, { scroll: false });
  }

  const anySelected = selected.size > 0;
  useEffect(() => {
    if (!anySelected) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSelected(new Set()); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [anySelected]);
  useEffect(() => {
    if (!dismissed) return;
    const t = setTimeout(() => setDismissed(null), 10_000);
    return () => clearTimeout(t);
  }, [dismissed]);

  const setOpen = (id: number | null) => router.replace(`/work${id ? `?task=${id}` : ""}${clientFilter ? `${id ? "&" : "?"}client=${encodeURIComponent(clientFilter)}` : ""}`, { scroll: false });

  // While an agent is making a change somewhere, keep the board fresh.
  const anyRunning = !!data?.tasks.some((t) => runActive(t.agentRun?.status));
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(reload, 30_000);
    return () => clearInterval(t);
  }, [anyRunning, reload]);

  async function runAgent(id: number, clientSlug?: string | null) {
    const slug = clientSlug ?? data?.tasks.find((t) => t.id === id)?.clientSlug;
    const carriesOut = data?.clients.find((c) => c.slug === slug)?.agentMode === "github";
    setRunning((s) => new Set(s).add(id));
    try {
      // Connected code: the agent makes the change and opens a pull request. Otherwise it drafts.
      if (carriesOut) await api("/api/agent-runs", { method: "POST", body: JSON.stringify({ workTaskId: id }) });
      else await api(`/api/work-tasks/${id}/agent`, { method: "POST" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The agent hit an error.");
    } finally {
      setRunning((s) => { const n = new Set(s); n.delete(id); return n; });
      reload();
    }
  }

  // Shows the change right away, saves it on every task, then reloads.
  async function change(ids: number[], patch: { status: Status } | { dismissed: boolean }, show: (tasks: Task[]) => Task[]) {
    saving.current.open++;
    saving.current.count++;
    setData((d) => d && { ...d, tasks: show(d.tasks) });
    const results = await Promise.allSettled(ids.map((id) => api(`/api/work-tasks/${id}`, { method: "PATCH", body: JSON.stringify(patch) })));
    saving.current.open--;
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length) {
      const why = failed[0].reason instanceof Error ? failed[0].reason.message : "Something went wrong.";
      setError(ids.length > 1 ? `${failed.length} of ${ids.length} tasks couldn't be saved. ${why}` : why);
    }
    reload();
  }

  function moveTasks(ids: number[], status: Status) {
    const moving = (data?.tasks || []).filter((t) => ids.includes(t.id) && t.status !== status).map((t) => t.id);
    setSelected(new Set());
    if (moving.length) change(moving, { status }, (all) => all.map((t) => (moving.includes(t.id) ? { ...t, status } : t)));
  }

  function dismissTasks(ids: number[]) {
    const going = (data?.tasks || []).filter((t) => ids.includes(t.id));
    if (!going.length) return;
    setSelected(new Set());
    setDismissed(going);
    if (timing && ids.includes(timing)) toggleTimer(timing);
    change(going.map((t) => t.id), { dismissed: true }, (all) => all.filter((t) => !ids.includes(t.id)));
  }

  function undoDismiss() {
    if (!dismissed) return;
    setDismissed(null);
    change(dismissed.map((t) => t.id), { dismissed: false }, (all) => [...all.filter((t) => !dismissed.some((x) => x.id === t.id)), ...dismissed]);
  }

  return (
    <div className="min-h-screen page-wash text-[#1D475E]">
      <div className="px-4 md:px-8 pt-5">
        <nav className="max-w-[1400px] mx-auto h-[64px] px-4 md:px-5 flex items-center justify-between rounded-2xl card-depth">
          <Link href="/#clients" className="flex items-center gap-2.5 text-[15px] font-medium text-[#3E4F5E] hover:text-[#131B30]">
            <ArrowLeft size={16} />
            <Image src="/mmg-icon.png" alt="" width={28} height={28} className="rounded-lg" />
            <span className="hidden sm:inline">All clients</span>
          </Link>
          <AccountMenu />
        </nav>
      </div>

      <main className="max-w-[1400px] mx-auto px-4 md:px-8 py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-headline text-[34px] md:text-[40px] tracking-tight text-[#131B30]">{data?.isOwner === false ? "My queue" : "Work"}</h1>
            <p className="mt-1 text-[15px] text-[#3E4F5E]">
              {data?.isOwner === false ? "Tasks assigned to you. Move them along as you go, and run an agent when it helps." : "Every task across clients. Hand each one to a person, an agent, or both."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setQueueOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#0CA4C3]/40 bg-white px-3 py-2.5 text-[15px] font-semibold text-[#0F6E84] shadow-[0_1px_2px_rgba(7,61,143,0.06),0_3px_8px_rgba(7,61,143,0.05)] transition-all duration-200 hover:shadow-[0_1px_2px_rgba(7,61,143,0.08),0_6px_14px_rgba(7,61,143,0.08)]">
              <Bot size={16} /> Agent queue
            </button>
            <Link href="/time" className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-2.5 text-[15px] font-medium hover:bg-slate-50 transition-colors duration-200">
              <Clock size={16} /> {data?.isOwner === false ? "My time" : "Time reports"}
            </Link>
            {data?.isOwner && (
              <button onClick={() => setCreating(true)} className="inline-flex items-center gap-1.5 btn-mmg-blue px-4 py-2.5 text-[15px]">
                <Plus size={16} /> New task
              </button>
            )}
          </div>
        </div>

        {error && (
          <p role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[14px] text-red-700">
            {error}<button onClick={() => setError(null)} aria-label="Dismiss"><X size={15} /></button>
          </p>
        )}

        {data && (
          <div className="flex flex-wrap gap-3">
            <ClientPicker clients={data.clients} counts={openCounts} value={clientFilter} onChange={pickClient} />
            {data.isOwner && (
              <select className={`${fieldBase} min-w-[180px]`} value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} aria-label="Filter by person">
                <option value="">Everyone</option>
                {data.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value="agent">Agent only</option>
                <option value="none">Unassigned</option>
              </select>
            )}
            <p className="ml-auto hidden self-center text-[13px] text-muted-foreground [@media(hover:hover)]:lg:block">Drag a task to move it. Hold Shift and click to select several.</p>
          </div>
        )}

        {!data ? (
          <Loader2 className="animate-spin text-muted-foreground" />
        ) : (
          <div {...boardProps} className="grid select-none gap-4 md:grid-cols-2 xl:grid-cols-4">
            {COLUMNS.map((col) => {
              const list = tasks.filter((t) => t.status === col.status);
              return (
                <section key={col.status} data-col={col.status}
                  className={`rounded-2xl backdrop-blur-sm border p-3 min-h-[180px] shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_8px_24px_-12px_rgba(7,61,143,0.12)] transition-[background-color,border-color] duration-200 ${dropOn === col.status ? "border-[#0CA4C3] bg-[#DDF3F8]" : "border-[#1D475E]/[0.07] bg-white/60"}`}>
                  <h2 className="flex items-center gap-2 px-1 pb-3 text-[14px] font-semibold text-[#131B30]">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: col.dot }} />{col.label}
                    <span className="ml-auto text-[13px] font-normal text-muted-foreground">{list.length}</span>
                  </h2>
                  <div className="space-y-2.5">
                    {list.map((t) => (
                      <TaskCard key={t.id} t={t} client={t.clientSlug ? data.clients.find((c) => c.slug === t.clientSlug) : undefined}
                        assignee={t.assigneeId ? person.get(t.assigneeId) : undefined} running={running.has(t.id)}
                        canTrack={!!timer?.canTrack && t.status !== "done" && (data.isOwner || t.assigneeId === data.me)}
                        timingSince={timing === t.id ? timer?.running?.startedAt ?? null : null}
                        selected={selected.has(t.id)} lifted={!!drag?.ids.includes(t.id)}
                        onSelect={() => setSelected((s) => { const n = new Set(s); if (!n.delete(t.id)) n.add(t.id); return n; })}
                        onDismiss={data.isOwner ? () => dismissTasks([t.id]) : undefined}
                        onTimer={() => toggleTimer(t.id)} onOpen={() => { setSelected(new Set()); setOpen(t.id); }} />
                    ))}
                    {list.length === 0 && <p className="px-1 py-4 text-[13px] text-muted-foreground">{drag ? "Drop here" : "Nothing here."}</p>}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </main>

      {drag && dragged && data && (
        <div ref={ghost} aria-hidden className="pointer-events-none fixed left-0 top-0 z-[60]" style={{ width: drag.width }}>
          <div className="relative rotate-[1.5deg]">
            {drag.ids.length > 1 && <div className="absolute inset-0 translate-x-2 translate-y-2 rounded-xl card-depth" />}
            <TaskCard ghost t={dragged} client={data.clients.find((c) => c.slug === dragged.clientSlug)} assignee={dragged.assigneeId ? person.get(dragged.assigneeId) : undefined}
              running={running.has(dragged.id)} canTrack={false} timingSince={null} onTimer={() => {}} onOpen={() => {}} />
            {drag.ids.length > 1 && <span className="absolute -right-2 -top-2 flex h-7 min-w-7 items-center justify-center rounded-full bg-[#131B30] px-2 text-[13px] font-semibold text-white shadow-lg">{drag.ids.length}</span>}
          </div>
          {dropOn && <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#131B30] px-3 py-1.5 text-[13px] font-medium text-white shadow-lg"><span className="h-2 w-2 rounded-full" style={{ background: COLUMNS.find((c) => c.status === dropOn)?.dot }} />Move to {COLUMNS.find((c) => c.status === dropOn)?.label}</span>}
        </div>
      )}
      {!drag && (picked.length > 0 || dismissed) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex flex-col items-center gap-2 px-4">
          {dismissed && (
            <div role="status" className="pointer-events-auto flex items-center gap-4 rounded-xl bg-[#131B30] px-4 py-2.5 text-[14px] text-white shadow-2xl anim-rise">
              {dismissed.length === 1 ? "Task dismissed" : `${dismissed.length} tasks dismissed`}
              <button onClick={undoDismiss} className="font-semibold text-[#6FD3E8] hover:underline">Undo</button>
            </div>
          )}
          {picked.length > 0 && (
            <div role="toolbar" aria-label="Selected tasks" className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-2xl bg-[#131B30] p-2 text-[14px] text-white shadow-2xl anim-rise">
              <span className="px-2.5 font-semibold tabular-nums">{picked.length} selected</span>
              <span className="px-1 text-white/60">Move to</span>
              {COLUMNS.map((c) => (
                <button key={c.status} onClick={() => moveTasks(picked.map((t) => t.id), c.status)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors duration-150 hover:bg-white/15">
                  <span className="h-2 w-2 rounded-full" style={{ background: c.dot }} />{c.label}
                </button>
              ))}
              {data?.isOwner && <button onClick={() => dismissTasks(picked.map((t) => t.id))} className="ml-1 rounded-lg bg-white/10 px-3 py-1.5 font-medium transition-colors duration-150 hover:bg-white/20">Dismiss</button>}
              <button onClick={() => setSelected(new Set())} aria-label="Clear selection" title="Clear selection (Esc)" className="rounded-lg p-2 transition-colors duration-150 hover:bg-white/15"><X size={16} /></button>
            </div>
          )}
        </div>
      )}

      {queueOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#011421]/40 backdrop-blur-[2px] anim-fade" onMouseDown={(e) => e.target === e.currentTarget && (setQueueOpen(false), reload())}>
          <aside className="flex h-full w-full max-w-[760px] flex-col page-wash shadow-[-24px_0_48px_-12px_rgba(1,20,33,0.25)] anim-drawer">
            <div className="flex items-center justify-between gap-3 border-b border-[#1D475E]/[0.08] bg-white/80 px-5 py-3 backdrop-blur-md">
              <div>
                <h2 className="flex items-center gap-2 text-[18px] font-semibold text-[#131B30]"><Bot size={18} /> Agent queue</h2>
                <p className="text-[13px] text-muted-foreground">Every client&apos;s recommendations. Assign one or have an agent fix it.</p>
              </div>
              <div className="flex items-center gap-1">
                <Link href="/queue" title="Open the full page" className="rounded-full p-2 text-muted-foreground hover:bg-slate-100"><Maximize2 size={16} /></Link>
                <button onClick={() => { setQueueOpen(false); reload(); }} aria-label="Close" className="rounded-full p-2 hover:bg-slate-100"><X size={18} /></button>
              </div>
            </div>
            <div className="min-h-0 flex-1"><AgentQueue compact /></div>
          </aside>
        </div>
      )}
      {creating && data && (
        <NewTask clients={data.clients} client={clientFilter} people={data.people} onClose={() => setCreating(false)}
          onCreated={(t, runNow) => { setCreating(false); reload(); if (runNow) runAgent(t.id, t.clientSlug); }} />
      )}
      {openId && data && (
        <TaskDrawer key={openId} id={openId} isOwner={data.isOwner} clients={data.clients} people={data.people}
          agentMode={data.clients.find((c) => c.slug === data.tasks.find((t) => t.id === openId)?.clientSlug)?.agentMode ?? null}
          running={running.has(openId)} onClose={() => setOpen(null)} onChanged={() => { reload(); refreshTimer(); }}
          timingSince={timing === openId ? timer?.running?.startedAt ?? null : null} canTrack={!!timer?.canTrack} trackReason={timer?.reason}
          onTimer={() => toggleTimer(openId)}
          onRunAgent={() => runAgent(openId)} onMove={(s) => moveTasks([openId], s)} onDismiss={() => { dismissTasks([openId]); setOpen(null); }} />
      )}
    </div>
  );
}

function TaskCard({ t, client, assignee, running, canTrack, timingSince, selected, lifted, ghost, onSelect, onDismiss, onTimer, onOpen }: {
  t: Task; client?: Client; assignee?: Person; running: boolean; canTrack: boolean; timingSince: string | null; onTimer: () => void; onOpen: () => void;
  selected?: boolean; onSelect?: () => void; onDismiss?: () => void;
  lifted?: boolean; ghost?: boolean; // lifted: being dragged, so its place is dimmed. ghost: the copy under the cursor.
}) {
  const overdue = t.dueDate && t.status !== "done" && t.dueDate < today();
  const elapsed = useElapsed(timingSince);
  const tracked = t.trackedSeconds || 0;
  const over = !!t.estimateMinutes && tracked > t.estimateMinutes * 60;
  return (
    <div role="button" tabIndex={ghost ? -1 : 0} data-task={ghost ? undefined : t.id} aria-pressed={selected || undefined} onClick={onOpen}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), e.shiftKey && onSelect ? onSelect() : onOpen())}
      className={`group relative w-full text-left rounded-xl card-depth p-3 cursor-pointer hover:border-[#0CA4C3]/40 ${ghost ? "shadow-2xl" : "card-lift anim-rise"} ${selected ? "!border-[#09809a] ring-2 ring-[#09809a]" : timingSince ? "!border-[#0CA4C3] ring-2 ring-[#0CA4C3]/20" : ""}`}
      style={lifted ? { opacity: 0.35, animation: "none" } : undefined}>
      {selected && <span className="absolute -left-2 -top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-[#09809a] text-white ring-2 ring-white"><Check size={14} strokeWidth={3} /></span>}
      {onDismiss && (
        <button onClick={(e) => { e.stopPropagation(); onDismiss(); }} onKeyDown={(e) => e.stopPropagation()} aria-label={`Dismiss: ${t.title}`} title="Take it off the board"
          className="absolute right-2 top-2 z-10 inline-flex items-center gap-1 rounded-full border border-border bg-white px-2 py-1 text-[12px] font-medium text-[#3E4F5E] opacity-0 shadow-sm transition-opacity duration-150 hover:border-[#131B30] hover:bg-[#131B30] hover:text-white focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
          <X size={12} /><span className="[@media(hover:none)]:hidden">Dismiss</span>
        </button>
      )}
      {client && (
        <div className="mb-1.5 flex items-center gap-1.5 min-w-0">
          <ClientLogo logo={client.logo} name={client.name} size={16} />
          <span className="text-[12px] font-medium uppercase tracking-wide text-[#4AA2C0] truncate">{client.name}</span>
        </div>
      )}
      <div className="text-[15px] font-semibold leading-snug text-[#131B30]">{t.title}</div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12px]">
        {t.source === "feedback" && <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-700"><MessageSquare size={11} />Client feedback</span>}
        {t.priority !== "normal" && <span className={`rounded-full border px-2 py-0.5 font-medium ${PRIORITY[t.priority].cls}`}>{PRIORITY[t.priority].label}</span>}
        {t.dueDate && <span className={`inline-flex items-center gap-1 ${overdue ? "text-red-600 font-medium" : "text-muted-foreground"}`}><CalendarDays size={12} />{t.dueDate}</span>}
        {t.commentCount > 0 && <span className="inline-flex items-center gap-1 text-muted-foreground"><MessageSquare size={12} />{t.commentCount}</span>}
        {(tracked > 0 || t.estimateMinutes) && (
          <span className={`inline-flex items-center gap-1 ${over ? "text-red-600 font-medium" : "text-muted-foreground"}`} title="Tracked / estimate">
            <Clock size={12} />{duration(tracked)}{t.estimateMinutes ? ` / ${duration(t.estimateMinutes * 60)}` : ""}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          {runActive(t.agentRun?.status) ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#0CA4C3]/10 px-2 py-0.5 font-medium text-[#0F6E84]"><Loader2 size={11} className="animate-spin" />Agent working</span>
          ) : t.agentRun?.status === "done" && t.status === "review" ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800"><Bot size={11} />Ready to review</span>
          ) : (t.agentTaskKey || running) && (
            <span className={`inline-flex items-center gap-1 rounded-full bg-[#1D475E]/[0.07] px-2 py-0.5 font-medium text-[#1D475E] ${running ? "animate-pulse" : ""}`}>
              {running ? <Loader2 size={11} className="animate-spin" /> : <Bot size={11} />}{running ? "Drafting" : "Agent"}
            </span>
          )}
          {assignee ? (
            <Avatar id={assignee.id} name={assignee.name} photoVersion={assignee.photoVersion} size={24} title={`${assignee.name} · ${assignee.title}`} />
          ) : !t.agentTaskKey && <span title="Unassigned" className="flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-slate-300 text-slate-400"><UserRound size={12} /></span>}
        </span>
      </div>
      {canTrack && (
        <button onClick={(e) => { e.stopPropagation(); onTimer(); }} onKeyDown={(e) => e.stopPropagation()}
          className={`mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition ${timingSince ? "bg-[#1D475E] text-white hover:bg-[#163a4d]" : "bg-[#0CA4C3]/[0.1] text-[#0F6E84] hover:bg-[#0CA4C3]/[0.18]"}`}>
          {timingSince ? <><Square size={11} fill="currentColor" /> Stop · <span className="tabular-nums">{clock(elapsed)}</span></> : <><Play size={12} fill="currentColor" /> Start</>}
        </button>
      )}
    </div>
  );
}

function NewTask({ clients, client, people, onClose, onCreated }: {
  clients: Client[]; client: string; people: Person[]; onClose: () => void; onCreated: (t: Task, runAgentNow: boolean) => void;
}) {
  const [title, setTitle] = useState("");
  const [clientSlug, setClientSlug] = useState(client);
  const [notes, setNotes] = useState("");
  const [mode, setMode] = useState<"person" | "agent" | "both">("person");
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [dueDate, setDueDate] = useState("");
  const [estimate, setEstimate] = useState("");
  const [pagePath, setPagePath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsClient = mode !== "person";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { task } = await api<{ task: Task }>("/api/work-tasks", {
        method: "POST",
        body: JSON.stringify({
          title, clientSlug: clientSlug || null, notes, priority, dueDate: dueDate || null, pagePath: pagePath || null,
          estimateMinutes: estimate ? Math.round(Number(estimate) * 60) : null,
          assigneeId: mode === "agent" ? null : assigneeId || null,
          runWithAgent: mode !== "person",
        }),
      });
      onCreated(task, mode !== "person");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the task.");
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#011421]/50 backdrop-blur-[2px] p-4 md:p-10 anim-fade" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form onSubmit={submit} className="w-full max-w-[640px] rounded-2xl bg-white p-6 shadow-2xl space-y-4 anim-pop" style={{ transformOrigin: "top center" }}>
        <div className="flex items-center justify-between">
          <h2 className="text-[20px] font-semibold text-[#131B30]">New task</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <label className="block"><span className="mb-1 block text-[13px] font-medium text-muted-foreground">What needs doing</span>
          <input className={field} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Rewrite the softball page intro" />
        </label>
        <label className="block"><span className="mb-1 block text-[13px] font-medium text-muted-foreground">Instructions</span>
          <textarea className={`${field} min-h-[96px]`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Context, links, what done looks like" />
        </label>
        <div>
          <span className="mb-1.5 block text-[13px] font-medium text-muted-foreground">Who does it</span>
          <div className="grid sm:grid-cols-3 gap-2">
            {([["person", "A team member", UserRound], ["agent", "An agent", Bot], ["both", "Agent drafts, person finishes", Bot]] as const).map(([m, label, Icon]) => (
              <button type="button" key={m} onClick={() => setMode(m)}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-[14px] ${mode === m ? "border-[#0CA4C3] bg-[#0CA4C3]/[0.06] font-semibold text-[#131B30]" : "border-border text-[#3E4F5E]"}`}>
                <Icon size={15} className="shrink-0" />{label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block"><span className="mb-1 block text-[13px] font-medium text-muted-foreground">Client{needsClient ? "" : " (optional)"}</span>
            <select className={field} value={clientSlug} onChange={(e) => setClientSlug(e.target.value)} required={needsClient}>
              <option value="">{needsClient ? "Pick a client" : "No client (internal)"}</option>
              {clients.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
            </select>
          </label>
          {mode !== "agent" && (
            <label className="block"><span className="mb-1 block text-[13px] font-medium text-muted-foreground">Assign to</span>
              <select className={field} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">Unassigned</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.title}</option>)}
              </select>
            </label>
          )}
          <label className="block"><span className="mb-1 block text-[13px] font-medium text-muted-foreground">Priority</span>
            <select className={field} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {(Object.keys(PRIORITY) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY[p].label}</option>)}
            </select>
          </label>
          <label className="block"><span className="mb-1 block text-[13px] font-medium text-muted-foreground">Due date</span>
            <input className={field} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
          <label className="block"><span className="mb-1 block text-[13px] font-medium text-muted-foreground">Estimate (hours)</span>
            <input className={field} inputMode="decimal" value={estimate} onChange={(e) => setEstimate(e.target.value)} placeholder="e.g. 1.5" />
          </label>
          {clientSlug && (
            <label className="block"><span className="mb-1 block text-[13px] font-medium text-muted-foreground">Page (optional)</span>
              <input className={field} value={pagePath} onChange={(e) => setPagePath(e.target.value)} placeholder="/training/softball" />
            </label>
          )}
        </div>
        {needsClient && <p className="text-[13px] text-muted-foreground">The agent drafts the work in the client&apos;s Agents tab. Nothing changes on their site until someone applies it.</p>}
        {error && <p role="alert" className="text-[14px] text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2.5 text-[15px] text-[#3E4F5E] hover:bg-slate-100">Cancel</button>
          <button disabled={busy || !title || (needsClient && !clientSlug)} className="inline-flex items-center gap-1.5 btn-mmg-blue px-4 py-2.5 text-[15px] disabled:opacity-50">
            {busy && <Loader2 size={15} className="animate-spin" />}{mode === "person" ? "Create task" : "Create and run agent"}
          </button>
        </div>
      </form>
    </div>
  );
}

function TaskDrawer({ id, isOwner, clients, people, agentMode, running, onClose, onChanged, onRunAgent, onMove, onDismiss, timingSince, canTrack, trackReason, onTimer }: {
  id: number; isOwner: boolean; clients: Client[]; people: Person[]; agentMode: Client["agentMode"]; running: boolean;
  onClose: () => void; onChanged: () => void; onRunAgent: () => void; onMove: (s: Status) => void; onDismiss: () => void;
  timingSince: string | null; canTrack: boolean; trackReason?: string; onTimer: () => void;
}) {
  const [detail, setDetail] = useState<{ task: Task; comments: Comment[]; agent: { key: string; status: string; output: AgentOut | null } | null; feedback: { url: string } | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    api<NonNullable<typeof detail>>(`/api/work-tasks/${id}`).then((d) => alive && setDetail(d)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [id, tick, running]);

  const refresh = () => { setTick((n) => n + 1); onChanged(); };
  async function patch(body: object) {
    try { await api(`/api/work-tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) }); refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't save."); }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!comment.trim()) return;
    // Everyone whose @Name is still in the text gets tagged.
    const mentions = people.filter((p) => comment.includes(`@${p.name}`)).map((p) => p.id);
    try { const d = await api<{ comments: Comment[] }>(`/api/work-tasks/${id}/comments`, { method: "POST", body: JSON.stringify({ body: comment, mentions }) }); setComment(""); setDetail((x) => x && { ...x, comments: d.comments }); onChanged(); }
    catch (err) { setError(err instanceof Error ? err.message : "Couldn't post."); }
  }
  async function remove() {
    if (!confirm("Delete this task? This can't be undone.")) return;
    try { await api(`/api/work-tasks/${id}`, { method: "DELETE" }); onChanged(); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't delete."); }
  }

  const t = detail?.task;
  const small = "rounded-md border border-border bg-white px-2 py-1.5 text-[14px] outline-none focus:border-[#0CA4C3]/50 w-full";
  const out = detail?.agent?.output;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#011421]/40 backdrop-blur-[2px] anim-fade" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="h-full w-full max-w-[580px] overflow-y-auto page-wash shadow-[-24px_0_48px_-12px_rgba(1,20,33,0.25)] anim-drawer">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#1D475E]/[0.08] bg-white/80 px-5 py-3 backdrop-blur-md">
          <span className="text-[13px] font-medium text-muted-foreground">Task #{id}</span>
          <div className="flex items-center gap-1">
            {isOwner && t && !t.dismissedAt && <button onClick={onDismiss} className="inline-flex items-center gap-1 rounded-full border border-border bg-white px-3 py-1.5 text-[13px] font-medium text-[#3E4F5E] hover:bg-slate-50">Dismiss</button>}
            {isOwner && t && <button onClick={remove} aria-label="Delete task" className="rounded-full p-2 text-red-600 hover:bg-red-50"><Trash2 size={16} /></button>}
            <button onClick={onClose} aria-label="Close" className="rounded-full p-2 hover:bg-slate-100"><X size={18} /></button>
          </div>
        </div>
        {error && <p role="alert" className="mx-5 mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[14px] text-red-700">{error}</p>}
        {!t ? <div className="p-6"><Loader2 className="animate-spin text-muted-foreground" /></div> : (
          <div className="space-y-4 p-4">
            {t.dismissedAt && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-white px-4 py-3 text-[14px] text-[#3E4F5E]">
                This task was dismissed, so it isn&apos;t on the board.
                {isOwner && <button onClick={() => patch({ dismissed: false })} className="shrink-0 font-semibold text-[#0394B2] hover:underline">Put it back</button>}
              </div>
            )}
            <div className="rounded-2xl card-depth p-4 anim-rise">
              {isOwner ? (
                <input defaultValue={t.title} onBlur={(e) => e.target.value.trim() && e.target.value !== t.title && patch({ title: e.target.value })}
                  className="w-full rounded-md border border-transparent px-1 -mx-1 text-[22px] font-semibold text-[#131B30] hover:border-border focus:border-[#0CA4C3]/50 outline-none" aria-label="Title" />
              ) : <h2 className="text-[22px] font-semibold text-[#131B30]">{t.title}</h2>}
              {t.clientSlug && (
                <Link href={`/${t.clientSlug}`} className="mt-1.5 inline-flex items-center gap-1.5 text-[14px] font-medium text-[#0394B2] hover:underline">
                  <ClientLogo logo={clients.find((c) => c.slug === t.clientSlug)?.logo} name={clients.find((c) => c.slug === t.clientSlug)?.name || t.clientSlug} size={20} />
                  {clients.find((c) => c.slug === t.clientSlug)?.name || t.clientSlug}{t.pagePath ? ` · ${t.pagePath}` : ""} <ExternalLink size={12} />
                </Link>
              )}
              {detail?.feedback && (
                <a href={detail.feedback.url} target="_blank" rel="noreferrer" className="mt-1.5 ml-3 inline-flex items-center gap-1 text-[14px] font-medium text-violet-700 hover:underline">
                  <MessageSquare size={13} /> Open the client&apos;s comment <ExternalLink size={12} />
                </a>
              )}
            </div>

            <div className="rounded-2xl card-depth p-4 space-y-5 anim-rise">
            <div>
              <span className="mb-1.5 block text-[13px] font-medium text-muted-foreground">Status</span>
              <div className="flex flex-wrap gap-1.5">
                {COLUMNS.map((c) => (
                  <button key={c.status} onClick={() => { onMove(c.status); setDetail((d) => d && { ...d, task: { ...d.task, status: c.status } }); }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] ${t.status === c.status ? "border-[#131B30] bg-[#131B30] text-white font-semibold" : "border-border text-[#3E4F5E] hover:bg-slate-50 transition-colors duration-200"}`}>
                    <span className="h-2 w-2 rounded-full" style={{ background: c.dot }} />{c.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-[14px]">
              <Field label="Assigned to">
                <div className="flex items-center gap-2">
                  {(() => { const a = people.find((p) => p.id === t.assigneeId); return a ? <Avatar id={a.id} name={a.name} photoVersion={a.photoVersion} size={28} /> : null; })()}
                  {isOwner ? (
                    <select className={small} value={t.assigneeId ?? ""} onChange={(e) => patch({ assigneeId: e.target.value || null })}>
                      <option value="">{t.agentTaskKey ? "Agent only" : "Unassigned"}</option>
                      {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  ) : <span>{people.find((p) => p.id === t.assigneeId)?.name || "You"}</span>}
                </div>
              </Field>
              <Field label="Priority">
                {isOwner ? (
                  <select className={small} value={t.priority} onChange={(e) => patch({ priority: e.target.value })}>
                    {(Object.keys(PRIORITY) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY[p].label}</option>)}
                  </select>
                ) : <span>{PRIORITY[t.priority].label}</span>}
              </Field>
              <Field label="Due">
                {isOwner ? <input type="date" className={small} defaultValue={t.dueDate || ""} onBlur={(e) => e.target.value !== (t.dueDate || "") && patch({ dueDate: e.target.value || null })} />
                  : <span>{t.dueDate || "No date"}</span>}
              </Field>
              <Field label="Estimate (hours)">
                {isOwner ? <input inputMode="decimal" className={small} defaultValue={hours(t.estimateMinutes)} onBlur={(e) => e.target.value !== hours(t.estimateMinutes) && patch({ estimateMinutes: e.target.value ? Math.round(Number(e.target.value) * 60) : null })} />
                  : <span>{t.estimateMinutes ? `${hours(t.estimateMinutes)} h` : "None"}</span>}
              </Field>
            </div>

            <Field label="Instructions">
              {isOwner ? (
                <textarea defaultValue={t.notes || ""} onBlur={(e) => e.target.value !== (t.notes || "") && patch({ notes: e.target.value })}
                  className="w-full min-h-[90px] rounded-lg border border-border px-3 py-2 text-[14px] outline-none focus:border-[#0CA4C3]/50" placeholder="Add instructions" />
              ) : <p className="whitespace-pre-line text-[14px] leading-relaxed text-[#131B30]">{t.notes || "No instructions."}</p>}
            </Field>

            </div>

            <TimeSection taskId={t.id} done={t.status === "done"} estimateMinutes={t.estimateMinutes} isOwner={isOwner}
              timingSince={timingSince} canTrack={canTrack} trackReason={trackReason} onTimer={onTimer} onChanged={onChanged} />

            {agentMode && t.clientSlug && <AgentRunsSection taskId={t.id} isOwner={isOwner} agentMode={agentMode} onChanged={refresh} />}

            {(agentMode !== "github" || !!out) && (
            <section className="rounded-2xl card-depth p-4 space-y-3 anim-rise">
              <div className="flex items-center justify-between gap-3">
                <h3 className="flex items-center gap-2 text-[15px] font-semibold text-[#131B30]"><Bot size={16} /> {agentMode === "github" ? "Earlier draft" : "Agent"}</h3>
                {agentMode !== "github" && <button onClick={onRunAgent} disabled={running || !t.clientSlug}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D475E] px-3 py-2 text-[13px] font-semibold text-white hover:bg-[#163a4d] disabled:opacity-50">
                  {running ? <Loader2 size={14} className="animate-spin" /> : <Bot size={14} />}{running ? "Drafting…" : out ? "Run again" : "Run agent"}
                </button>}
              </div>
              {!t.clientSlug && <p className="text-[13px] text-muted-foreground">Agents work on a client&apos;s site. Add a client to this task to use one.</p>}
              {running && <p className="text-[13px] text-muted-foreground">The agent is reading the site and writing the draft. This can take a minute or two.</p>}
              {out && !running && (
                <div className="space-y-3 text-[14px]">
                  {out.summary && <p className="leading-relaxed text-[#131B30]">{out.summary}</p>}
                  {out.proposedChange && <pre className="max-h-[320px] overflow-auto whitespace-pre-wrap rounded-lg bg-white border border-border p-3 font-sans text-[14px] leading-relaxed text-[#131B30]">{out.proposedChange}</pre>}
                  {!!out.clientReply?.trim() && detail?.feedback && <ClientReplyBox key={out.clientReply} text={out.clientReply} reviewUrl={detail.feedback.url} canSend={isOwner} />}
                  {!!out.steps?.length && (
                    <ol className="list-decimal space-y-1 pl-5 text-[#3E4F5E]">{out.steps.map((s, i) => <li key={i}><strong className="text-[#131B30]">{s.title}.</strong> {s.detail}</li>)}</ol>
                  )}
                  <Link href={`/${t.clientSlug}?section=agents`} className="inline-flex items-center gap-1 text-[13px] font-medium text-[#0394B2] hover:underline">Open in the Agents tab to apply <ExternalLink size={12} /></Link>
                </div>
              )}
            </section>
            )}

            <section className="rounded-2xl card-depth p-4 space-y-3 anim-rise">
              <h3 className="text-[15px] font-semibold text-[#131B30]">Comments</h3>
              {detail.comments.length === 0 && <p className="text-[13px] text-muted-foreground">No comments yet.</p>}
              {detail.comments.map((c) => (
                <div key={c.id} className="flex gap-2.5 anim-rise">
                  <Avatar id={c.authorId} name={c.authorName} photoVersion={people.find((p) => p.id === c.authorId)?.photoVersion} size={30} />
                  <div className="min-w-0 flex-1 rounded-xl rounded-tl-sm bg-[#F6F9FA] px-3 py-2">
                    <div className="text-[12px] text-muted-foreground"><strong className="text-[#131B30]">{c.authorName}</strong> · {new Date(c.createdAt.replace(" ", "T") + "Z").toLocaleString()}</div>
                    <p className="mt-0.5 whitespace-pre-line text-[14px] text-[#131B30]"><WithMentions text={c.body} people={people} /></p>
                  </div>
                </div>
              ))}
              <form onSubmit={send} className="flex items-end gap-2">
                <MentionInput value={comment} onChange={setComment} people={people} onSubmit={() => send({ preventDefault() {} } as FormEvent)} />
                <button disabled={!comment.trim()} className="btn-mmg-blue px-4 py-2.5 text-[14px] disabled:opacity-50">Post</button>
              </form>
              <p className="text-[12px] text-muted-foreground">Type @ to tag someone. They&apos;ll get an email.</p>
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><span className="mb-1 block text-[12px] font-medium text-muted-foreground">{label}</span>{children}</div>;
}

// Time on this task: Start/Stop, the entries (everyone's for the owner, your
// own otherwise), corrections, and time added by hand.
function TimeSection({ taskId, done, estimateMinutes, isOwner, timingSince, canTrack, trackReason, onTimer, onChanged }: {
  taskId: number; done: boolean; estimateMinutes: number | null; isOwner: boolean; timingSince: string | null;
  canTrack: boolean; trackReason?: string; onTimer: () => void; onChanged: () => void;
}) {
  const [entries, setEntries] = useState<TimeEntry[] | null>(null);
  const [me, setMe] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const elapsed = useElapsed(timingSince);

  useEffect(() => {
    let alive = true;
    api<{ entries: TimeEntry[]; me: number | null }>(`/api/time/entries?taskId=${taskId}`)
      .then((d) => { if (alive) { setEntries(d.entries); setMe(d.me); } })
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [taskId, tick, timingSince]);

  const refresh = () => { setTick((n) => n + 1); onChanged(); };
  const finished = (entries || []).reduce((sum, e) => sum + (e.durationSeconds ?? 0), 0);
  const total = finished + (timingSince ? elapsed : 0);
  const over = !!estimateMinutes && total > estimateMinutes * 60;

  async function edit(e: TimeEntry) {
    const current = Math.round((e.durationSeconds ?? 0) / 60);
    const raw = prompt("Minutes for this entry", String(current));
    if (raw === null) return;
    const minutes = Number(raw);
    if (!Number.isFinite(minutes) || minutes < 0) return setError("Enter a number of minutes.");
    try { await api(`/api/time/entries/${e.id}`, { method: "PATCH", body: JSON.stringify({ minutes }) }); refresh(); }
    catch (err) { setError(err instanceof Error ? err.message : "Couldn't save."); }
  }
  async function remove(e: TimeEntry) {
    if (!confirm("Delete this time entry?")) return;
    try { await api(`/api/time/entries/${e.id}`, { method: "DELETE" }); refresh(); }
    catch (err) { setError(err instanceof Error ? err.message : "Couldn't delete."); }
  }

  return (
    <section className="rounded-2xl card-depth p-4 space-y-3 anim-rise">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-[#131B30]"><Clock size={16} /> Time</h3>
          <p className={`text-[13px] ${over ? "text-red-600 font-medium" : "text-muted-foreground"}`}>
            {duration(total)} tracked{estimateMinutes ? ` of ${duration(estimateMinutes * 60)} estimated` : ""}{isOwner ? " (everyone)" : ""}
          </p>
        </div>
        {canTrack && !done && (
          <button onClick={onTimer} className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-[14px] font-semibold ${timingSince ? "bg-[#1D475E] text-white hover:bg-[#163a4d]" : "btn-mmg-blue"}`}>
            {timingSince ? <><Square size={12} fill="currentColor" /> Stop · <span className="tabular-nums">{clock(elapsed)}</span></> : <><Play size={13} fill="currentColor" /> Start timer</>}
          </button>
        )}
      </div>
      {!canTrack && <p className="text-[13px] text-muted-foreground">{trackReason || "Sign in with your own login to track time."}</p>}
      {error && <p role="alert" className="text-[13px] text-red-600">{error}</p>}
      {entries && entries.length > 0 && (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/60 text-[13px]">
          {entries.map((e) => {
            const mine = e.memberId === me;
            return (
              <li key={e.id} className="flex items-center gap-3 px-3 py-2">
                <Avatar id={e.memberId} name={e.memberName} photoVersion={e.memberPhoto} size={26} />
                <div className="min-w-0 flex-1">
                  <div className="text-[#131B30]">
                    <strong>{e.endedAt ? duration(e.durationSeconds ?? 0) : "Running"}</strong>
                    {isOwner && <span className="text-muted-foreground"> · {e.memberName}</span>}
                    <span className="text-muted-foreground"> · {new Date(e.startedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                    {e.source === "manual" && <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">added by hand</span>}
                    {e.source === "auto_stopped" && !e.editedAt && <span className="ml-1.5 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-800">auto-stopped: check it</span>}
                    {e.editedAt && <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">edited</span>}
                  </div>
                  {e.note && <div className="truncate text-muted-foreground">{e.note}</div>}
                </div>
                {e.endedAt && (mine || isOwner) && (
                  <div className="flex shrink-0 items-center gap-1">
                    <button onClick={() => edit(e)} aria-label="Edit time" className="rounded p-1.5 text-muted-foreground hover:bg-slate-100"><Pencil size={13} /></button>
                    <button onClick={() => remove(e)} aria-label="Delete time" className="rounded p-1.5 text-muted-foreground hover:bg-red-50 hover:text-red-600"><Trash2 size={13} /></button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canTrack && (adding ? <AddTime taskId={taskId} onDone={() => { setAdding(false); refresh(); }} onCancel={() => setAdding(false)} />
        : <button onClick={() => setAdding(true)} className="text-[13px] font-medium text-[#0394B2] hover:underline">+ Add time by hand</button>)}
    </section>
  );
}

function AddTime({ taskId, onDone, onCancel }: { taskId: number; onDone: () => void; onCancel: () => void }) {
  const [date, setDate] = useState(today());
  const [h, setH] = useState("");
  const [m, setM] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const minutes = (Number(h) || 0) * 60 + (Number(m) || 0);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // Logged at 9am local time on the chosen day.
      const startedAt = new Date(`${date}T09:00:00`).toISOString();
      await api("/api/time/entries", { method: "POST", body: JSON.stringify({ taskId, startedAt, minutes, note }) });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add time.");
      setBusy(false);
    }
  }
  const small = "rounded-md border border-border bg-white px-2 py-1.5 text-[14px] outline-none focus:border-[#0CA4C3]/50";
  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg bg-[#F6F9FA] p-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[12px] text-muted-foreground">Date<input type="date" className={`${small} block`} value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="text-[12px] text-muted-foreground">Hours<input inputMode="numeric" className={`${small} block w-16`} value={h} onChange={(e) => setH(e.target.value)} /></label>
        <label className="text-[12px] text-muted-foreground">Minutes<input inputMode="numeric" className={`${small} block w-16`} value={m} onChange={(e) => setM(e.target.value)} /></label>
      </div>
      <input className={`${small} w-full`} placeholder="What you did (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      {error && <p role="alert" className="text-[13px] text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button disabled={busy || minutes <= 0} className="btn-mmg-blue px-3 py-1.5 text-[13px] disabled:opacity-50">Add {minutes > 0 ? duration(minutes * 60) : "time"}</button>
        <button type="button" onClick={onCancel} className="rounded-md px-3 py-1.5 text-[13px] text-[#3E4F5E] hover:bg-slate-100">Cancel</button>
      </div>
    </form>
  );
}

// Comment box with @mentions: typing @ opens a list of teammates; picking one
// inserts "@Full Name". Enter posts, Shift+Enter adds a line.
function MentionInput({ value, onChange, people, onSubmit }: { value: string; onChange: (v: string) => void; people: Person[]; onSubmit: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const matches = query === null ? [] : people.filter((p) => p.name.toLowerCase().includes(query.toLowerCase())).slice(0, 6);

  function update(text: string, caret: number) {
    onChange(text);
    const m = text.slice(0, caret).match(/(^|\s)@([^\s@]*)$/);
    setQuery(m ? m[2] : null);
    setActive(0);
  }
  function pick(p: Person) {
    const el = ref.current;
    if (!el) return;
    const caret = el.selectionStart;
    const before = value.slice(0, caret).replace(/@([^\s@]*)$/, `@${p.name} `);
    const next = before + value.slice(caret);
    onChange(next);
    setQuery(null);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(before.length, before.length); });
  }

  return (
    <div className="relative flex-1">
      <textarea ref={ref} rows={1} value={value} placeholder="Write a comment" aria-label="Write a comment"
        onChange={(e) => update(e.target.value, e.target.selectionStart)}
        onKeyDown={(e) => {
          if (matches.length) {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % matches.length); return; }
            if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + matches.length) % matches.length); return; }
            if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(matches[active]); return; }
            if (e.key === "Escape") { setQuery(null); return; }
          }
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (value.trim()) onSubmit(); }
        }}
        className="block w-full resize-none rounded-lg border border-border bg-white px-3 py-2.5 text-[15px] leading-snug outline-none transition focus:border-[#0CA4C3]/50 focus:ring-2 focus:ring-[#0CA4C3]/15"
        style={{ minHeight: 44, maxHeight: 160, fieldSizing: "content" } as React.CSSProperties} />
      {matches.length > 0 && (
        <ul role="listbox" className="absolute bottom-full left-0 z-20 mb-2 w-72 overflow-hidden rounded-xl card-depth p-1 anim-pop" style={{ transformOrigin: "bottom left" }}>
          {matches.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === active}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseEnter={() => setActive(i)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 ${i === active ? "bg-[#0CA4C3]/10" : ""}`}>
                <Avatar id={p.id} name={p.name} photoVersion={p.photoVersion} size={26} />
                <span className="min-w-0"><span className="block truncate text-[14px] font-medium text-[#131B30]">{p.name}</span><span className="block truncate text-[12px] text-muted-foreground">{p.title}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Comment text with @Full Name tags highlighted.
// Links in comments (drafts, previews, pull requests) open in a new tab.
function WithLinks({ text }: { text: string }) {
  return <>{text.split(/(https?:\/\/[^\s<>"”]+)/g).map((part, i) => (/^https?:\/\//.test(part)
    ? <a key={i} href={part} target="_blank" rel="noreferrer" className="break-all font-medium text-[#0394B2] hover:underline">{part}</a>
    : <span key={i}>{part}</span>))}</>;
}

function WithMentions({ text, people }: { text: string; people: Person[] }) {
  const names = people.map((p) => p.name).sort((a, b) => b.length - a.length);
  if (!names.length) return <WithLinks text={text} />;
  const pattern = new RegExp(`(@(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")}))`, "g");
  return <>{text.split(pattern).map((part, i) => (part.startsWith("@") && names.includes(part.slice(1))
    ? <span key={i} className="rounded bg-[#0CA4C3]/10 px-1 font-semibold text-[#0F6E84]">{part}</span>
    : <WithLinks key={i} text={part} />))}</>;
}

// The agent's drafted reply to a client comment: edit it, then post it in the
// comment thread on the client's review link (and Slack).
function ClientReplyBox({ text, reviewUrl, canSend }: { text: string; reviewUrl: string; canSend: boolean }) {
  const [body, setBody] = useState(text);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const m = reviewUrl.match(/\/review\/([^/?]+)\?c=(\d+)/);
  async function send() {
    if (!m) return;
    setState("sending");
    const res = await fetch(`/api/review/${m[1]}/${m[2]}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reply", body, authorName: "MMG Studio" }),
    }).catch(() => null);
    setState(res?.ok ? "sent" : "error");
  }
  return (
    <div className="rounded-lg border border-violet-200 bg-violet-50/50 p-3">
      <span className="mb-1.5 block text-[13px] font-semibold text-[#131B30]">Reply to the client</span>
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} disabled={!canSend || state === "sent"}
        className="w-full min-h-[72px] rounded-lg border border-border bg-white px-3 py-2 text-[14px] outline-none focus:border-[#0CA4C3]/50" />
      {canSend && m && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button onClick={send} disabled={state === "sending" || state === "sent" || !body.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D475E] px-3 py-2 text-[13px] font-semibold text-white hover:bg-[#163a4d] disabled:opacity-50">
            {state === "sending" ? <Loader2 size={14} className="animate-spin" /> : state === "sent" ? <Check size={14} /> : <Send size={14} />}
            {state === "sent" ? "Sent to client" : "Send reply"}
          </button>
          {state === "error" && <span className="text-[13px] text-red-600">Couldn&apos;t send. Try again.</span>}
          <span className="text-[12px] text-muted-foreground">Posts in the comment thread on their review link.</span>
        </div>
      )}
    </div>
  );
}

// The agent carrying the task out in the client's code: each round's pull
// request, preview and notes, plus "hand to the agent" and "send it back".
function AgentRunsSection({ taskId, isOwner, agentMode, onChanged }: { taskId: number; isOwner: boolean; agentMode: "github" | "needs_token"; onChanged: () => void }) {
  const [runs, setRuns] = useState<AgentRun[] | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const last = runs?.[runs.length - 1];
  const active = runActive(last?.status);

  useEffect(() => {
    let alive = true;
    api<{ runs: AgentRun[] }>(`/api/agent-runs?workTaskId=${taskId}`).then((d) => alive && setRuns(d.runs)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [taskId, tick]);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setTick((n) => n + 1), 20_000);
    return () => clearInterval(t);
  }, [active]);

  async function start() {
    setBusy(true); setError(null);
    try {
      await api("/api/agent-runs", { method: "POST", body: JSON.stringify({ workTaskId: taskId, feedback: notes }) });
      setNotes(""); setTick((n) => n + 1); onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't start the agent."); }
    setBusy(false);
  }

  const link = "inline-flex items-center gap-1 font-semibold text-[#0394B2] hover:underline";
  return (
    <section className="rounded-2xl card-depth p-4 space-y-3 anim-rise">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold text-[#131B30]"><Bot size={16} /> Agent changes</h3>
        {isOwner && agentMode === "github" && !active && !runs?.length && (
          <button onClick={start} disabled={busy || !runs} className="inline-flex items-center gap-1.5 rounded-lg bg-[#0CA4C3] px-3 py-2 text-[13px] font-semibold text-white shadow-[0_2px_6px_rgba(12,164,195,0.3)] hover:bg-[#0394B2] disabled:opacity-60">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Bot size={14} />} Hand to the agent
          </button>
        )}
      </div>
      {agentMode === "needs_token" && <p className="text-[13px] text-muted-foreground">This client&apos;s code is set up, but GitHub isn&apos;t connected yet. Add GITHUB_AGENT_TOKEN in Vercel, then redeploy.</p>}
      {runs && !runs.length && agentMode === "github" && (
        <p className="text-[13px] text-muted-foreground">The agent makes this change in the client&apos;s code on its own branch, then opens a pull request with a preview link. You get an email when it&apos;s ready to review. Nothing goes live until you merge it.</p>
      )}
      {runs?.map((r) => (
        <div key={r.id} className="space-y-1.5 rounded-xl border border-border/70 bg-white/70 px-3 py-2.5 text-[14px]">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="font-semibold text-[#131B30]">Round {r.round}</span>
            {runActive(r.status) ? <span className="inline-flex items-center gap-1 text-[#0F6E84]"><Loader2 size={12} className="animate-spin" /> Making the change…</span>
              : r.status === "done" ? <span className="font-medium text-amber-800">Ready to review</span>
              : r.status === "no_changes" ? <span className="text-muted-foreground">No files changed</span>
              : <span className="font-medium text-red-600">Couldn&apos;t finish</span>}
            <span className="ml-auto flex flex-wrap gap-3">
              {r.previewUrl && <a href={r.previewUrl} target="_blank" rel="noreferrer" className={link}>Preview <ExternalLink size={12} /></a>}
              {r.prUrl && <a href={r.prUrl} target="_blank" rel="noreferrer" className={link}>Pull request <ExternalLink size={12} /></a>}
              {r.status === "failed" && r.ghRunUrl && <a href={r.ghRunUrl} target="_blank" rel="noreferrer" className={link}>Run log <ExternalLink size={12} /></a>}
            </span>
          </div>
          {r.feedback && <p className="text-[13px] text-muted-foreground">Your notes: {r.feedback}</p>}
          {r.summary && <p className="whitespace-pre-line leading-relaxed text-[#3E4F5E]">{r.summary}</p>}
          {r.status === "done" && !r.previewUrl && <p className="text-[13px] text-muted-foreground">The preview is still building. It&apos;ll show here when it&apos;s ready.</p>}
          {r.error && <p className="text-[13px] text-red-600">{r.error}</p>}
        </div>
      ))}
      {isOwner && agentMode === "github" && !!runs?.length && !active && (
        <div className="space-y-2">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="What should the agent change? It works on the same branch and pull request."
            className="w-full rounded-lg border border-border bg-white px-3 py-2 text-[14px] outline-none focus:border-[#0CA4C3]/50 focus:ring-2 focus:ring-[#0CA4C3]/15" />
          <button onClick={start} disabled={busy || !notes.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D475E] px-3 py-2 text-[13px] font-semibold text-white hover:bg-[#163a4d] disabled:opacity-50">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Bot size={14} />} Send back to the agent
          </button>
        </div>
      )}
      {error && <p role="alert" className="text-[13px] text-red-600">{error}</p>}
    </section>
  );
}
