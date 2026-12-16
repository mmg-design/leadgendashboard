import type { ClientConfig } from "./clients";
import type { StoredTask } from "./agent-tasks";
import { runStructured, type JsonSchema } from "./agent-llm";
import { fetchPage, sitemapUrls, type PageSnapshot } from "./page-fetch";
import { getAnswer } from "./airt";
import type { IndexStatus } from "./gsc";
import { normalizePath } from "./page-behavior";
import type { WebflowPlan } from "./webflow-plan";

// What each agent produces. Every field is optional except summary and steps,
// so the Agents tab can render any task's draft with one component.
export interface AgentOutput {
  summary: string;
  seo?: { title: string; metaDescription: string; h1: string };
  sections?: { heading: string; body: string }[];
  faq?: { question: string; answer: string }[];
  newPage?: { slug: string; bodyHtml: string };
  targetPage?: string;
  schemaJsonLd?: string;
  internalLinks?: { fromPage: string; anchorText: string }[];
  outreach?: { target: string; approach: string; pitchSubject: string; pitchBody: string; followUp?: string }[];
  findings?: { issue: string; likelyCause: string; fix: string }[];
  proposedChange?: string;
  clientReply?: string;
  clientReplies?: { number: number; reply: string }[]; // one per comment, on a client's shared feedback card
  steps: { title: string; detail: string }[];
  // The exact Webflow changes this draft implies, checked against the live site.
  webflowPlan?: WebflowPlan | null;
  model: string;
  generatedAt: string;
}

// ── Schema pieces ───────────────────────────────────────────────────────────

const str = (description?: string): JsonSchema => ({ type: "string", ...(description ? { description } : {}) });
const obj = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: "object", properties });
const arr = (items: JsonSchema, description?: string): JsonSchema => ({ type: "array", items, ...(description ? { description } : {}) });

const SUMMARY = str("Under 40 words: what you drafted and why it should work. Do not describe how you followed the instructions.");
const SEO = obj({
  title: str("SEO title tag, 50-60 characters, primary keyword near the start"),
  metaDescription: str("140-155 characters, specific benefit plus a reason to click"),
  h1: str("The page's single H1"),
});
const STEPS = arr(obj({ title: str(), detail: str() }), "Checklist for whoever implements this, in order. Include anything you couldn't do yourself.");
const FAQ = arr(obj({ question: str(), answer: str("40-80 words, answer first") }));
const SECTIONS = arr(obj({ heading: str("H2 heading"), body: str("Ready-to-paste copy. Plain text with short paragraphs; use '- ' for list items.") }));
const JSONLD = str("A complete JSON-LD script body (JSON only, no <script> tag). Empty string if not useful.");
const NEW_PAGE = obj({
  slug: str("URL slug, lowercase-hyphenated, no leading slash"),
  bodyHtml: str("Full page body as clean semantic HTML: h2, h3, p, ul, ol, li, strong, em, a. No h1 (it's separate), no classes, no inline styles, no scripts."),
});

const LINK_OUTREACH = arr(obj({
  target: str("Who to contact and how to reach them (editor, site owner, listings form), with where to find the address if you don't know it"),
  approach: str("Why this site would link and exactly where the link would go"),
  pitchSubject: str("Email subject, specific and under 60 characters"),
  pitchBody: str("Ready-to-send email, under 120 words, one clear ask, opening with something specific to their site, [placeholders] for unknowns"),
  followUp: str("A 2-3 sentence follow-up to send 4-5 days later if there's no reply"),
}));

