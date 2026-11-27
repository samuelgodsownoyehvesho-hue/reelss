import { getBaseUrl, streamSitemapUrlsetChunk } from "@/lib/sitemap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ chunk: string }> }
) {
  const { chunk } = await context.params;
  const cleaned = chunk.endsWith(".xml") ? chunk.slice(0, -4) : chunk;
  if (!/^\d+$/.test(cleaned)) {
    return new Response("Invalid sitemap chunk", { status: 400 });
  }
  const chunkIndex = Number.parseInt(cleaned, 10);
  const baseUrl = getBaseUrl();

  return new Response(streamSitemapUrlsetChunk(baseUrl, chunkIndex), {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
