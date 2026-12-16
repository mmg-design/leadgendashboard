import { NextRequest, NextResponse } from "next/server";
import { getViewer } from "@/lib/viewer";
import { getClient } from "@/lib/clients";
import { getTask, updateTask } from "@/lib/agent-tasks";
import { runAgent } from "@/lib/agent-runner";
import { AgentError } from "@/lib/agent-llm";
import { addComment, getWorkTask, linkAgentTask, updateWorkTask } from "@/lib/work-tasks";
import { prepareBatchForAgent } from "@/lib/feedback-batches";
import { canSee, notifyOwner } from "@/lib/work-access";

export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

// Runs an agent on the task (the owner, or the person it's assigned to). The
// draft lands in the client's Agents tab too, where it can be applied; nothing
// changes on the client's site here. The task moves to review.
export async function POST(req: NextRequest, { params }: Params) {
  const viewer = await getViewer(req.cookies);
  if (!viewer) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const found = await getWorkTask(Number((await params).id));
  if (!found || !canSee(viewer, found)) return NextResponse.json({ error: "Task not found." }, { status: 404 });
  if (!found.clientSlug) return NextResponse.json({ error: "Pick a client first: agents work on a client's site." }, { status: 400 });

  const clientSlug = found.clientSlug;

  try {
    const work = await prepareBatchForAgent(found);
    const key = await linkAgentTask(work, viewer.name);
    const [config, task] = await Promise.all([getClient(clientSlug), getTask(clientSlug, key)]);
    if (!config || !task) return NextResponse.json({ error: "Client not found." }, { status: 404 });
    const output = await runAgent(task, config);
    await updateTask(clientSlug, key, { output, status: task.status === "applied" || task.status === "done" ? task.status : "drafted" });
    // The draft comes back onto the task, with a link to where it lives.
    const reviewUrl = typeof task.data?.reviewUrl === "string" ? task.data.reviewUrl : "";
    const draftLink = `${req.nextUrl.origin}/work?task=${work.id}`;
    await addComment(work.id, { id: null, name: "MMG agent" }, [
      `Draft ready. ${output.summary}`,
      output.clientReply ? `Reply drafted for the client (review and send it from this task):\n“${output.clientReply}”` : "",
      output.clientReplies?.length ? `${output.clientReplies.length} ${output.clientReplies.length === 1 ? "reply" : "replies"} drafted for the client. Review and send each one under its comment on this task.` : "",
      `Draft: ${draftLink}`,
      reviewUrl ? `Client's comment: ${reviewUrl}` : "",
    ].filter(Boolean).join("\n\n"));
    const updated = work.status === "todo" || work.status === "in_progress" ? await updateWorkTask(work.id, { status: "review" }) : work;
    if (updated.status !== work.status) {
      notifyOwner({ kind: "status", from: work.status, to: updated.status }, updated, { name: `${viewer.name}'s agent`, isOwner: viewer.isOwner }, req.nextUrl.origin, config.name);
    }
    return NextResponse.json({ ok: true, output, task: updated });
  } catch (err) {
    console.error("Delegated agent run failed:", err);
    const message = err instanceof AgentError ? err.message : err instanceof Error && err.message.startsWith("Pick a client") ? err.message : "The agent hit an error. Try again.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