const SCHEMAS: Record<string, JsonSchema> = {
  ctr: obj({ summary: SUMMARY, seo: SEO, steps: STEPS }),
  onpage: obj({ summary: SUMMARY, seo: SEO, schemaJsonLd: JSONLD, steps: STEPS }),
  striking: obj({
    summary: SUMMARY,
    seo: SEO,
    sections: SECTIONS,
    faq: FAQ,
    internalLinks: arr(obj({ fromPage: str("Path of an existing page that should link here"), anchorText: str() })),
    steps: STEPS,
  }),
  missing_page: obj({ summary: SUMMARY, seo: SEO, newPage: NEW_PAGE, faq: FAQ, schemaJsonLd: JSONLD, steps: STEPS }),
  // Keyword Map pushes: the same shape as a striking-distance refresh (an
  // existing page) or a missing page (a planned one).
  keyword_target: obj({
    summary: SUMMARY,
    seo: SEO,
    sections: SECTIONS,
    faq: FAQ,
    internalLinks: arr(obj({ fromPage: str("Path of an existing page that should link here"), anchorText: str() })),
    steps: STEPS,
  }),
  ai_prompt: obj({
    summary: SUMMARY,
    targetPage: str("Existing path to add this content to, or 'new' if it needs its own page"),
    seo: SEO,
    newPage: NEW_PAGE,
    faq: FAQ,
    schemaJsonLd: JSONLD,
    steps: STEPS,
  }),
  ai_source: obj({
    summary: SUMMARY,
    outreach: arr(obj({
      target: str("Who or what to contact on this site (editor, listing form, review profile, forum thread)"),
      approach: str("How to get included, specifically for this site"),
      pitchSubject: str("Email subject or post title; empty if not an email"),
      pitchBody: str("Ready-to-send message, under 150 words, with [placeholders] for anything you don't know"),
    })),
    steps: STEPS,
  }),
  link_gap: obj({ summary: SUMMARY, outreach: LINK_OUTREACH, steps: STEPS }),
  link_reclaim: obj({ summary: SUMMARY, outreach: LINK_OUTREACH, steps: STEPS }),
  link_broken: obj({
    summary: SUMMARY,
    proposedChange: str("The redirect to add, as: /old-path -> /new-path (301). Pick the closest live page from the list."),
    steps: STEPS,
  }),
  client_feedback: obj({
    summary: SUMMARY,
    proposedChange: str("The exact change: new copy word-for-word, or the precise design/layout change. Ready to paste or hand to the designer."),
    clientReply: str("A short, friendly reply to the client (2-3 sentences) confirming what will change. Plain text, no sign-off."),
    steps: STEPS,
  }),
  // Every open comment on a client's feedback card, in one go.
  client_feedback_batch: obj({
    summary: SUMMARY,
    proposedChange: str("The exact change for every comment, each under its number and page (like '#12 · /pricing'): new copy word-for-word, or the precise design/layout change. Leave no comment out."),
    clientReplies: arr(obj({
      number: { type: "integer", description: "The comment's number, as given" },
      reply: str("A short, friendly reply to that comment (1-3 sentences) confirming what will change, or asking the question that's blocking it. Plain text, no sign-off."),
    }), "One reply per comment"),
    steps: STEPS,
  }),
  // Work handed to an agent from the Work page: do the task itself.
  delegated: obj({
    summary: SUMMARY,
    proposedChange: str("The finished work itself, ready to use: full copy, the exact change, or the findings. Not a plan to do it."),
    steps: STEPS,
  }),
  ux_leak: obj({
    summary: SUMMARY,
    findings: arr(obj({ issue: str(), likelyCause: str("What on this page most likely causes it, based on the page content"), fix: str() })),
    steps: STEPS,
  }),
};

// ── Prompts ─────────────────────────────────────────────────────────────────

function system(config: ClientConfig, about: string) {
  return `You are a senior SEO and AI-search (GEO) specialist at MMG, a marketing agency, doing hands-on work for the client ${config.name} (${config.domain}).

About the client, from their homepage:
${about || "(homepage unavailable; infer carefully from the domain and task)"}

How you work:
- Write for the client's customers, in the client's voice. Clear, specific, confident. No hype words ("unlock", "elevate", "seamless", "cutting-edge"). No em dashes.
- Never invent facts: prices, years in business, license numbers, statistics, reviews, awards, staff names, addresses, phone numbers. Where a fact is needed, write a [placeholder in brackets] and add a step telling the team to fill it in.
- Search: put the primary keyword early in the title and H1, match the searcher's intent, and give a reason to click over the other results.
- AI search: AI engines quote pages that answer the question directly in the first sentence, name the business and what it does plainly, cover the specifics a buyer compares (who it's for, process, cost range, location, credentials), and back claims with facts. Structure content so a sentence can be lifted as an answer.
- Everything you return should be ready to paste or ship. Be concrete; skip generic advice.`;
}

