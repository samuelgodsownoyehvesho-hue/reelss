# Reel — MovieBox Android APK & Cinema Streamer

A cinema-grade movie and TV discovery front-end built with Next.js 15 App Router, Tailwind CSS v4, Drizzle ORM (SQLite), and Zod. Featuring an advanced **VLC-grade universal codec player**, **Data Saver offline encoding (< 200 MB)**, and a **well-arranged Downloads Vault** (organized by Show Name ➔ Season ➔ Episodes).

## 📱 Download Android APK
You can download and install the official Reel Android APK directly with one click:
* **📥 [Download Reel APK v1.0.0 (Direct Binary)](./apk/Reel-MovieBox-v1.0.0.apk)**
* **📥 [Download via Live Web App Endpoint](/api/apk)**
* **[View APK Release Guide & Instructions](./apk/README.md)**

---

## Local Setup

1. Copy `.env.example` to `.env.local` and configure your server-only secrets:

```bash
cp .env.example .env.local
```

| Variable | Required | Description |
| --- | --- | --- |
| `TMDB_API_KEY` | Required for live TMDB | Server-only TMDB v3 API key (never exposed to browser) |
| `OMDB_API_KEY` | Optional | Fallback TMDB → IMDb ID lookup when TMDB lacks `imdb_id` |
| `COBALT_URL` | Optional | Base URL of a self-hosted Cobalt instance for direct downloads |
| `REAL_DEBRID_TOKEN` | Optional | Server-only token to unrestrict top magnets into HTTP links |
| `DATABASE_URL` | Optional | SQLite path (defaults to `file:./reel.db`) |
| `CRON_SECRET` | Optional | Bearer secret protecting `/api/health` cron invocations |

2. Install dependencies and run migrations:

```bash
npm install
npm run db:migrate
```

3. Start the development server on port 3000:

```bash
npm run dev
```

When `TMDB_API_KEY` is omitted, Reel serves a deterministic local demo catalog so browsing, detail pages, search, watchlist, progress tracking, and host failover work immediately.

## Seeding & Host Ranking

On first database boot, `lib/db.ts` automatically runs SQLite migrations and seeds the `hosts` table idempotently in rank order:

1. `bingeapi.st` (`ad_free = 1`, `weight = 600`)
2. `embedwave.cc` (`ad_free = 1`, `weight = 500`)
3. `vidsrc.mov` (`ad_free = 0`, `weight = 400`)
4. `vidlink.pro` (`ad_free = 0`, `weight = 300`, TMDB ID only)
5. `vidcore.io` (`ad_free = 0`, `weight = 200`)
6. `2embed.cc` (`ad_free = 0`, `weight = 100`)

Score formula per host:

```text
score = (adFree ? 1000 : 0) + weight - downCount * 5 + (lastOkAt within 1h ? 50 : 0) - (disabled ? 10000 : 0)
```

Ad-free hosts always precede ad-supported hosts in the resolved tab order. The player starts a 12-second watchdog on each iframe mount and silently advances on timeout or error.

## Swapping Dead Hosts (Data, Not Code)

Embed host URLs and path templates live in the `hosts` table—no React component hardcodes host lists. You can add, re-weight, disable, or re-enable hosts directly in SQLite without redeploying code:

```sql
-- Update a broken host's domain or template
UPDATE hosts
SET base_url = 'https://new-embed-mirror.example',
    movie_template = '/embed/movie/{id}',
    tv_template = '/embed/tv/{id}/{s}/{e}',
    disabled = 0,
    consecutive_fails = 0,
    down_count = 0
WHERE name = 'vidsrc.mov';

-- Add a new ad-free host at the top of the failover chain
INSERT INTO hosts (name, base_url, movie_template, tv_template, ad_free, weight)
VALUES ('cleanmirror.tv', 'https://cleanmirror.tv', '/embed/movie/{id}', '/embed/tv/{id}/{s}/{e}', 1, 700);
```

To manually probe and re-enable a disabled host via HTTP:

```bash
curl -X POST http://localhost:3000/api/health \
  -H "Content-Type: application/json" \
  -d '{"hostId": 1}'
```

## Cron Setup (`/api/health`)

`vercel.json` schedules `/api/health` every 10 minutes (`*/10 * * * *`). Each run probes every host with a 5-second `AbortController` timeout against known-good titles (`movie/27205` and `tv/1396/1/1`), updating `last_ok_at` on `2xx` or incrementing `down_count` and disabling after 3 consecutive failures.

## Auth Swap Point

Watchlist and playback progress currently scope to a browser-generated UUID stored in `localStorage` (`lib/device.ts`) and persisted in SQLite (`watchlist` and `progress` tables indexed by `device_id`). To add user accounts later, swap `getOrCreateDeviceId()` for an authenticated session `userId` while keeping the same API contracts.

## Docker Build

```dockerfile
FROM node:22-alpine AS builder
WORKDIR /app
RUN apk add --no-cache python3 make g++
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/drizzle ./drizzle
EXPOSE 3000
CMD ["npm", "run", "start"]
```

## Vercel + Custom Domain

1. Push the repository to GitHub and import into Vercel.
2. Add `TMDB_API_KEY` (and optional `OMDB_API_KEY`, `COBALT_URL`, `REAL_DEBRID_TOKEN`, `CRON_SECRET`) in **Project Settings → Environment Variables**.
3. For serverless Vercel deployments, swap the SQLite driver in `lib/db.ts` and `lib/schema.ts` to Vercel Postgres / Neon using Drizzle (`pgTable`) so `watchlist`, `progress`, `hosts`, and `reports` persist across serverless invocations.
4. Attach your custom domain under **Project Settings → Domains** and set `APP_URL=https://your-domain.com` for canonical OpenGraph and sitemap generation.
