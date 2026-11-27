import { NextRequest, NextResponse } from "next/server";
import {
  acquireIpStreamSlot,
  assertSafeUpstreamUrl,
  formatContentDisposition,
  verifySignedDlParams,
} from "@/lib/dl-signing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function extractClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "127.0.0.1";
}

export async function GET(req: NextRequest) {
  const verified = verifySignedDlParams(req.nextUrl.searchParams);
  if (!verified.ok) {
    return NextResponse.json(
      { error: verified.reason },
      { status: verified.status }
    );
  }

  const { payload } = verified;
  const targetCheck = await assertSafeUpstreamUrl(payload.u);

  if (targetCheck.kind === "blocked") {
    return NextResponse.json({ error: targetCheck.reason }, { status: 400 });
  }

  if (targetCheck.kind === "magnet") {
    // If client explicitly requested raw protocol redirect (e.g. without download attribute)
    if (req.nextUrl.searchParams.get("raw") === "magnet") {
      return new NextResponse(null, {
        status: 302,
        headers: {
          Location: targetCheck.url,
          "Cache-Control": "no-store",
        },
      });
    }

    // Extract 40-char infoHash from magnet link
    const hashMatch = targetCheck.url.match(/xt=urn:btih:([a-fA-F0-9]{40})/i);
    const infoHash = hashMatch ? hashMatch[1].toUpperCase() : null;

    if (infoHash) {
      // Step 1: Try fetching the full indexed .torrent file from public cache with fast 2.5s timeout
      try {
        const itorrentsUrl = `https://itorrents.org/torrent/${infoHash}.torrent`;
        const itorrentsRes = await fetch(itorrentsUrl, {
          headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
          signal: AbortSignal.timeout(2500),
        });
        if (itorrentsRes.ok && itorrentsRes.body) {
          const ab = await itorrentsRes.arrayBuffer();
          if (ab.byteLength > 100) {
            const torrentFn = payload.fn.endsWith(".torrent")
              ? payload.fn
              : `${payload.fn.replace(/\.[a-z0-9]+$/i, "")}.torrent`;
            return new NextResponse(new Uint8Array(ab), {
              status: 200,
              headers: {
                "Content-Type": "application/x-bittorrent",
                "Content-Disposition": formatContentDisposition(torrentFn),
                "Content-Length": String(ab.byteLength),
                "Cache-Control": "public, max-age=86400",
                "X-Content-Type-Options": "nosniff",
              },
            });
          }
        }
      } catch {
        // Fall back to clean synthesized .torrent file
      }

      // Step 2: Fallback to fast generated valid BEncoded .torrent metainfo
      try {
        const { generateTorrentBuffer } = await import("@/lib/bencode-torrent");
        const dnMatch = targetCheck.url.match(/dn=([^&]+)/);
        const displayName = dnMatch
          ? decodeURIComponent(dnMatch[1].replace(/\+/g, "%20"))
          : payload.fn.replace(/\.[a-z0-9]+$/i, "");
        const torrentBuf = generateTorrentBuffer({
          title: displayName,
          infoHashHex: infoHash,
        });
        const torrentFn = payload.fn.endsWith(".torrent")
          ? payload.fn
          : `${payload.fn.replace(/\.[a-z0-9]+$/i, "")}.torrent`;
        return new NextResponse(new Uint8Array(torrentBuf), {
          status: 200,
          headers: {
            "Content-Type": "application/x-bittorrent",
            "Content-Disposition": formatContentDisposition(torrentFn),
            "Content-Length": String(torrentBuf.byteLength),
            "Cache-Control": "public, max-age=86400",
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch {
        // Fall through to 302
      }
    }

    return new NextResponse(null, {
      status: 302,
      headers: {
        Location: targetCheck.url,
        "Cache-Control": "no-store",
      },
    });
  }

  const clientIp = extractClientIp(req);
  const slot = acquireIpStreamSlot(clientIp, 3);
  if (!slot.acquired) {
    return NextResponse.json(
      { error: "Too many concurrent download streams for this IP" },
      { status: 429 }
    );
  }

  const upstreamAbort = new AbortController();
  const onClientAbort = () => upstreamAbort.abort();
  req.signal.addEventListener("abort", onClientAbort, { once: true });

  try {
    const upstreamHeaders = new Headers({
      "User-Agent": "ReelDownloadProxy/1.0",
    });
    const range = req.headers.get("range");
    if (range) {
      upstreamHeaders.set("Range", range);
    }

    const upstreamRes = await fetch(targetCheck.url.toString(), {
      method: "GET",
      headers: upstreamHeaders,
      redirect: "manual",
      signal: upstreamAbort.signal,
    });

    // Reject redirects to non-allowlisted or internal hosts
    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      const location = upstreamRes.headers.get("location");
      upstreamAbort.abort();
      if (!location) {
        slot.release();
        return NextResponse.json(
          { error: "Upstream redirect missing target" },
          { status: 502 }
        );
      }
      const nextUrl = new URL(location, targetCheck.url).toString();
      const redirectCheck = await assertSafeUpstreamUrl(nextUrl);
      if (redirectCheck.kind !== "http") {
        slot.release();
        return NextResponse.json(
          { error: "Upstream redirect blocked by security policy" },
          { status: 400 }
        );
      }
      const followedRes = await fetch(redirectCheck.url.toString(), {
        method: "GET",
        headers: upstreamHeaders,
        redirect: "manual",
        signal: upstreamAbort.signal,
      });
      return forwardUpstreamStream(followedRes, payload.fn, upstreamAbort, slot.release, req);
    }

    return forwardUpstreamStream(upstreamRes, payload.fn, upstreamAbort, slot.release, req);
  } catch {
    slot.release();
    req.signal.removeEventListener("abort", onClientAbort);
    return NextResponse.json(
      { error: "Upstream download stream failed" },
      { status: 502 }
    );
  }
}

function forwardUpstreamStream(
  upstreamRes: Response,
  filename: string,
  upstreamAbort: AbortController,
  releaseSlot: () => void,
  req: NextRequest
): NextResponse {
  const contentType = (
    upstreamRes.headers.get("content-type") || "application/octet-stream"
  ).toLowerCase();

  if (
    contentType.includes("text/html") ||
    contentType.includes("application/xhtml+xml")
  ) {
    upstreamAbort.abort();
    releaseSlot();
    return NextResponse.json(
      { error: "Upstream returned HTML instead of a media stream" },
      { status: 422 }
    );
  }

  if (!upstreamRes.ok || !upstreamRes.body) {
    upstreamAbort.abort();
    releaseSlot();
    return NextResponse.json(
      { error: `Upstream returned status ${upstreamRes.status}` },
      { status: 502 }
    );
  }

  const outHeaders = new Headers();
  outHeaders.set("Content-Type", contentType);
  outHeaders.set("Content-Disposition", formatContentDisposition(filename));
  outHeaders.set("Cache-Control", "no-store");
  outHeaders.set("X-Content-Type-Options", "nosniff");

  const passthroughHeaders = [
    "content-length",
    "content-range",
    "accept-ranges",
  ];
  for (const h of passthroughHeaders) {
    const val = upstreamRes.headers.get(h);
    if (val) outHeaders.set(h, val);
  }

  const reader = upstreamRes.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          releaseSlot();
          controller.close();
          return;
        }
        if (value) {
          controller.enqueue(value);
        }
      } catch (err) {
        releaseSlot();
        controller.error(err);
      }
    },
    cancel() {
      upstreamAbort.abort();
      void reader.cancel().catch(() => {});
      releaseSlot();
    },
  });

  req.signal.addEventListener(
    "abort",
    () => {
      upstreamAbort.abort();
      releaseSlot();
    },
    { once: true }
  );

  return new NextResponse(stream, {
    status: upstreamRes.status === 206 ? 206 : 200,
    headers: outHeaders,
  });
}
