import { NextRequest, NextResponse } from "next/server";

interface RateLimitStore {
  timestamps: number[];
}

const ipStore = new Map<string, RateLimitStore>();

// Clean up stale entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [ip, store] of ipStore.entries()) {
    store.timestamps = store.timestamps.filter((t) => now - t < 60000);
    if (store.timestamps.length === 0) {
      ipStore.delete(ip);
    }
  }
}, 300000);

export function checkRateLimit(req: NextRequest): { allowed: boolean; retryAfterSeconds: number } {
  const forwarded = req.headers.get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0].trim() : req.headers.get("x-real-ip") || "127.0.0.1";
  
  const now = Date.now();
  let store = ipStore.get(ip);
  if (!store) {
    store = { timestamps: [] };
    ipStore.set(ip, store);
  }

  // Filter timestamps within last 60 seconds
  store.timestamps = store.timestamps.filter((t) => now - t < 60000);

  if (store.timestamps.length >= 240) {
    const oldest = store.timestamps[0];
    const retryAfterSeconds = Math.ceil((60000 - (now - oldest)) / 1000);
    return { allowed: false, retryAfterSeconds: Math.max(1, retryAfterSeconds) };
  }

  store.timestamps.push(now);
  return { allowed: true, retryAfterSeconds: 0 };
}
