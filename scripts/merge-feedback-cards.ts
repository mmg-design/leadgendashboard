// One-off: combine the old one-card-per-comment feedback tasks into one card
// per client, and add any open client comment that isn't on a card yet. Comments
// in the review tool aren't changed, and the old cards are dismissed, not
// deleted. Safe to run again.
// Usage: npx tsx --env-file=.env.local scripts/merge-feedback-cards.ts
import { addMissingToBatches, mergeCommentCards } from "../lib/feedback-batches";

async function main() {
  for (const r of await mergeCommentCards()) {
    console.log(`${r.client}: ${r.merged.length} cards combined into task #${r.cardId} (${r.status})${r.assignees.length ? `, was assigned to member ${r.assignees.join(", ")}` : ""}${r.skipped.length ? `, left alone (agent working): ${r.skipped.join(", ")}` : ""}`);
  }
  console.log(`${await addMissingToBatches()} more comments added.`);
}
main();
