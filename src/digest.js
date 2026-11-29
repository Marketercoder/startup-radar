// WEEKLY JOB (Monday): send the Top 10 new ideas of the week to Telegram.
import { loadJson, saveJson, loadSettings, log, daysAgo, DATA_FILE } from "./lib.js";
import { rankable } from "./score.js";
import { sendTelegram, esc } from "./telegram.js";

const SOURCE_NAMES = {
  hackernews: "Hacker News",
  ycombinator: "Y Combinator",
  techcrunch: "TechCrunch",
  appstore: "App Store",
  producthunt: "Product Hunt",
  reddit: "Reddit",
};

const TEXT = {
  en: { title: "Top startup ideas this week", why: "For Uzbekistan", none: "No new ideas this week.", dash: "Open dashboard" },
  uz: { title: "Haftaning eng yaxshi startap g'oyalari", why: "O'zbekiston uchun", none: "Bu hafta yangi g'oya yo'q.", dash: "Dashboardni ochish" },
};

export function pickTop(db, settings) {
  const since = new Date(daysAgo(settings.lookbackDays || 7)).toISOString();
  return Object.values(db.items)
    .filter((it) => rankable(it) && !it.sentAt && it.published >= since)
    .sort((a, b) => b.score.total - a.score.total)
    .slice(0, settings.digestSize || 10);
}

export function formatDigest(top, settings) {
  const t = TEXT[settings.language] || TEXT.en;
  const date = new Date().toISOString().slice(0, 10);
  if (!top.length) return `<b>${t.title}</b> (${date})\n\n${t.none}`;
  const blocks = top.map((it, i) => {
    const src = (it.seenIn || [it.source]).map((s) => SOURCE_NAMES[s] || s).join(", ");
    return [
      `<b>${i + 1}. ${esc(it.ai.name || it.name)}</b> — ${it.score.total}/10`,
      esc(it.ai.summary),
      `${t.why}: ${esc(it.ai.localIdea)}`,
      `<i>${esc(it.ai.category)} · ${esc(src)}</i> · <a href="${esc(it.url)}">link</a>`,
    ].join("\n");
  });
  return `<b>${t.title}</b> (${date})\n\n` + blocks.join("\n\n");
}

async function main() {
  const settings = loadSettings();
  const db = loadJson(DATA_FILE, { items: {} });
  const top = pickTop(db, settings);
  const t = TEXT[settings.language] || TEXT.en;
  const button = settings.dashboardUrl ? { text: t.dash, url: settings.dashboardUrl } : undefined;
  await sendTelegram(formatDigest(top, settings), button);
  if (!process.env.DRY_RUN) {
    const now = new Date().toISOString();
    for (const it of top) it.sentAt = now;
    saveJson(DATA_FILE, db);
  }
  log(`Digest sent with ${top.length} ideas.`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
