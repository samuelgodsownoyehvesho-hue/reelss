import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { hosts, type HostRow } from "@/lib/schema";
import { buildEmbedUrl } from "@/lib/hosts";
import { verifyFfmpegStartup } from "@/lib/ffmpeg";
import { getRemuxServerOrigin } from "@/lib/remux-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const manualProbeSchema = z.object({
  hostId: z.coerce.number().int().positive().optional(),
});

async function probeHost(
  host: HostRow,
  isManualProbe: boolean
): Promise<{
  hostId: number;
  name: string;
  ok: boolean;
  disabled: boolean;
}> {
  const movieUrl = buildEmbedUrl(host, {
    type: "movie",
    tmdbId: 27205,
    imdbId: "tt1375666",
  });
  const tvUrl = buildEmbedUrl(host, {
    type: "tv",
    tmdbId: 1396,
    imdbId: "tt0903747",
    season: 1,
    episode: 1,
  });

  const probeTarget = async (url: string): Promise<boolean> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "User-Agent": "ReelHealthProbe/1.0",
        },
      });
      const ok = res.status >= 200 && res.status < 300;
      void res.body?.cancel().catch(() => {});
      return ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };

  const [movieOk, tvOk] = await Promise.all([
    probeTarget(movieUrl),
    probeTarget(tvUrl),
  ]);
  const ok = movieOk || tvOk;
  const now = Date.now();
  const db = await getDb();

  if (ok) {
    await db
      .update(hosts)
      .set({
        lastCheckedAt: now,
        lastOkAt: now,
        upCount: host.upCount + 1,
        consecutiveFails: 0,
        disabled: isManualProbe ? false : host.disabled,
      })
      .where(eq(hosts.id, host.id))
      .run();

    return {
      hostId: host.id,
      name: host.name,
      ok: true,
      disabled: isManualProbe ? false : host.disabled,
    };
  }

  const nextFails = host.consecutiveFails + 1;
  const shouldDisable = host.disabled || nextFails >= 3;

  await db
    .update(hosts)
    .set({
      lastCheckedAt: now,
      downCount: host.downCount + 1,
      consecutiveFails: nextFails,
      disabled: shouldDisable,
    })
    .where(eq(hosts.id, host.id))
    .run();

  return {
    hostId: host.id,
    name: host.name,
    ok: false,
    disabled: shouldDisable,
  };
}

export async function GET(req: NextRequest) {
  const ffmpegStatus = verifyFfmpegStartup();
  const sp = req.nextUrl.searchParams;
  const wantsProbe =
    sp.get("probe") === "1" || req.headers.get("x-vercel-cron") === "1";

  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get("authorization");
  const isAuthorizedCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

  if (wantsProbe && cronSecret && !isAuthorizedCron) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!wantsProbe && !isAuthorizedCron) {
    const remuxOrigin = getRemuxServerOrigin();
    return NextResponse.json({
      ok: true,
      ffmpeg: ffmpegStatus.available,
      ffmpegVersion: ffmpegStatus.version,
      remuxProxy: Boolean(remuxOrigin),
      error: ffmpegStatus.available || remuxOrigin ? null : ffmpegStatus.error,
      checkedAt: Date.now(),
    });
  }

  const db = await getDb();
  const allHosts = await db.select().from(hosts).all();
  const results = await Promise.all(
    allHosts.map((host) => probeHost(host, false))
  );

  return NextResponse.json({
    ok: true,
    ffmpeg: ffmpegStatus.available,
    ffmpegVersion: ffmpegStatus.version,
    remuxProxy: Boolean(getRemuxServerOrigin()),
    checkedAt: Date.now(),
    results,
  });
}

export async function POST(req: NextRequest) {
  const ffmpegStatus = verifyFfmpegStartup();
  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const parsed = manualProbeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid probe payload" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const targetHosts = parsed.data.hostId
    ? await db.select().from(hosts).where(eq(hosts.id, parsed.data.hostId)).all()
    : await db.select().from(hosts).all();

  const results = await Promise.all(
    targetHosts.map((host) => probeHost(host, true))
  );

  return NextResponse.json({
    ok: true,
    ffmpeg: ffmpegStatus.available,
    ffmpegVersion: ffmpegStatus.version,
    remuxProxy: Boolean(getRemuxServerOrigin()),
    checkedAt: Date.now(),
    results,
  });
}
