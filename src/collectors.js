// Collectors: each one pulls new items from one free public source.
// Every item has the same shape so the rest of the tool does not care where it came from.
import { fetchJson, fetchText, stripHtml, decodeEntities, daysAgo, loadJson, saveJson, ROOT } from "./lib.js";
import path from "node:path";

const CHART_FILE = path.join(ROOT, "data", "appstore-chart.json");

function item({ source, key, name, url, description, published, signals = {}, tags = [], kind = "startup" }) {
  return {
    id: `${source}:${key}`,
    source,
    kind, // "startup" = a product/company, "pain_point" = people complaining about a problem
    name: (name || "").trim().slice(0, 140),
    url,
    description: (description || "").trim().slice(0, 1500),
    published: new Date(published || Date.now()).toISOString(),
    signals,
    tags,
  };
}

// ---------- Hacker News (Show HN) — free official Algolia API ----------
export function parseHackerNews(json) {
  return (json.hits || []).map((h) => {
    const title = (h.title || "").replace(/^Show HN: ?/i, "");
    const name = title.split(/\s[–—-]\s|:\s/)[0];
    return item({
      source: "hackernews",
      key: h.objectID,
      name,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      description: `${title}. ${stripHtml(h.story_text || "")}`,
      published: h.created_at,
      signals: { points: h.points || 0, comments: h.num_comments || 0 },
    });
  });
}

async function hackernews(cfg, lookbackDays) {
  const since = Math.floor(daysAgo(lookbackDays) / 1000);
  const url =
    "https://hn.algolia.com/api/v1/search_by_date?tags=show_hn&hitsPerPage=1000" +
    `&numericFilters=created_at_i>${since},points>=${cfg.minPoints ?? 15}`;
  return parseHackerNews(await fetchJson(url));
}

// ---------- Y Combinator — free open dataset (yc-oss) ----------
export function parseYC(list, cfg, now = Date.now(), lookbackDays = 7) {
  const cutoff = now / 1000 - Math.max(45, lookbackDays) * 86400;
  return list
    .filter((c) => c.launched_at && c.launched_at > cutoff && c.status !== "Inactive")
    .sort((a, b) => b.launched_at - a.launched_at)
    .slice(0, cfg.maxCompanies ?? 60)
    .map((c) =>
      item({
        source: "ycombinator",
        key: c.slug || c.id,
        name: c.name,
        url: c.website || c.url,
        description: `${c.one_liner || ""}. ${c.long_description || ""}`,
        published: c.launched_at * 1000,
        signals: { ycBatch: c.batch || "", teamSize: c.team_size || 0 },
        tags: [c.industry, ...(c.tags || [])].filter(Boolean),
      })
    );
}

async function ycombinator(cfg, lookbackDays) {
  return parseYC(await fetchJson("https://yc-oss.github.io/api/companies/all.json"), cfg, Date.now(), lookbackDays);
}

// ---------- TechCrunch — free RSS feeds (funding news) ----------
export function parseFunding(text) {
  const m = text.match(/\$\s?(\d+(?:\.\d+)?)\s?(billion|million|thousand|[BMK])\b/i);
  if (!m) return 0;
  const unit = m[2][0].toUpperCase();
  return +m[1] * (unit === "B" ? 1e9 : unit === "M" ? 1e6 : 1e3);
}

export function parseRss(xml) {
  const items = [];
  for (const block of xml.match(/<item[\s\S]*?<\/item>/g) || []) {
    const get = (tag) => {
      const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return m ? decodeEntities(m[1]).trim() : "";
    };
    items.push({
      title: stripHtml(get("title")),
      link: get("link"),
      description: stripHtml(get("description")),
      pubDate: get("pubDate"),
      categories: (block.match(/<category[^>]*>([\s\S]*?)<\/category>/g) || []).map((c) => stripHtml(c)),
    });
  }
  return items;
}

// For going back months: TechCrunch's free WordPress API, "Fundraising" category.
async function techcrunchHistory(lookbackDays) {
  const after = new Date(daysAgo(lookbackDays)).toISOString().slice(0, 19);
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const posts = await fetchJson(
      `https://techcrunch.com/wp-json/wp/v2/posts?categories=577234943&after=${after}&per_page=100&page=${page}&_fields=date_gmt,link,title,excerpt`
    );
    for (const p of posts) {
      const title = stripHtml(p.title?.rendered || "");
      const description = stripHtml(p.excerpt?.rendered || "");
      out.push(
        item({
          source: "techcrunch",
          key: p.link.replace(/^https?:\/\/[^/]+/, "").replace(/\/$/, ""),
          name: title,
          url: p.link,
          description,
          published: p.date_gmt + "Z",
          signals: { fundingUsd: parseFunding(title + " " + description) },
          tags: ["Fundraising"],
        })
      );
    }
    if (posts.length < 100) break;
  }
  return out;
}

