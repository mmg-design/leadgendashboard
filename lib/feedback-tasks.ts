import { getDb } from "./db";
import { getFeedback, getReviewLink, listFeedback, type Feedback, type FeedbackStatus } from "./feedback";
import { upsertManualTask, type AgentTask, type TaskStatus } from "./agent-tasks";
import { addComment, createWorkTask, updateWorkTask, workTaskForAgent, type WorkTask } from "./work-tasks";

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
// Every new client comment lands on the Work board as an unassigned To do. Its
// Agents card is made at the same time (kept in source_ref) but not linked
// until the owner hands the task to an agent, so the board shows it as nobody's
// yet. Returns the task, or null when the comment is gone.
// A client's reply counts too, even on a thread the team started (anyAuthor).
export async function feedbackToWork(slug: string, feedbackId: number, appOrigin: string, opts: { anyAuthor?: boolean } = {}): Promise<WorkTask | null> {
  const f = await getFeedback(slug, feedbackId);
  if (!f || f.kind !== "comment" || (f.isTeam && !opts.anyAuthor)) return null;
  const key = feedbackTaskKey(f.id);
  const existing = await workTaskForAgent(slug, key);
  if (existing) return existing;
  const reviewUrl = `${appOrigin}/review/${await getReviewLink(slug)}`;
  await upsertManualTask(slug, toTask(f, reviewUrl));
  const short = f.body.replace(/\s+/g, " ").slice(0, 80);
  const notes = [
    `${f.authorName} commented on ${f.pagePath} (${DEVICE[f.device] || f.device}):`,
    `“${f.body}”`,
    ...(f.anchor?.text ? [`Pinned on: “${f.anchor.text.slice(0, 160)}”`] : []),
    `Open the comment: ${reviewUrl}?c=${f.id}`,
    "Assign it to someone, or hand it to the agent to draft the change and a reply to the client.",
  ].join("\n\n");
  return createWorkTask({
    title: `Client feedback: “${short}${f.body.length > 80 ? "…" : ""}”`,
    clientSlug: slug, notes, pagePath: f.pagePath, assigneeId: null, createdBy: null, source: "feedback", sourceRef: key,
  });
}

// A client replied on a comment: the reply goes on its Work task (made now if
// there isn't one), and a finished or dismissed task goes back to To do.
export async function clientReplyToWork(slug: string, feedbackId: number, appOrigin: string, reply: { author: string; body: string }) {
  const existing = await workTaskForAgent(slug, feedbackTaskKey(feedbackId));
  const task = existing || (await feedbackToWork(slug, feedbackId, appOrigin, { anyAuthor: true }));
  if (!task) return;
  await addComment(task.id, { id: null, name: `${reply.author} (client)` }, reply.body);
  if (existing && (task.status === "done" || task.dismissedAt)) await updateWorkTask(task.id, { status: "todo", dismissed: false });
}

// Unresolved client comments that have no Work task yet (from before tasks were
// made automatically) get one: open ones in To do, in-progress ones in In progress.
export async function backfillFeedbackWork(appOrigin: string): Promise<number> {
  const db = await getDb();
  const res = await db.execute(`SELECT f.id, f.client_slug, f.status FROM feedback f
    WHERE f.kind = 'comment' AND f.is_team = 0 AND f.status != 'resolved'
      AND NOT EXISTS (SELECT 1 FROM work_tasks w WHERE w.client_slug = f.client_slug
        AND (w.source_ref = 'feedback:' || f.id OR w.agent_task_key = 'feedback:' || f.id))
    ORDER BY f.id`);
  let made = 0;
  for (const r of res.rows) {
    const task = await feedbackToWork(r.client_slug as string, Number(r.id), appOrigin);
    if (!task) continue;
    if (r.status === "in_progress") await updateWorkTask(task.id, { status: "in_progress" });
    made++;
  }
  return made;
}

// Keeps the Work task in step with the comment: resolved in the review tool
// means done; reopened means back to To do.
export async function syncWorkForFeedback(slug: string, feedbackId: number, status: FeedbackStatus) {
  const task = await workTaskForAgent(slug, feedbackTaskKey(feedbackId));
  if (!task) return;
  if (status === "resolved" && task.status !== "done") await updateWorkTask(task.id, { status: "done" });
  else if (status !== "resolved" && task.status === "done") await updateWorkTask(task.id, { status: "todo" });
}
