// Helper: finds your Telegram chat ID. First send any message to your bot, then run this.
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.log("Set TELEGRAM_BOT_TOKEN first.");
  process.exit(1);
}
const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
const json = await res.json();
const chats = new Map();
for (const u of json.result || []) {
  const c = (u.message || u.channel_post || u.my_chat_member || {}).chat;
  if (c) chats.set(c.id, c.title || [c.first_name, c.last_name].filter(Boolean).join(" ") || c.username);
}
if (!chats.size) console.log("No messages found. Send any message to your bot in Telegram, then run this again.");
for (const [id, name] of chats) console.log(`TELEGRAM_CHAT_ID = ${id}   (${name})`);
