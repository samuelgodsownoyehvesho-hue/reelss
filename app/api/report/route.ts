import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { hosts, reports } from "@/lib/schema";

export const runtime = "nodejs";

const reportSchema = z.object({
  hostId: z.coerce.number().int().positive(),
  tmdbId: z.coerce.number().int().positive(),
  type: z.enum(["movie", "tv"]),
});

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload" },
      { status: 400 }
    );
  }

  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid report parameters" },
      { status: 400 }
    );
  }

  const { hostId, tmdbId, type } = parsed.data;
  const db = await getDb();

  const existingHost = await db
    .select()
    .from(hosts)
    .where(eq(hosts.id, hostId))
    .get();

  if (!existingHost) {
    return NextResponse.json({ error: "Host not found" }, { status: 404 });
  }

  await db
    .insert(reports)
    .values({
      hostId,
      tmdbId,
      type,
      createdAt: Date.now(),
    })
    .run();

  await db
    .update(hosts)
    .set({
      downCount: existingHost.downCount + 1,
    })
    .where(eq(hosts.id, hostId))
    .run();

  return NextResponse.json({ reported: true }, { status: 201 });
}
