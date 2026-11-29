// DAILY JOB: collect -> AI summary + scores -> rank -> save for the dashboard.
import { loadJson, saveJson, loadSettings, log, daysAgo, DATA_FILE, HEALTH_FILE, PUBLIC_FILE } from "./lib.js";
import { collectAll } from "./collectors.js";
import { enrichPending } from "./ai.js";
import { scoreItem, markDuplicates, rankable } from "./score.js";
import { sendTelegram, esc } from "./telegram.js";

export function addItems(db, items) {
  let added = 0;
  for (const it of items) {
    const old = db.items[it.id];
    if (old) {
      old.signals = it.signals; // keep upvotes etc. fresh
      continue;
    }
    db.items[it.id] = { ...it, firstSeen: new Date().toISOString(), ai: null };
    added++;
  }
  return added;
}

export function prune(db, keepDays) {
  const cutoff = new Date(daysAgo(keepDays)).toISOString();
  for (const [id, it] of Object.entries(db.items)) {
    if (it.published < cutoff && it.firstSeen < cutoff) delete db.items[id];
  }
}

export function publicData(db, settings, results) {
  const items = Object.values(db.items)
    .filter(rankable)
    .sort((a, b) => b.score.total - a.score.total)
    .map((it) => ({
      id: it.id,
      source: it.source,
      seenIn: it.seenIn,
      kind: it.kind,
      title: it.name,
      url: it.url,
      published: it.published,
      signals: it.signals,
      ...it.ai,
      parts: it.score.parts,
      total: it.score.total,
    }));
  return { updated: new Date().toISOString(), weights: settings.weights, sources: results, items };
}

async function main() {
  const settings = loadSettings();
  // Backfill: one-time look back many days (Actions → Daily collect → Run workflow → backfill days).
  const backfill = Number(process.env.BACKFILL_DAYS || 0);
  if (backfill > 0) {
    const b = settings.backfill || {};
    log(`BACKFILL: looking back ${backfill} days`);
    settings.lookbackDays = backfill;
    settings.sources.hackernews.minPoints = b.hnMinPoints ?? 50;
    settings.sources.ycombinator.maxCompanies = b.ycMax ?? 200;
    settings.ai.maxItemsPerRun = b.aiMaxItems ?? 800;
  }
  const db = loadJson(DATA_FILE, { items: {} });
  const health = loadJson(HEALTH_FILE, {});

  log("Collecting from sources...");
  const { items, results } = await collectAll(settings);
  for (const [name, r] of Object.entries(results)) log(`  ${name}: ${r.ok ? (r.skipped ? "skipped (" + r.skipped + ")" : r.count + " items") : "FAILED - " + r.error}`);
  log(`Added ${addItems(db, items)} new items.`);

  log("Asking AI to summarize and score...");
  const ai = await enrichPending(db, settings);
  log(`AI done: ${ai.enriched} items. Still waiting: ${ai.waiting}.`);

  for (const it of Object.values(db.items)) it.score = scoreItem(it, settings.weights);
  markDuplicates(Object.values(db.items));
  prune(db, settings.keepDays || 90);

  saveJson(DATA_FILE, db);
  saveJson(PUBLIC_FILE, publicData(db, settings, results));

  // Alert once when a source has failed 3 runs in a row (for example, a website changed).
  const alerts = [];
  for (const [name, r] of Object.entries(results)) {
    health[name] = r.ok ? 0 : (health[name] || 0) + 1;
    if (health[name] === 3) alerts.push(`<b>${esc(name)}</b>: ${esc(r.error)}`);
  }
  saveJson(HEALTH_FILE, health);
  if (alerts.length && process.env.TELEGRAM_BOT_TOKEN) {
    await sendTelegram("Startup Radar: these sources failed 3 days in a row:\n\n" + alerts.join("\n\n")).catch((e) => log("Alert failed:", e.message));
  }
  log("Done.");
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
