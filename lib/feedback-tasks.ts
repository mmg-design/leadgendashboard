import { getDb } from "./db";
import { getFeedback, getReviewLink, listFeedback, type Feedback, type FeedbackStatus } from "./feedback";
import { upsertManualTask, type AgentTask, type TaskStatus } from "./agent-tasks";
import { addComment, updateWorkTask, workTaskForAgent, type WorkTask } from "./work-tasks";
import { addToBatch, syncBatch } from "./feedback-batches";

// Client feedback lives on its own tab; only unresolved comments show up in
// the Agents queue. This keeps the two in step: open comments become tasks,
// resolved ones leave the queue, and a reopened comment comes back.

const DEVICE: Record<string, string> = { desktop: "Desktop", tablet: "Tablet", mobile: "Mobile" };

export const feedbackTaskKey = (id: number) => `feedback:${id}`;
export const feedbackIdFromKey = (key: string) => (key.startsWith("feedback:") ? Number(key.slice(9)) : null);

function stamp(iso: string) {
  const d = new Date(iso.includes("T") ? iso : `${iso.replace(" ", "T")}Z`);
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
}

function toTask(f: Feedback, reviewUrl: string): AgentTask {
  const ageDays = (Date.now() - new Date(`${f.createdAt.replace(" ", "T")}Z`).getTime()) / 86_400_000;
  const short = f.body.replace(/\s+/g, " ").slice(0, 90);
  return {
    key: feedbackTaskKey(f.id),
    type: "client_feedback",
    category: "feedback",
    title: `Client feedback #${f.number} on ${f.pagePath}: “${short}${f.body.length > 90 ? "…" : ""}”`,
    why: f.body,
    evidence: [
      `${f.authorName} · ${stamp(f.createdAt)} ET · ${DEVICE[f.device] || f.device}${f.viewportWidth ? ` ${f.viewportWidth}px` : ""}${f.browser ? ` · ${f.browser}` : ""}`,
      ...(f.anchor?.text ? [`Pinned on: “${f.anchor.text.slice(0, 120)}”`] : []),
      ...f.replies.map((r) => `${r.isTeam ? "MMG" : r.authorName} replied ${stamp(r.createdAt)}: ${r.body.slice(0, 160)}`),
      ...(f.status === "in_progress" ? ["Marked in progress"] : []),
    ],
    impact: ageDays > 3 ? "high" : "medium",
    // Feedback sorts above everything else in its group, oldest first.
    score: 10_000 - f.number,
    path: f.pagePath,
    url: f.pageUrl,
    data: { feedbackId: f.id, reviewUrl: `${reviewUrl}?c=${f.id}`, selector: f.anchor?.selector || null, device: f.device },
  };
}

export async function syncFeedbackTasks(slug: string, appOrigin: string) {
  const db = await getDb();
  const comments = (await listFeedback(slug)).filter((f) => f.kind === "comment");
  if (comments.length === 0) return;
  const token = await getReviewLink(slug);
  const reviewUrl = `${appOrigin}/review/${token}`;
  const existing = await db.execute({
    sql: "SELECT task_key, status FROM agent_tasks WHERE client_slug = ? AND task_key LIKE 'feedback:%'",
    args: [slug],
  });
  const statusByKey = new Map(existing.rows.map((r) => [r.task_key as string, r.status as TaskStatus]));

  for (const f of comments) {
    const key = feedbackTaskKey(f.id);
    const current = statusByKey.get(key);
    if (f.status === "resolved") {
      if (current && !["done", "dismissed", "resolved"].includes(current)) {
        await db.execute({ sql: "UPDATE agent_tasks SET status = 'done', updated_at = datetime('now') WHERE client_slug = ? AND task_key = ?", args: [slug, key] });
      }
      continue;
    }
    const task = JSON.stringify(toTask(f, reviewUrl));
    if (!current) {
      await db.execute({ sql: "INSERT INTO agent_tasks (client_slug, task_key, task, status) VALUES (?, ?, ?, 'open')", args: [slug, key, task] });
    } else {
      // Reopened in the review tool: back into the queue (dismissed stays dismissed).
      const status = current === "done" || current === "resolved" ? "open" : current;
      await db.execute({
        sql: "UPDATE agent_tasks SET task = ?, status = ? WHERE client_slug = ? AND task_key = ?",
        args: [task, status, slug, key],
      });
    }
  }
}

// ── Work board ───────────────────────────────────────────────────────────────
// Every new client comment joins the client's feedback card on the Work board
// (lib/feedback-batches.ts). Its own Agents card is kept up to date too, for
// handing out just that one comment from the Agents tab.
export async function feedbackToWork(slug: string, feedbackId: number, appOrigin: string): Promise<WorkTask | null> {
  const f = await getFeedback(slug, feedbackId);
  if (!f || f.kind !== "comment" || f.isTeam) return null;
  const reviewUrl = `${appOrigin}/review/${await getReviewLink(slug)}`;
  await upsertManualTask(slug, toTask(f, reviewUrl));
  return addToBatch(slug, feedbackId);
}

// A task of its own for one comment: handed out from the Agents tab, or from
// before comments shared a card.
async function ownTask(slug: string, feedbackId: number) {
  const task = await workTaskForAgent(slug, feedbackTaskKey(feedbackId));
  return task && !task.dismissedAt ? task : null;
}

// A client replied on a comment, whoever started the thread: it's back on the
// board. The reply itself shows with the comment on the card.
export async function clientReplyToWork(slug: string, feedbackId: number, reply: { author: string; body: string }) {
  const f = await getFeedback(slug, feedbackId);
  if (!f || f.kind !== "comment") return;
  const own = await ownTask(slug, feedbackId);
  if (!own) return void (await addToBatch(slug, feedbackId));
  await addComment(own.id, { id: null, name: `${reply.author} (client)` }, reply.body);
  if (own.status === "done") await updateWorkTask(own.id, { status: "todo" });
}

// Keeps the board in step with the comment: resolved in the review tool means
// done; reopened means back to To do.
export async function syncWorkForFeedback(slug: string, feedbackId: number, status: FeedbackStatus) {
  const onCard = await syncBatch(slug, feedbackId, status);
  const own = await ownTask(slug, feedbackId);
  if (!own) {
    // An older client comment, from before the board had feedback, was reopened.
    if (!onCard && status !== "resolved" && !(await getFeedback(slug, feedbackId))?.isTeam) await addToBatch(slug, feedbackId);
    return;
  }
  if (status === "resolved" && own.status !== "done") await updateWorkTask(own.id, { status: "done" });
  else if (status !== "resolved" && own.status === "done") await updateWorkTask(own.id, { status: "todo" });
}
