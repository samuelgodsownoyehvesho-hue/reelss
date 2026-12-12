import { getSqlite } from "./db";
import { HOME_GENRES } from "./format";

export const SITEMAP_CHUNK_SIZE = 50_000;

export function getBaseUrl(): string {
  return (process.env.APP_URL?.trim() || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildStaticUrls(baseUrl: string, nowIso: string): string[] {
  const staticPaths = [
    { path: "/", changefreq: "hourly", priority: "1.0" },
    { path: "/search", changefreq: "daily", priority: "0.7" },
    { path: "/my-list", changefreq: "daily", priority: "0.6" },
    { path: "/genre/tv", changefreq: "daily", priority: "0.7" },
    { path: "/legal/dmca", changefreq: "monthly", priority: "0.3" },
    { path: "/legal/privacy", changefreq: "monthly", priority: "0.3" },
    { path: "/legal/about", changefreq: "monthly", priority: "0.3" },
    ...HOME_GENRES.map((g) => ({
      path: `/genre/${g.slug}`,
      changefreq: "daily",
      priority: "0.7",
    })),
  ];

  return staticPaths.map(
    (entry) =>
      `<url><loc>${escapeXml(`${baseUrl}${entry.path}`)}</loc><lastmod>${nowIso}</lastmod><changefreq>${entry.changefreq}</changefreq><priority>${entry.priority}</priority></url>`
  );
}

export async function getActiveTitleCount(): Promise<number> {
  const sqlite = await getSqlite();
  const row = await sqlite.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM titles WHERE status = 'active'"
  );
  return row?.c ?? 0;
}

export function streamSitemapIndex(
  baseUrl: string,
  totalTitles: number
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const staticCount = 7 + HOME_GENRES.length;
  const firstChunkTitleCap = Math.max(1, SITEMAP_CHUNK_SIZE - staticCount);
  const remaining = Math.max(0, totalTitles - firstChunkTitleCap);
  const totalChunks = 1 + Math.ceil(remaining / SITEMAP_CHUNK_SIZE);
  const nowIso = new Date().toISOString();

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        )
      );
      for (let idx = 0; idx < totalChunks; idx += 1) {
        const loc = escapeXml(`${baseUrl}/sitemap/${idx}.xml`);
        controller.enqueue(
          encoder.encode(
            `<sitemap><loc>${loc}</loc><lastmod>${nowIso}</lastmod></sitemap>\n`
          )
        );
      }
      controller.enqueue(encoder.encode("</sitemapindex>\n"));
      controller.close();
    },
  });
}

export function streamSitemapUrlsetChunk(
  baseUrl: string,
  chunkIndex: number
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const nowIso = new Date().toISOString();
  const staticUrls = chunkIndex === 0 ? buildStaticUrls(baseUrl, nowIso) : [];
  const staticCount = 7 + HOME_GENRES.length;
  const firstChunkTitleCap = Math.max(1, SITEMAP_CHUNK_SIZE - staticCount);

  const chunkLimit = chunkIndex === 0 ? firstChunkTitleCap : SITEMAP_CHUNK_SIZE;
  const baseOffset =
    chunkIndex === 0
      ? 0
      : firstChunkTitleCap + (chunkIndex - 1) * SITEMAP_CHUNK_SIZE;

  let currentOffset = baseOffset;
  let emittedCount = 0;
  let wroteHeader = false;
  let finished = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (finished) return;

      if (!wroteHeader) {
        wroteHeader = true;
        let head =
          '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
        if (staticUrls.length > 0) {
          head += staticUrls.join("\n") + "\n";
        }
        controller.enqueue(encoder.encode(head));
      }

      const remaining = chunkLimit - emittedCount;
      if (remaining <= 0) {
        finished = true;
        controller.enqueue(encoder.encode("</urlset>\n"));
        controller.close();
        return;
      }

      const pageSize = Math.min(500, remaining);
      const sqlite = await getSqlite();
      const rows = await sqlite.all<{
        tmdbId: number;
        type: string;
        updatedAt: number;
      }>(
        `SELECT tmdb_id as tmdbId, type, updated_at as updatedAt
         FROM titles
         WHERE status = 'active'
         ORDER BY popularity DESC, id ASC
         LIMIT ? OFFSET ?`,
        pageSize,
        currentOffset
      );

      if (rows.length > 0) {
        const lines = rows.map((row) => {
          const lastMod =
            row.updatedAt > 0
              ? new Date(row.updatedAt).toISOString()
              : nowIso;
          const loc = escapeXml(`${baseUrl}/title/${row.type}/${row.tmdbId}`);
          return `<url><loc>${loc}</loc><lastmod>${lastMod}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`;
        });
        controller.enqueue(encoder.encode(lines.join("\n") + "\n"));
        emittedCount += rows.length;
        currentOffset += rows.length;
      }

      if (rows.length < pageSize || emittedCount >= chunkLimit) {
        finished = true;
        controller.enqueue(encoder.encode("</urlset>\n"));
        controller.close();
      }
    },
    cancel() {
      finished = true;
    },
  });
}
