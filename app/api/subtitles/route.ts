import { NextRequest, NextResponse } from "next/server";
import {
  convertSrtToVtt,
  fetchOpenSubtitlesTracks,
  isAllowedSubtitleUrl,
  sortAndDedupeSubtitles,
} from "@/lib/subtitles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const rawUrl = sp.get("u")?.trim();

  // Mode 1: Proxy and optionally transcode SRT -> WebVTT for an allowlisted subtitle URL
  if (rawUrl) {
    if (!isAllowedSubtitleUrl(rawUrl)) {
      return NextResponse.json(
        { error: "Unsupported subtitle host" },
        { status: 403, headers: CORS_HEADERS }
      );
    }

    const wantVtt = sp.get("format")?.toLowerCase() === "vtt" || rawUrl.toLowerCase().includes(".vtt");

    try {
      const upstream = await fetch(rawUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
          Accept: "text/vtt, application/x-subrip, text/plain, */*",
        },
        signal: AbortSignal.timeout(7000),
      });

      if (!upstream.ok) {
        return NextResponse.json(
          { error: `Upstream subtitle returned ${upstream.status}` },
          { status: 502, headers: CORS_HEADERS }
        );
      }

      const rawText = await upstream.text();
      if (!rawText.trim() || /^\s*<!doctype|^\s*<html/i.test(rawText)) {
        return NextResponse.json(
          { error: "Upstream returned non-subtitle content" },
          { status: 502, headers: CORS_HEADERS }
        );
      }

      const bodyText = wantVtt ? convertSrtToVtt(rawText) : rawText.replace(/^\uFEFF/, "");
      const contentType = wantVtt
        ? "text/vtt; charset=utf-8"
        : "application/x-subrip; charset=utf-8";

      return new NextResponse(bodyText, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": contentType,
          "Cache-Control": "public, max-age=86400",
        },
      });
    } catch {
      return NextResponse.json(
        { error: "Failed to fetch subtitle track" },
        { status: 502, headers: CORS_HEADERS }
      );
    }
  }

  // Mode 2: Query available subtitles for a title/episode
  const type = sp.get("type") === "tv" ? "tv" : "movie";
  const id = sp.get("id")?.trim() || undefined;
  const imdbId = sp.get("imdbId")?.trim() || undefined;
  const title = sp.get("title")?.trim() || undefined;
  const year = sp.get("year")?.trim() || undefined;
  const se = Number.parseInt(sp.get("se") || "1", 10);
  const ep = Number.parseInt(sp.get("ep") || "1", 10);

  const tracks = await fetchOpenSubtitlesTracks({
    imdbId,
    type,
    id,
    title,
    year,
    se: Number.isFinite(se) && se > 0 ? se : 1,
    ep: Number.isFinite(ep) && ep > 0 ? ep : 1,
  });

  return NextResponse.json(
    { code: 0, subtitles: sortAndDedupeSubtitles(tracks) },
    {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "Cache-Control": "public, max-age=3600",
      },
    }
  );
}
