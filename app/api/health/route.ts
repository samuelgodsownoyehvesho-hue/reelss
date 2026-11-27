import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { hosts, type HostRow } from "@/lib/schema";
import { buildEmbedUrl } from "@/lib/hosts";

export const runtime = "nodejs";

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
      return res.status >= 200 && res.status < 300;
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
  const db = getDb();

  if (ok) {
    db.update(hosts)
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

  db.update(hosts)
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
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret) {
    const auth = req.headers.get("authorization");
    if (auth !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const db = getDb();
  const allHosts = db.select().from(hosts).all();
  const results = await Promise.all(
    allHosts.map((host) => probeHost(host, false))
  );

  return NextResponse.json({
    checkedAt: Date.now(),
    results,
  });
}

export async function POST(req: NextRequest) {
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

  const db = getDb();
  const targetHosts = parsed.data.hostId
    ? db.select().from(hosts).where(eq(hosts.id, parsed.data.hostId)).all()
    : db.select().from(hosts).all();

  const results = await Promise.all(
    targetHosts.map((host) => probeHost(host, true))
  );

  return NextResponse.json({
    checkedAt: Date.now(),
    results,
  });
}
