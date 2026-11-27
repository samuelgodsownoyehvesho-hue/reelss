import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runDailyIngest } from "@/lib/ingest";

export const runtime = "nodejs";

const ingestBodySchema = z.object({
  kinds: z.array(z.enum(["movie", "tv"])).min(1).max(2).optional(),
  reconcile: z.boolean().optional(),
  maxFallbackDays: z.coerce.number().int().min(0).max(7).optional(),
});

function isAuthorized(req: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) return true;
  return req.headers.get("authorization") === `Bearer ${cronSecret}`;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const runs = await runDailyIngest();
  return NextResponse.json({
    completedAt: Date.now(),
    runs,
  });
}

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const parsed = ingestBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid ingest parameters" }, { status: 400 });
  }

  const runs = await runDailyIngest({
    kinds: parsed.data.kinds,
    reconcile: parsed.data.reconcile,
    maxFallbackDays: parsed.data.maxFallbackDays,
  });

  return NextResponse.json({
    completedAt: Date.now(),
    runs,
  });
}
