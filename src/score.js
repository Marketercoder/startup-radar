// Scoring: momentum comes from real numbers (upvotes, funding, chart rank).
// The other 5 scores come from the AI. Total = weighted average, 0-10.
import { normName } from "./lib.js";

const log10 = (n) => Math.log10(Math.max(1, n));
const cap = (n) => Math.max(0, Math.min(10, n));

export function momentum(it) {
  const s = it.signals || {};
  switch (it.source) {
    case "hackernews":
    case "reddit":
      // 10 points ~ 4, 100 points ~ 8, 300+ points = 10
      return cap(log10((s.points || 0) + 1) * 4 + Math.min(1, (s.comments || 0) / 100));
    case "producthunt":
      return cap(log10((s.votes || 0) + 1) * 3.5);
    case "techcrunch":
      // $1M ~ 3, $10M ~ 6, $100M ~ 9. No amount found = 4.
      return s.fundingUsd ? cap(3 * log10(s.fundingUsd / 1e5)) : 4;
    case "ycombinator":
      return 6;
    case "appstore":
      // #1 = 10, #100 = 5
      return cap(10 - ((s.chartRank || 100) - 1) / 20);
    default:
      return 5;
  }
}

export function scoreItem(it, weights) {
  if (!it.ai) return null;
  const parts = { momentum: momentum(it), ...it.ai.scores };
  let sum = 0;
  let wsum = 0;
  for (const [k, w] of Object.entries(weights)) {
    if (parts[k] == null) continue;
    sum += parts[k] * w;
    wsum += w;
  }
  return { parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v * 10) / 10])), total: wsum ? Math.round((sum / wsum) * 10) / 10 : 0 };
}

// The same startup can show up on HN, Product Hunt and TechCrunch. Keep the best one,
// mark the others as duplicates, and remember every source it appeared in.
export function markDuplicates(items) {
  const groups = new Map();
  for (const it of items) {
    if (!it.ai || !it.ai.isOpportunity) continue;
    const key = normName(it.ai.name || it.name);
    if (key.length < 3) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  for (const it of items) delete it.dupOf;
  for (const group of groups.values()) {
    if (group.length < 2) {
      group[0].seenIn = [group[0].source];
      continue;
    }
    group.sort((a, b) => (b.score?.total || 0) - (a.score?.total || 0) || a.id.localeCompare(b.id));
    const [best, ...rest] = group;
    best.seenIn = [...new Set(group.map((g) => g.source))];
    for (const r of rest) r.dupOf = best.id;
  }
}

export function rankable(it) {
  return it.ai && it.ai.isOpportunity && !it.dupOf && it.score;
}