async function techcrunch(cfg, lookbackDays) {
  if (lookbackDays > 14) return techcrunchHistory(lookbackDays);
  const feeds = ["https://techcrunch.com/category/startups/feed/", "https://techcrunch.com/category/venture/feed/"];
  const seen = new Set();
  const out = [];
  for (const f of feeds) {
    for (const r of parseRss(await fetchText(f))) {
      if (seen.has(r.link) || new Date(r.pubDate).getTime() < daysAgo(lookbackDays)) continue;
      seen.add(r.link);
      out.push(
        item({
          source: "techcrunch",
          key: r.link.replace(/^https?:\/\/[^/]+/, "").replace(/\/$/, ""),
          name: r.title,
          url: r.link,
          description: r.description,
          published: r.pubDate,
          signals: { fundingUsd: parseFunding(r.title + " " + r.description) },
          tags: r.categories,
        })
      );
    }
  }
  return out;
}

// ---------- App Store — Apple's free official chart feed ----------
// An app is interesting when it is NEW to the top-100 chart, or was released recently.
export function pickChartApps(results, previousIds, now = Date.now()) {
  const prev = new Set(previousIds || []);
  return results
    .map((a, i) => ({ ...a, rank: i + 1 }))
    .filter((a) => {
      const isNewToChart = previousIds && previousIds.length && !prev.has(a.id);
      const isRecent = a.releaseDate && new Date(a.releaseDate).getTime() > now - 90 * 86400000;
      return isNewToChart || isRecent;
    })
    .map((a) =>
      item({
        source: "appstore",
        key: a.id,
        name: a.name,
        url: a.url,
        description: `iPhone app by ${a.artistName}. Category: ${(a.genres || []).map((g) => g.name).join(", ")}. Now #${a.rank} in US top free apps.`,
        published: now,
        signals: { chartRank: a.rank },
        tags: (a.genres || []).map((g) => g.name),
      })
    );
}

async function appstore(cfg) {
  const url = `https://rss.applemarketingtools.com/api/v2/${cfg.country || "us"}/apps/top-free/100/apps.json`;
  const results = (await fetchJson(url)).feed?.results || [];
  const prev = loadJson(CHART_FILE, { ids: [] });
  const picked = pickChartApps(results, prev.ids);
  saveJson(CHART_FILE, { date: new Date().toISOString(), ids: results.map((r) => r.id) });
  return picked;
}

// ---------- Product Hunt — free developer token (optional) ----------
async function producthunt(cfg, lookbackDays) {
  const token = process.env.PRODUCTHUNT_TOKEN;
  if (!token) return { skipped: "no PRODUCTHUNT_TOKEN secret" };
  const query = `query($after: DateTime) { posts(first: 50, order: VOTES, postedAfter: $after) { edges { node {
      id name tagline description votesCount commentsCount website url createdAt
      topics(first: 5) { edges { node { name } } } } } } }`;
  const json = await fetchJson("https://api.producthunt.com/v2/api/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query, variables: { after: new Date(daysAgo(lookbackDays)).toISOString() } }),
  });
  if (json.errors) throw new Error("Product Hunt: " + JSON.stringify(json.errors).slice(0, 200));
  return json.data.posts.edges
    .map((e) => e.node)
    .filter((p) => p.votesCount >= (cfg.minVotes ?? 50))
    .map((p) =>
      item({
        source: "producthunt",
        key: p.id,
        name: p.name,
        url: p.url,
        description: `${p.tagline}. ${p.description || ""}`,
        published: p.createdAt,
        signals: { votes: p.votesCount, comments: p.commentsCount },
        tags: p.topics.edges.map((t) => t.node.name),
      })
    );
}

// ---------- Reddit — public JSON (best effort; Reddit sometimes blocks cloud servers) ----------
async function reddit(cfg) {
  const out = [];
  for (const sub of cfg.subreddits || []) {
    const json = await fetchJson(`https://www.reddit.com/r/${sub}/top.json?t=week&limit=40`, {}, 1);
    for (const { data: p } of json.data?.children || []) {
      if (p.score < (cfg.minScore ?? 20) || p.stickied) continue;
      out.push(
        item({
          source: "reddit",
          kind: "pain_point",
          key: p.id,
          name: p.title,
          url: "https://www.reddit.com" + p.permalink,
          description: `${p.title}. ${(p.selftext || "").slice(0, 1200)}`,
          published: p.created_utc * 1000,
          signals: { points: p.score, comments: p.num_comments },
          tags: [`r/${sub}`],
        })
      );
    }
  }
  return out;
}

export const COLLECTORS = { hackernews, ycombinator, techcrunch, appstore, producthunt, reddit };

// Runs every enabled collector. One broken source never stops the others.
export async function collectAll(settings) {
  const results = {};
  const items = [];
  for (const [name, fn] of Object.entries(COLLECTORS)) {
    const cfg = settings.sources?.[name] || {};
    if (cfg.enabled === false) continue;
    try {
      const got = await fn(cfg, settings.lookbackDays || 7);
      if (got && got.skipped) {
        results[name] = { ok: true, skipped: got.skipped, count: 0 };
      } else {
        items.push(...got);
        results[name] = { ok: true, count: got.length };
      }
    } catch (e) {
      results[name] = { ok: false, error: String(e.message || e).slice(0, 300) };
    }
  }
  return { items, results };
}
