"use client";

import { useState } from "react";
import { Check, ChevronDown, ExternalLink, Loader2, Send } from "lucide-react";

// A client's feedback card, opened: every comment on it, grouped by page, with
// what it asks for, what they wrote, when, and a link to that exact pin.

export interface BatchPoint {
  id: number; number: number; summary: string | null; body: string; pinnedOn: string | null; pagePath: string; pageName: string;
  device: string; author: string; createdAt: string; status: "open" | "in_progress" | "resolved"; url: string;
  replies: { author: string; isTeam: boolean; body: string; createdAt: string }[];
  waiting: boolean;
}

const STATUS = {
  open: { label: "To do", cls: "bg-slate-100 text-slate-700" },
  in_progress: { label: "In progress", cls: "bg-blue-50 text-blue-800" },
  resolved: { label: "Resolved", cls: "bg-emerald-50 text-emerald-800" },
};

const when = (iso: string) => new Date(iso.includes("T") ? iso : `${iso.replace(" ", "T")}Z`)
  .toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

function byPage(points: BatchPoint[]) {
  const pages = new Map<string, BatchPoint[]>();
  for (const p of points) pages.set(p.pagePath, [...(pages.get(p.pagePath) || []), p]);
  return [...pages].sort(([a], [b]) => Number(b === "/") - Number(a === "/") || a.localeCompare(b));
}

export function FeedbackPoints({ points, drafts, canSend }: { points: BatchPoint[]; drafts: { number: number; reply: string }[]; canSend: boolean }) {
  const [showDone, setShowDone] = useState(false);
  const resolved = points.filter((p) => p.status === "resolved").length;
  // A resolved comment the client has replied to still needs a look.
  const open = points.filter((p) => p.status !== "resolved" || p.waiting);
  const done = points.filter((p) => !open.includes(p));
  const draftFor = (p: BatchPoint) => drafts.find((d) => d.number === p.number)?.reply.trim() || null;
  return (
    <section className="rounded-2xl card-depth p-4 anim-rise">
      <h3 className="text-[15px] font-semibold text-[#131B30]">Client feedback</h3>
      <p className="text-[13px] text-muted-foreground">
        {resolved === points.length ? "Everything here is resolved" : `${points.length - resolved} open${resolved ? `, ${resolved} resolved` : ""}`}
      </p>
      <Pages points={open} draftFor={draftFor} canSend={canSend} />
      {done.length > 0 && (
        <>
          <button onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}
            className="mt-4 inline-flex items-center gap-1 text-[13px] font-semibold text-[#0F6E84] hover:underline">
            <ChevronDown size={14} className={`transition-transform duration-200 ${showDone ? "rotate-180" : ""}`} />
            {showDone ? "Hide" : "Show"} {done.length} resolved
          </button>
          {showDone && <Pages points={done} draftFor={() => null} canSend={canSend} />}
        </>
      )}
    </section>
  );
}

function Pages({ points, draftFor, canSend }: { points: BatchPoint[]; draftFor: (p: BatchPoint) => string | null; canSend: boolean }) {
  return byPage(points).map(([path, list]) => (
    <div key={path} className="mt-4">
      <div className="flex items-baseline gap-2 border-b border-border/70 pb-1.5">
        <h4 className="shrink-0 text-[14px] font-semibold text-[#131B30]">{list[0].pageName}</h4>
        {path !== "/" && <span className="truncate text-[12px] text-muted-foreground">{path}</span>}
      </div>
      <ol className="divide-y divide-border/60">
        {list.map((p) => <Point key={p.id} p={p} draft={draftFor(p)} canSend={canSend} />)}
      </ol>
    </div>
  ));
}

function Point({ p, draft, canSend }: { p: BatchPoint; draft: string | null; canSend: boolean }) {
  const [thread, setThread] = useState(false);
  const earlier = p.replies.length - 1;
  return (
    <li className="flex gap-3 py-3.5" data-point={p.number}>
      <a href={p.url} target="_blank" rel="noreferrer" aria-label={`Open comment ${p.number} on the page`}
        className={`flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-1.5 text-[12px] font-semibold tabular-nums text-white hover:bg-[#1D475E] ${p.status === "resolved" ? "bg-slate-500" : "bg-[#09809a]"}`}>{p.number}</a>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-start justify-between gap-3">
          <p className={`min-w-0 break-words text-[15px] leading-snug text-[#131B30] ${p.summary ? "font-semibold" : "whitespace-pre-line"}`}>{p.summary || p.body}</p>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[12px] font-medium ${STATUS[p.status].cls}`}>{STATUS[p.status].label}</span>
        </div>
        {p.summary && <p className="whitespace-pre-line break-words text-[14px] leading-relaxed text-[#3E4F5E]">“{p.body}”</p>}
        {p.pinnedOn && <p className="line-clamp-2 text-[13px] text-muted-foreground">Pinned on: {p.pinnedOn}</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
          <span className="text-muted-foreground">{p.author} · {when(p.createdAt)} · {p.device}</span>
          {p.waiting && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[12px] font-medium text-amber-800">Client replied</span>}
          <a href={p.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-[#0F6E84] hover:underline">Open this comment <ExternalLink size={12} /></a>
        </div>
        {p.replies.length > 0 && (
          <div className="rounded-lg bg-[#F6F9FA] px-3 py-2 text-[13px] text-[#3E4F5E]">
            {earlier > 0 && (
              <button onClick={() => setThread((v) => !v)} aria-expanded={thread} className="mb-1 font-semibold text-[#0F6E84] hover:underline">
                {thread ? "Show only the latest reply" : `Show ${earlier} earlier ${earlier === 1 ? "reply" : "replies"}`}
              </button>
            )}
            <ul className="space-y-1">
              {(thread ? p.replies : p.replies.slice(-1)).map((r, i) => (
                <li key={i} className="whitespace-pre-line break-words"><strong className="text-[#131B30]">{r.author}</strong> ({when(r.createdAt)}): {r.body}</li>
              ))}
            </ul>
          </div>
        )}
        {draft && <div className="pt-1"><ClientReplyBox key={draft} text={draft} reviewUrl={p.url} canSend={canSend} /></div>}
      </div>
    </li>
  );
}

// The agent's drafted reply to a client comment: edit it, then post it in the
// comment thread on the client's review link (and Slack).
export function ClientReplyBox({ text, reviewUrl, canSend }: { text: string; reviewUrl: string; canSend: boolean }) {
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
