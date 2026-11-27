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

export function getActiveTitleCount(): number {
  const sqlite = getSqlite();
  const row = sqlite
    .prepare("SELECT COUNT(*) as c FROM titles WHERE status = 'active'")
    .get() as { c: number } | undefined;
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
  const sqlite = getSqlite();
  const nowIso = new Date().toISOString();
  const staticUrls = chunkIndex === 0 ? buildStaticUrls(baseUrl, nowIso) : [];
  const staticCount = 7 + HOME_GENRES.length;
  const firstChunkTitleCap = Math.max(1, SITEMAP_CHUNK_SIZE - staticCount);

  const limit = chunkIndex === 0 ? firstChunkTitleCap : SITEMAP_CHUNK_SIZE;
  const offset =
    chunkIndex === 0
      ? 0
      : firstChunkTitleCap + (chunkIndex - 1) * SITEMAP_CHUNK_SIZE;

  const stmt = sqlite.prepare(
    `SELECT tmdb_id as tmdbId, type, updated_at as updatedAt
     FROM titles
     WHERE status = 'active'
     ORDER BY popularity DESC, id ASC
     LIMIT ? OFFSET ?`
  );

  let iterator: IterableIterator<{
    tmdbId: number;
    type: string;
    updatedAt: number;
  }> | null = null;
  let wroteHeader = false;
  let finished = false;

  return new ReadableStream<Uint8Array>({
    start() {
      iterator = stmt.iterate(limit, offset) as IterableIterator<{
        tmdbId: number;
        type: string;
        updatedAt: number;
      }>;
    },
    pull(controller) {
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

      if (!iterator) {
        finished = true;
        controller.enqueue(encoder.encode("</urlset>\n"));
        controller.close();
        return;
      }

      // Emit in streaming batches of 500 XML entries per pull so memory stays tiny
      const lines: string[] = [];
      for (let i = 0; i < 500; i += 1) {
        const next = iterator.next();
        if (next.done) {
          if (lines.length > 0) {
            controller.enqueue(encoder.encode(lines.join("\n") + "\n"));
          }
          finished = true;
          controller.enqueue(encoder.encode("</urlset>\n"));
          controller.close();
          return;
        }
        const row = next.value;
        const lastMod =
          row.updatedAt > 0
            ? new Date(row.updatedAt).toISOString()
            : nowIso;
        const loc = escapeXml(`${baseUrl}/title/${row.type}/${row.tmdbId}`);
        lines.push(
          `<url><loc>${loc}</loc><lastmod>${lastMod}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`
        );
      }

      if (lines.length > 0) {
        controller.enqueue(encoder.encode(lines.join("\n") + "\n"));
      }
    },
    cancel() {
      finished = true;
    },
  });
}
