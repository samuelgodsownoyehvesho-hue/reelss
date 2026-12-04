import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

export async function GET(req: NextRequest) {
  try {
    const apkFilePath = path.join(process.cwd(), "public", "Reel-MovieBox-v1.0.0.apk");
    if (!fs.existsSync(apkFilePath)) {
      return NextResponse.json(
        { error: "APK file not found", code: 404 },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const fileBuffer = fs.readFileSync(apkFilePath);
    const headers = new Headers(CORS_HEADERS);
    headers.set("Content-Type", "application/vnd.android.package-archive");
    headers.set("Content-Disposition", 'attachment; filename="Reel-MovieBox-v1.0.0.apk"');
    headers.set("Content-Length", String(fileBuffer.byteLength));
    headers.set("Cache-Control", "no-store");

    return new NextResponse(fileBuffer, { status: 200, headers });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal error";
    return NextResponse.json(
      { error: msg, code: 500 },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}

export async function HEAD(req: NextRequest) {
  try {
    const apkFilePath = path.join(process.cwd(), "public", "Reel-MovieBox-v1.0.0.apk");
    if (!fs.existsSync(apkFilePath)) {
      return new NextResponse(null, { status: 404, headers: CORS_HEADERS });
    }
    const stats = fs.statSync(apkFilePath);
    const headers = new Headers(CORS_HEADERS);
    headers.set("Content-Type", "application/vnd.android.package-archive");
    headers.set("Content-Disposition", 'attachment; filename="Reel-MovieBox-v1.0.0.apk"');
    headers.set("Content-Length", String(stats.size));
    return new NextResponse(null, { status: 200, headers });
  } catch {
    return new NextResponse(null, { status: 500, headers: CORS_HEADERS });
  }
}
