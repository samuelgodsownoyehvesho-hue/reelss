import { NextRequest, NextResponse } from "next/server";
import { matchTmdbAllowlist } from "@/lib/tmdb-allowlist";
import { proxyTmdbPath } from "@/lib/tmdb";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await context.params;
  const matched = matchTmdbAllowlist(segments);

  if (!matched.allowed) {
    return NextResponse.json(
      { error: "Endpoint is not on the TMDB proxy allowlist" },
      { status: 400 }
    );
  }

  const paramsObj: Record<string, string> = {};
  req.nextUrl.searchParams.forEach((value, key) => {
    if (key !== "api_key" && value.length <= 200) {
      paramsObj[key] = value;
    }
  });

  try {
    const data = await proxyTmdbPath(
      matched.path,
      paramsObj,
      matched.revalidate
    );
    return NextResponse.json(data, {
      status: 200,
      headers: {
        "Cache-Control": `public, s-maxage=${matched.revalidate}, stale-while-revalidate=300`,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to load catalog data" },
      { status: 502 }
    );
  }
}
