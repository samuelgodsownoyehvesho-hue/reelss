import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hydrateTopCatalog } from "@/lib/hydrate";

export const runtime = "nodejs";

const hydrateBodySchema = z.object({
  batchLimit: z.coerce.number().int().min(1).max(2000).optional(),
  topCap: z.coerce.number().int().min(1).max(50000).optional(),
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

  const summary = await hydrateTopCatalog({
    topCap: 50_000,
    batchLimit: 500,
    ratePerSecond: 40,
  });
  return NextResponse.json({
    completedAt: Date.now(),
    ...summary,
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

  const parsed = hydrateBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid hydrate parameters" }, { status: 400 });
  }

  const summary = await hydrateTopCatalog({
    topCap: parsed.data.topCap ?? 50_000,
    batchLimit: parsed.data.batchLimit ?? 250,
    ratePerSecond: 40,
  });

  return NextResponse.json({
    completedAt: Date.now(),
    ...summary,
  });
}
