import { NextRequest } from "next/server";
import { handleMovieboxRelay } from "@/lib/moviebox-relay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  return handleMovieboxRelay(req, "download");
}

export async function HEAD(req: NextRequest) {
  return handleMovieboxRelay(req, "download");
}
