// One-off: give every unresolved client comment that has no Work task one.
// Usage: npx tsx --env-file=.env.local scripts/backfill-feedback-work.ts https://data.mmg.studio
import { backfillFeedbackWork } from "../lib/feedback-tasks";

const origin = process.argv[2];
if (!origin?.startsWith("http")) throw new Error("Pass the app's origin, e.g. https://data.mmg.studio");
backfillFeedbackWork(origin).then((n) => console.log(`Created ${n} Work task${n === 1 ? "" : "s"}.`));