function pageBlock(label: string, p: PageSnapshot | null) {
  if (!p?.ok) return `${label}: (couldn't load the live page)`;
  return `${label} (${p.url})
Title: ${p.title || "(none)"}
Meta description: ${p.metaDescription || "(none)"}
H1: ${p.h1.join(" | ") || "(none)"}
H2s: ${p.h2.join(" | ") || "(none)"}
Structured data types: ${p.jsonLdTypes.join(", ") || "(none)"}
Visible text:
${p.text.slice(0, 6000)}`;
}

const list = (items: string[]) => items.map((e) => `- ${e}`).join("\n");

function taskBlock(task: StoredTask) {
  return `Task: ${task.title}
Why it matters: ${task.why}
Evidence:
${list(task.evidence)}`;
}

// ── Indexing (no model needed) ──────────────────────────────────────────────

function indexingOutput(task: StoredTask, page: PageSnapshot | null): AgentOutput {
  const status = (task.data?.status || {}) as Partial<IndexStatus>;
  const steps: AgentOutput["steps"] = [];
  if (page?.ok && page.robotsNoindex) {
    steps.push({ title: "Remove the noindex tag", detail: "The live page has <meta name=\"robots\" content=\"noindex\">. In Webflow: Page settings, turn off \"Exclude this page from search results\" (or remove the custom robots meta), then publish." });
  }
  const canonicalPath = page?.canonical ? (() => { try { return normalizePath(new URL(page.canonical!, task.url).pathname); } catch { return null; } })() : null;
  if (page?.ok && canonicalPath && task.path && canonicalPath !== task.path) {
    steps.push({ title: "Fix the canonical URL", detail: `The page's canonical points to ${page.canonical}. If this page should rank on its own, set the canonical to its own URL.` });
  }
  if (!status.inSitemap) steps.push({ title: "Make sure Google reads it from the sitemap", detail: "Google hasn't seen this URL in a sitemap. In Webflow, check that sitemap indexing is on for this page (and its CMS collection, if it's a CMS page), then use Resubmit sitemap below." });
  if (!status.hasInternalLinks) steps.push({ title: "Link to it from a page Google already indexes", detail: "Add a link from the homepage, main navigation, footer, or a related page. Pages with no internal links are often skipped." });
  if (page?.ok && page.text.length < 1200) steps.push({ title: "Add more useful content", detail: `The page has only about ${Math.round(page.text.split(/\s+/).length)} words of text. Thin pages are often crawled but not indexed. Aim for a complete answer to what the page is about.` });
  // Google's own fix list overlaps with the steps above; keep only what's new.
  for (const fix of status.fixes || []) {
    if (!/sitemap|link|request indexing/i.test(fix)) steps.push({ title: fix, detail: "" });
  }
  steps.push({ title: "Request indexing in Search Console", detail: "Open the URL in Search Console's URL Inspection and press Request indexing. Google doesn't allow this from an API for regular pages." });
  return {
    summary: status.reason || `Google reports “${status.coverage || "not indexed"}” for this page.`,
    steps,
    model: "Rules",
    generatedAt: new Date().toISOString(),
  };
}

// Junk link bursts need a check, not a draft, so this one is plain rules.
function junkLinksOutput(task: StoredTask): AgentOutput {
  const d = (task.data || {}) as { count?: number; from?: string; to?: string; sample?: string[] };
  return {
    summary: `${d.count ?? "Many"} link-farm domains started linking between ${d.from} and ${d.to}. Google discounts these automatically, so the work is a quick check, not a cleanup.`,
    steps: [
      { title: "Check for a manual action", detail: "In Search Console, open Security & Manual actions, then Manual actions. If it says No issues detected, there is nothing to fix." },
      { title: "Don't disavow yet", detail: "Google's advice is to disavow only when there's a manual action or you bought links. A disavow file can't add value back, and a wrong one removes good links." },
      { title: "Watch rankings for two weeks", detail: "If tracked keywords drop sharply while these keep arriving, export the domains from SE Ranking and upload a disavow file (domain: lines) in Search Console's disavow tool." },
      { title: "Keep the report honest", detail: `These are counted as junk in the Links tab, so the client's real link count isn't inflated. Examples: ${(d.sample || []).join(", ")}.` },
    ],
    model: "Rules",
    generatedAt: new Date().toISOString(),
  };
}

