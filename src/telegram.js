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

// button = { text, url }: an "Open dashboard" button under the last message.
// It opens inside Telegram as a Mini App. Groups don't allow that, so it falls back to a normal link button.
export async function sendTelegram(text, button) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) throw new Error("TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is missing");
  if (process.env.DRY_RUN) {
    console.log("----- TELEGRAM (dry run) -----\n" + text + (button ? `\n[button: ${button.text} -> ${button.url}]` : ""));
    return;
  }
  const parts = splitMessage(text);
  for (let i = 0; i < parts.length; i++) {
    const body = { chat_id: chat, text: parts[i], parse_mode: "HTML", disable_web_page_preview: true };
    const send = (b) =>
      fetchJson(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(b),
      });
    if (button && i === parts.length - 1) {
      try {
        await send({ ...body, reply_markup: { inline_keyboard: [[{ text: button.text, web_app: { url: button.url } }]] } });
      } catch {
        await send({ ...body, reply_markup: { inline_keyboard: [[{ text: button.text, url: button.url }]] } });
      }
    } else {
      await send(body);
    }
  }
}
