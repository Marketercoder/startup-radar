# Startup Radar

Every day it collects new startups and ideas from free sources. AI writes a short summary and gives each one a score from 0 to 10. Every Monday morning, your Telegram bot sends you the Top 10. A web page lets you look through all the ideas.

**Dashboard:** https://marketercoder.github.io/startup-radar/

**Cost: $0.** Everything runs on GitHub for free. You don't need a server.

| Part | What it uses | Price |
|---|---|---|
| Daily job | GitHub Actions | Free (public repo) |
| AI | Google Gemini API, free tier | Free (has a daily limit) |
| Data | JSON files saved in the repo | Free |
| Dashboard | GitHub Pages | Free |
| Messages | Telegram bot | Free |

**Sources:** Hacker News (Show HN), Y Combinator new companies, TechCrunch startup and funding news, apps new to the App Store top chart, and Reddit (r/startups, r/SaaS, r/Entrepreneur). Product Hunt also works if you add a free token (see "Extras").

## When it runs
- **Every day at 07:17 Tashkent time:** collects new ideas and scores them.
- **Every Monday at 08:51 Tashkent time:** sends the weekly Top 10.
- To run it now: **Actions** tab → pick the workflow → **Run workflow**.

## Secret keys
**Settings → Secrets and variables → Actions:**

| Name | Value |
|---|---|
| `GEMINI_API_KEY` | your Gemini key |
| `TELEGRAM_BOT_TOKEN` | your bot token |
| `TELEGRAM_CHAT_ID` | your chat ID (send your bot a message, then open `https://api.telegram.org/botYOUR_TOKEN/getUpdates` and copy the number after `"chat":{"id":`) |

## Changing things (all in `config/settings.json`)

- **Digest in Uzbek:** change `"language": "en"` to `"language": "uz"`.
- **Scoring weights:** change the numbers under `"weights"`. You can also drag the sliders on the dashboard. The sliders only change what you see in your browser.
- **Turn off a source:** set `"enabled": false` for it.
- **Bigger or smaller Top list:** change `"digestSize"`.

## Extras (optional, also free)

- **Backup AI:** make a free key at console.groq.com and add it as a secret named `GROQ_API_KEY`. If Gemini hits its daily limit, the tool uses Groq instead.
- **Product Hunt:** make a free developer token at producthunt.com/v2/oauth/applications and add it as a secret named `PRODUCTHUNT_TOKEN`.

## If something goes wrong

- **A red X in Actions:** click it to read the error. If a source like Reddit fails, the other sources still work. If one source fails 3 days in a row, your bot tells you.
- **"Permission denied" when saving data:** go to Settings → Actions → General → Workflow permissions → choose **Read and write** → Save.
- **The AI limit runs out:** items that didn't get scored wait for the next day's run. Nothing is lost.
- **Gemini model not found:** the tool automatically picks another free Flash model.

## When you start earning
The code is ready for paid upgrades: a stronger AI model (change `geminiModel`), paid data sources, or a private repo.