// ── Run ─────────────────────────────────────────────────────────────────────

export async function runAgent(task: StoredTask, config: ClientConfig): Promise<AgentOutput> {
  const origin = `https://${config.domain.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  const pageUrl = task.url || (task.path ? `${origin}${task.path}` : null);
  const [home, page] = await Promise.all([
    fetchPage(`${origin}/`),
    pageUrl && task.path !== "/" ? fetchPage(pageUrl) : Promise.resolve(null),
  ]);
  const target = task.path === "/" ? home : page;

  if (task.type === "indexing") return indexingOutput(task, target);
  if (task.type === "link_junk") return junkLinksOutput(task);

  const about = home.ok ? `${home.title}\n${home.metaDescription}\n${home.text.slice(0, 2500)}` : "";
  let prompt = "";

  switch (task.type) {
    case "ctr": {
      prompt = `${taskBlock(task)}

${pageBlock("The page", target)}

Rewrite this page's title tag and meta description so more searchers click it. The queries above are what people actually searched to see it; the title should make the page obviously the best answer to the biggest of them. Keep the H1 consistent with the new title. Steps should cover where to change it and anything to check after.`;
      break;
    }
    case "onpage": {
      prompt = `${taskBlock(task)}

${pageBlock("The page", target)}

Fix every issue in the evidence. Write a new title, meta description, and H1 if the current ones have problems (otherwise return the current ones unchanged). Write JSON-LD that fits the page: Organization or LocalBusiness (with the right subtype) for the homepage, Service or FAQPage for service pages, Article for posts. Only include properties you can support from the page; use [placeholders] for unknown values like phone or address. Steps should say exactly where each fix goes in Webflow (Page settings fields; JSON-LD goes in Page settings, Custom code, Inside <head> tag, wrapped in <script type="application/ld+json">).`;
      break;
    }
    case "striking": {
      const sitemap = (await sitemapUrls(origin).catch(() => [])).slice(0, 60);
      prompt = `${taskBlock(task)}

${pageBlock("The page", target)}

Other pages on the site:
${list(sitemap.map((u) => u.replace(origin, "") || "/"))}

This page already ranks on page one or two for the keywords above. Write the refresh that gets it into the top 3: a sharper title, meta, and H1 for the lead keyword; 2-4 new sections that cover what the current page is missing for these searches (only things the current page doesn't already say well); 4-6 FAQs people actually ask about this topic; and 2-4 internal links from existing pages (pick real paths from the list) with natural anchor text. Steps should say where each new section goes on the page.`;
      break;
    }
    case "missing_page": {
      const sitemap = (await sitemapUrls(origin).catch(() => [])).slice(0, 80);
      prompt = `${taskBlock(task)}

Pages the site already has:
${list(sitemap.map((u) => u.replace(origin, "") || "/"))}

First check the keyword fits what ${config.name} actually offers (from the homepage above). If it doesn't (it was tracked by mistake, or it's a person's or competitor's name), say so plainly in the summary, return empty strings for the page fields and empty lists, and add one step: remove the keyword from SE Ranking tracking.

Otherwise, write a complete new page that ranks for “${task.keywords?.[0]}” and converts the searcher. Match the search intent (${String(task.data?.intent || "unknown")}). 900-1400 words in bodyHtml, answer-first opening paragraph, scannable H2s, a clear next step that fits the client (contact, quote, consultation, etc.). Don't duplicate an existing page; if one is close, say so in the steps and link to it from the new page. Include FAQs and FAQPage JSON-LD built from them. Steps should cover publishing it in Webflow, linking to it from 2-3 existing pages (name them), and adding it to navigation if it's a core service.`;
      break;
    }
    case "keyword_target": {
      const sitemap = (await sitemapUrls(origin).catch(() => [])).slice(0, 80);
      const terms = (task.data?.terms || []) as { keyword: string; priority: string; primary: boolean; position: number | null }[];
      const termList = list(terms.map((t) => `${t.primary ? "PRIMARY " : ""}“${t.keyword}” (${t.priority}, ${t.position ? `ranks #${t.position}` : "not in the top 100"})`));
      if (task.data?.planned) {
        prompt = `${taskBlock(task)}

Target keywords for this page (the team assigned these in the Keyword Map):
${termList}

Pages the site already has:
${list(sitemap.map((u) => u.replace(origin, "") || "/"))}

This page doesn't exist yet. Write it so it can rank for the primary keyword and naturally covers the others: the primary keyword in the title (near the start), the H1 and the opening paragraph; the others in the meta description, the opening paragraph or H2s. 900-1400 words in bodyHtml, answer-first opening paragraph, scannable H2s, a clear next step that fits the client. Follow the team's recommendations in the evidence. Include FAQs and FAQPage JSON-LD built from them. Steps should cover publishing it in Webflow and linking to it from 2-3 existing pages (name them).`;
      } else {
        prompt = `${taskBlock(task)}

Target keywords for this page (the team assigned these in the Keyword Map):
${termList}

${pageBlock("The page", target)}

Other pages on the site:
${list(sitemap.map((u) => u.replace(origin, "") || "/"))}

Make this page the clear best result for its target keywords. Carry out the team's recommendations in the evidence; they come from the page's live title, meta description, H1 and opening paragraph and from current rankings. The primary keyword belongs in the title (near the start), the H1 and the opening paragraph; the others in the meta description, the opening paragraph or H2s, worded naturally. Return the current title, meta or H1 unchanged if they already do the job. Add 1-4 new sections only for what the page is missing for these searches, 4-6 FAQs people actually ask, and 2-4 internal links from existing pages (real paths from the list) with natural anchor text. Steps should say where each change goes in Webflow, including any rewritten opening paragraph.`;
      }
      break;
    }
    case "ai_prompt": {
      const ref = task.data?.answerRef as { llmId: number; promptLlmId: number | null; date: string | null } | undefined;
      const siteId = config.integrations.seRanking?.projectId || "";
      let answerBlock = "(The AI's answer text isn't available.)";
      if (ref?.promptLlmId && siteId) {
        const answer = await getAnswer(siteId, ref.llmId, ref.promptLlmId, ref.date || new Date().toISOString().slice(0, 10)).catch(() => null);
        if (answer) {
          answerBlock = `What the AI answered (${answer.date}):
${answer.text.slice(0, 5000)}

Brands it named, in order: ${answer.brands.map((b) => b.name).join(", ") || "(none)"}
Sources it cited: ${answer.sources.map((s) => s.url).slice(0, 12).join(", ") || "(none)"}`;
        }
      }
      const sitemap = (await sitemapUrls(origin).catch(() => [])).slice(0, 80);
      prompt = `${taskBlock(task)}

The prompt people ask AI: “${task.prompt}”

${answerBlock}

Pages the client's site already has:
${list(sitemap.map((u) => u.replace(origin, "") || "/"))}

Make ${config.name} the obvious recommendation for this prompt. Decide whether the content belongs on an existing page (give its path in targetPage) or a new page ('new'). Either way, write the content in newPage.bodyHtml: an opening that directly answers the prompt and names ${config.name} and what it does, then the specifics the AI's answer used to pick the brands it named (and anything it got wrong or left out), written so AI engines can quote it. If it's an existing page, newPage.slug is that page's slug and bodyHtml is the section(s) to add. Include FAQs matching follow-up questions and FAQPage JSON-LD. Steps must include off-site work: which of the cited sources to get ${config.name} listed or mentioned on, and why.`;
      break;
    }
    case "ai_source": {
      const site = await fetchPage(`https://${task.domain}`).catch(() => null);
      const prompts = (task.data?.trackedPrompts as string[]) || [];
      prompt = `${taskBlock(task)}

The site AI engines keep citing: ${task.domain}
${site?.ok ? `What it is (from its homepage): ${site.title}. ${site.metaDescription} ${site.text.slice(0, 1200)}` : "(Couldn't load the site; use what you know about it.)"}

Prompts the client tracks, where this site shows up as a source:
${list(prompts)}

Plan how ${config.name} gets mentioned on ${task.domain}. Work out what kind of site it is (directory, review platform, publication, association, forum, competitor, government) and give the realistic route for that kind of site: claim or create a listing, request inclusion in a roundup, contribute an expert quote or guest post, answer a thread, earn a review, or pitch an editor. Write 1-3 outreach items with ready-to-send messages. If ${task.domain} is a competitor or a site that would never mention another business, say so in the summary and instead give the closest alternative route. Steps should be specific to this site.`;
      break;
    }
    case "link_gap": {
      const d = (task.data || {}) as { competitors?: string[]; authority?: number };
      const site = await fetchPage(`https://${task.domain}`).catch(() => null);
      const sitemap = (await sitemapUrls(origin).catch(() => [])).slice(0, 60);
      prompt = `${taskBlock(task)}

The prospect: ${task.domain} (domain authority ${d.authority ?? "unknown"})
${site?.ok ? `What it is (from its homepage): ${site.title}. ${site.metaDescription} ${site.text.slice(0, 1500)}` : "(Couldn't load the site; use what you know about it.)"}

It links to these competitors of ${config.name}: ${(d.competitors || []).join(", ")}

Pages on ${config.name}'s site that could be linked to:
${list(sitemap.map((u) => u.replace(origin, "") || "/"))}

Plan how ${config.name} earns a link from ${task.domain}. First work out what kind of site it is and why it links to those competitors: a local directory or chamber listing, an association member list, a resource roundup, a news or blog article, a sponsorship, a press release network, or a partner page. Give the realistic route for that kind of site (submit a listing, join, request inclusion, offer an expert quote or guest article, pitch a story). If it's a paid press release network or a link farm, say so plainly in the summary and recommend whether it's worth it. Write 1-2 outreach items with ready-to-send emails and follow-ups, and name the exact page on ${config.name}'s site the link should point to. Steps should be specific to this site.`;
      break;
    }
    case "link_reclaim": {
      const d = (task.data || {}) as { urlFrom?: string; urlTo?: string; anchor?: string; title?: string; date?: string; reason?: string };
      const stillThere = page?.ok ? (page.text.toLowerCase().includes(config.name.toLowerCase()) ? "The page still mentions the client by name." : "The page no longer mentions the client by name.") : "The page couldn't be loaded (it may have been removed or moved).";
      prompt = `${taskBlock(task)}

The lost link:
- Was on: ${d.urlFrom}${d.title ? ` (“${d.title}”)` : ""}
- Pointed to: ${d.urlTo}${d.anchor ? ` with the text “${d.anchor}”` : ""}
- Lost on: ${d.date}${d.reason ? ` (SE Ranking's reason: ${d.reason.replace(/_/g, " ")})` : ""}
- ${stillThere}
${page?.ok ? `
The page today: ${page.title}
${page.text.slice(0, 1500)}` : ""}

Work out why the link went away (the listing expired, the page was redesigned, the URL the link pointed to changed, the article was edited) and the fastest way to get it back. If it's a directory or chamber listing, the fix is usually renewing or re-claiming the listing; say where. If it's an article, write a short, friendly email to the author or editor asking to restore it, pointing to the right current URL on ${origin}. If the link pointed to an old URL on the client's site that no longer works, add a step to redirect it. Write 1 outreach item (with a follow-up) unless it's a self-serve fix.`;
      break;
    }
    case "link_broken": {
      const d = (task.data || {}) as { refdomains?: number; status?: number };
      const sitemap = (await sitemapUrls(origin).catch(() => [])).slice(0, 100);
      prompt = `${taskBlock(task)}

${task.url} returns ${d.status} but ${d.refdomains} other ${d.refdomains === 1 ? "site links" : "sites link"} to it, so that link value is wasted.

Live pages on the site:
${list(sitemap.map((u) => u.replace(origin, "") || "/"))}

Pick the live page that best matches what ${task.path} used to be about (from its URL and the site's pages) and give the 301 redirect in proposedChange. Steps: add it in Webflow (Site settings, Publishing, 301 redirects), publish, then check the old URL lands on the new page. If no page is a reasonable match, say so and recommend recreating the page instead.`;
      break;
    }
    case "client_feedback": {
      const d = (task.data || {}) as { selector?: string | null; device?: string; batch?: boolean; pages?: string[] };
      if (d.batch) {
        const pages = await Promise.all((d.pages || []).slice(0, 8).map((u) => fetchPage(u)));
        prompt = `A client left these comments on their live website using MMG's review tool. Turn every one into the exact change.

${task.why}

The pages they're on:

${pages.map((p) => pageBlock("Page", p)).join("\n\n")}

Work out precisely what each comment asks for. A comment that's only a piece of text is usually the new wording for the element it's pinned on. In proposedChange, take the comments in page order and give each its own heading with its number: replacement copy word-for-word, or the exact design or layout change (which element, what to change, on which breakpoints). Where comments overlap, say so and make one change that covers them. If one is unclear, say what you'd assume and ask in its reply. Steps should say where to make the changes in Webflow (page, section, element, breakpoint), grouped so each page is only opened once, and to resolve each comment after publishing.`;
        break;
      }
      prompt = `A client left this comment on their live website using MMG's review tool. Turn it into the exact change.

Client's comment (on ${task.path}, viewed on ${d.device || "desktop"}):
"${task.why}"

${list(task.evidence)}
${d.selector ? `Element they clicked (CSS path): ${d.selector}` : ""}

${pageBlock("The page", target)}

Work out precisely what they want changed. If it's copy, write the replacement word-for-word in proposedChange (match the page's tone and length). If it's design or layout, describe the exact change (which element, what to change, on which breakpoints). If the request is unclear, say what you'd assume and put a clarifying question in clientReply. Steps should say where to make the change in Webflow (page, section, element, breakpoint) and to resolve the comment after publishing.`;
      break;
    }
    case "delegated": {
      prompt = `MMG's owner delegated this task to you for ${config.name}. Do the work itself, not a plan for it.

Task: ${task.title}
Instructions: ${task.why}
${list(task.evidence)}

${task.path ? pageBlock("The page", target) : ""}

Put the finished deliverable in proposedChange: if the task calls for copy, write it in full and match the site's tone; if it calls for a technical or design change, give the exact change; if it calls for research or analysis, give the findings and what to do about them. If something is genuinely unclear, state the assumption you made. Steps say how to finish and ship it (where in Webflow or which tool), including anything you couldn't do yourself.`;
      break;
    }
    case "ux_leak": {
      prompt = `${taskBlock(task)}

${pageBlock("The page", target)}

Microsoft Clarity shows visitors getting frustrated on this page. From the page's content and structure, work out the most likely causes for each signal (rage clicks usually mean something looks clickable or is slow to respond; dead clicks mean non-link text or images people expect to open; quick backs mean the page didn't match what they expected; error clicks mean broken scripts). Give specific fixes. Steps should include watching 5 Clarity recordings filtered to this page and the signal to confirm before changing anything.`;
      break;
    }
  }

  const schema = task.type === "keyword_target" && task.data?.planned ? SCHEMAS.missing_page : task.type === "client_feedback" && task.data?.batch ? SCHEMAS.client_feedback_batch : SCHEMAS[task.type];
  const extra = typeof task.data?.ownerContext === "string" ? task.data.ownerContext.trim() : "";
  if (extra) prompt += `\n\nExtra context from MMG's team (follow it where it applies):\n${extra}`;
  const { output, model } = await runStructured<Omit<AgentOutput, "model" | "generatedAt">>(system(config, about), prompt, schema);
  // Summaries are meant to be two sentences; keep a runaway one readable.
  const summary = output.summary.length > 600 ? `${output.summary.slice(0, 597).replace(/\s+\S*$/, "")}…` : output.summary;
  return { ...output, summary, model, generatedAt: new Date().toISOString() };
}
