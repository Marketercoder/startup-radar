// Sends messages to your Telegram chat through your bot (Telegram Bot API is free).
import { fetchJson } from "./lib.js";

export const esc = (s = "") => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Telegram allows 4096 characters per message, so long text is split on blank lines.
export function splitMessage(text, limit = 3900) {
  const parts = [];
  let cur = "";
  for (const block of text.split("\n\n")) {
    if (cur && (cur + "\n\n" + block).length > limit) {
      parts.push(cur);
      cur = block;
    } else cur = cur ? cur + "\n\n" + block : block;
  }
  if (cur) parts.push(cur);
  return parts;
}

export async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) throw new Error("TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is missing");
  if (process.env.DRY_RUN) {
    console.log("----- TELEGRAM (dry run) -----\n" + text);
    return;
  }
  for (const part of splitMessage(text)) {
    await fetchJson(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: part, parse_mode: "HTML", disable_web_page_preview: true }),
    });
  }
}
