// AI layer: reads each raw item and writes a summary + scores.
// Uses Google Gemini (free tier). If GROQ_API_KEY is set, Groq (also free) is the backup.
import { fetchJson, sleep, log } from "./lib.js";

const CRITERIA = ["market", "competition", "buildability", "local", "monetization"];

export function buildPrompt(items, language) {
  const lang = language === "uz" ? "Uzbek (Latin script)" : "English";
  const list = items.map((it, i) => ({
    i,
    kind: it.kind,
    source: it.source,
    title: it.name,
    text: it.description.slice(0, 900),
    tags: it.tags.slice(0, 6),
  }));
  return `You are a startup analyst helping a founder in Uzbekistan find business ideas to launch or copy for Uzbekistan and Central Asia.

For EACH item below, return one result. Items of kind "pain_point" are people describing a problem: judge the business idea that would solve it.
News articles that are not about one specific startup or product (opinion, layoffs, big-company news) -> "is_opportunity": false.

Scores are whole numbers 0-10, where HIGHER IS ALWAYS BETTER for the founder:
- market: how big the customer market is (10 = huge)
- competition: 10 = few competitors, 0 = very crowded
- buildability: 10 = a small team can build an MVP in weeks, 0 = needs years / hardware / licenses
- local: fit for Uzbekistan / Central Asia (local payments like Click/Payme, Uzbek/Russian language, regulation, income levels). 10 = great fit
- monetization: 10 = clear way to make money

Write all text fields in ${lang}. Keep each text field under 25 words. Use simple words.

Return ONLY JSON in this exact shape:
{"results":[{"i":0,"is_opportunity":true,"name":"startup or idea name","summary":"one line: what it does","customer":"who pays","business_model":"how it makes money","category":"one short category","geography":"where it operates","scores":{"market":0,"competition":0,"buildability":0,"local":0,"monetization":0},"reasons":{"market":"","competition":"","buildability":"","local":"","monetization":""},"local_idea":"how to adapt it for Uzbekistan, 1-2 sentences"}]}

Items:
${JSON.stringify(list)}`;
}

const clamp = (n) => Math.max(0, Math.min(10, Math.round(Number(n) || 0)));

// Turns the model's answer into clean data. Bad or missing entries are dropped (they retry next run).
export function parseAiResults(text, count) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return [];
    json = JSON.parse(m[0]);
  }
  const arr = Array.isArray(json) ? json : json.results || [];
  const out = new Array(count).fill(null);
  for (const r of arr) {
    const i = Number(r.i);
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    const scores = {};
    for (const c of CRITERIA) scores[c] = clamp(r.scores?.[c]);
    out[i] = {
      isOpportunity: r.is_opportunity !== false,
      name: String(r.name || "").slice(0, 100),
      summary: String(r.summary || "").slice(0, 300),
      customer: String(r.customer || "").slice(0, 200),
      businessModel: String(r.business_model || "").slice(0, 200),
      category: String(r.category || "Other").slice(0, 40),
      geography: String(r.geography || "").slice(0, 80),
      scores,
      reasons: Object.fromEntries(CRITERIA.map((c) => [c, String(r.reasons?.[c] || "").slice(0, 200)])),
      localIdea: String(r.local_idea || "").slice(0, 400),
    };
  }
  return out;
}

// ---------- Gemini ----------
let chosenGeminiModel = null;

async function pickGeminiModel(key, preferred) {
  if (chosenGeminiModel) return chosenGeminiModel;
  // Model names change often. Ask Google which models this key can use, and pick a Flash one.
  try {
    const json = await fetchJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
      headers: { "x-goog-api-key": key },
    });
    const names = (json.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => m.name.replace(/^models\//, ""));
    if (names.includes(preferred)) return (chosenGeminiModel = preferred);
    const flash = names
      .filter((n) => /flash/.test(n) && !/preview|exp|image|tts|live|audio|thinking|embedding/.test(n))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    chosenGeminiModel = flash.find((n) => /lite/.test(n)) || flash[0] || preferred;
    log(`Gemini model "${preferred}" not found, using "${chosenGeminiModel}"`);
  } catch (e) {
    chosenGeminiModel = preferred;
  }
  return chosenGeminiModel;
}

async function callGemini(prompt, settings) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is missing");
  const model = await pickGeminiModel(key, process.env.GEMINI_MODEL || settings.ai.geminiModel);
  const json = await fetchJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      timeoutMs: 120000,
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.3 },
      }),
    },
    2
  );
  return (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
}

// ---------- Groq (backup) ----------
async function callGroq(prompt, settings) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("no backup AI (GROQ_API_KEY not set)");
  const json = await fetchJson(
    "https://api.groq.com/openai/v1/chat/completions",
    {
      method: "POST",
      timeoutMs: 120000,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || settings.ai.groqModel,
        temperature: 0.3,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: prompt }],
      }),
    },
    2
  );
  return json.choices?.[0]?.message?.content || "";
}

export async function askAi(prompt, settings) {
  if (process.env.MOCK_AI) return mockAi(prompt);
  try {
    return await callGemini(prompt, settings);
  } catch (e) {
    log("Gemini failed:", e.message.slice(0, 160));
    if (!process.env.GROQ_API_KEY) throw e;
    log("Trying backup AI (Groq)...");
    return await callGroq(prompt, settings);
  }
}

// Enrich items that have no AI data yet, in small batches, slowly, to stay inside free limits.
export async function enrichPending(db, settings) {
  const pending = Object.values(db.items)
    .filter((it) => !it.ai && (it.aiFails || 0) < 3)
    .sort((a, b) => b.published.localeCompare(a.published))
    .slice(0, settings.ai.maxItemsPerRun);
  const size = settings.ai.batchSize;
  let done = 0;
  for (let i = 0; i < pending.length; i += size) {
    const batch = pending.slice(i, i + size);
    try {
      const results = parseAiResults(await askAi(buildPrompt(batch, settings.language), settings), batch.length);
      batch.forEach((it, j) => {
        if (results[j]) {
          it.ai = results[j];
          it.description = it.description.slice(0, 300); // keep the data file small
          done++;
        } else it.aiFails = (it.aiFails || 0) + 1;
      });
    } catch (e) {
      log("AI batch failed, will retry next run:", e.message.slice(0, 200));
      if (/429|quota|RESOURCE_EXHAUSTED/i.test(e.message)) {
        log("Free AI limit reached for today. Stopping AI work; the rest waits for tomorrow.");
        break;
      }
    }
    if (!process.env.MOCK_AI) await sleep(settings.ai.delayMs);
  }
  return { enriched: done, waiting: Object.values(db.items).filter((it) => !it.ai).length };
}

// Fake AI used only in tests (MOCK_AI=1), so the whole pipeline can run without a key.
function mockAi(prompt) {
  const items = JSON.parse(prompt.slice(prompt.lastIndexOf("Items:\n") + 7));
  return JSON.stringify({
    results: items.map((x) => ({
      i: x.i,
      is_opportunity: !/layoff/i.test(x.title),
      name: x.title.split(/[:,.]/)[0].slice(0, 40),
      summary: `Test summary for ${x.title.slice(0, 40)}`,
      customer: "Small businesses",
      business_model: "Monthly subscription",
      category: x.tags[0] || "Software",
      geography: "US",
      scores: { market: (x.i * 3) % 11, competition: 5, buildability: 7, local: (x.i * 7) % 11, monetization: 6 },
      reasons: { market: "test", competition: "test", buildability: "test", local: "test", monetization: "test" },
      local_idea: "Launch in Tashkent with Click and Payme payments.",
    })),
  });
}
