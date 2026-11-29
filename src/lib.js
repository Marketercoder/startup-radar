// Small helpers shared by every part of the tool. No outside packages needed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_FILE = path.join(ROOT, "data", "ideas.json");
export const HEALTH_FILE = path.join(ROOT, "data", "health.json");
export const PUBLIC_FILE = path.join(ROOT, "docs", "data.json");

export function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function saveJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 1) + "\n");
}

export function loadSettings() {
  return loadJson(path.join(ROOT, "config", "settings.json"), {});
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const UA = "startup-radar/1.0 (personal research tool)";

// fetch with a timeout and a couple of retries for flaky networks.
export async function fetchText(url, options = {}, tries = 3) {
  let lastError;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        ...options,
        headers: { "user-agent": UA, ...(options.headers || {}) },
        signal: AbortSignal.timeout(options.timeoutMs || 30000),
      });
      const body = await res.text();
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} from ${new URL(url).host}: ${body.slice(0, 200)}`);
        err.status = res.status;
        // 4xx (except 429) will not fix itself — stop retrying.
        if (res.status < 500 && res.status !== 429) throw err;
        lastError = err;
      } else {
        return body;
      }
    } catch (e) {
      if (e.status && e.status < 500 && e.status !== 429) throw e;
      lastError = e;
    }
    await sleep(2000 * (i + 1));
  }
  throw lastError;
}

export async function fetchJson(url, options = {}, tries = 3) {
  return JSON.parse(await fetchText(url, options, tries));
}

// "Acme, Inc." and "acme inc" end up as the same key, used to find duplicates.
export function normName(s = "") {
  return s
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|corp|co|ai|app|hq|the)\b/g, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

export function decodeEntities(s = "") {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

export function stripHtml(s = "") {
  return decodeEntities(decodeEntities(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export function daysAgo(n) {
  return Date.now() - n * 86400000;
}

export function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}
