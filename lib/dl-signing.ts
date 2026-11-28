import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

const globalForSecret = globalThis as unknown as {
  __reelEphemeralHmacSecret?: string;
};

function getHmacSecret(): string {
  const configured = process.env.DL_HMAC_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  return "reel-default-dl-signing-key-cross-worker-32b";
}

export interface SignedDlPayload {
  u: string;
  r: string;
  e: number;
  fn: string;
}

function canonicalSigningInput(payload: SignedDlPayload): string {
  return `${payload.e}\n${payload.r}\n${payload.u}\n${payload.fn}`;
}

export function createDlSignature(payload: SignedDlPayload): string {
  return crypto
    .createHmac("sha256", getHmacSecret())
    .update(canonicalSigningInput(payload))
    .digest("base64url");
}

export function buildSignedDlPath(options: {
  upstreamUrl: string;
  resource: string;
  filename: string;
  ttlMs?: number;
  nowMs?: number;
}): string {
  const now = options.nowMs ?? Date.now();
  const expiresAt = now + (options.ttlMs ?? FIFTEEN_MINUTES_MS);
  const cleanFilename = sanitizeFilename(options.filename);
  const payload: SignedDlPayload = {
    u: options.upstreamUrl,
    r: options.resource,
    e: expiresAt,
    fn: cleanFilename,
  };
  const sig = createDlSignature(payload);
  const params = new URLSearchParams({
    u: payload.u,
    r: payload.r,
    e: String(payload.e),
    fn: payload.fn,
    sig,
  });
  return `/api/dl?${params.toString()}`;
}

export type VerifyDlResult =
  | { ok: true; payload: SignedDlPayload }
  | { ok: false; status: 400 | 410; reason: string };

export function verifySignedDlParams(
  params: URLSearchParams,
  nowMs: number = Date.now()
): VerifyDlResult {
  const u = params.get("u")?.trim() ?? "";
  const r = params.get("r")?.trim() ?? "";
  const eRaw = params.get("e")?.trim() ?? "";
  const fn = params.get("fn")?.trim() || "download";
  const sig = params.get("sig")?.trim() ?? "";

  if (!u || !r || !eRaw || !sig) {
    return { ok: false, status: 400, reason: "Missing signed download parameters" };
  }

  if (!/^\d{10,16}$/.test(eRaw)) {
    return { ok: false, status: 400, reason: "Invalid expiry timestamp" };
  }
  const e = Number.parseInt(eRaw, 10);
  if (!Number.isSafeInteger(e)) {
    return { ok: false, status: 400, reason: "Invalid expiry timestamp" };
  }

  const payload: SignedDlPayload = { u, r, e, fn };
  const expectedSig = createDlSignature(payload);
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);

  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return { ok: false, status: 400, reason: "Invalid signature" };
  }

  if (nowMs > e) {
    return { ok: false, status: 410, reason: "Download link has expired" };
  }

  return { ok: true, payload };
}

export function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n\0/\\<>:"|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  return cleaned || "reel-release";
}

export function formatContentDisposition(filename: string): string {
  const safeName = sanitizeFilename(filename);
  const asciiFallback =
    safeName
      .normalize("NFKD")
      .replace(/[^\x20-\x7e]/g, "")
      .replace(/["\\;]/g, "_")
      .trim() || "download";
  const encodedUtf8 = encodeURIComponent(safeName).replace(
    /['()*!]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

export function isPrivateOrBlockedIp(ip: string): boolean {
  const cleaned = ip.toLowerCase().trim();
  if (!cleaned) return true;
  if (cleaned === "::1" || cleaned === "::" || cleaned.startsWith("::ffff:127.")) {
    return true;
  }
  const ipv4Match = cleaned.startsWith("::ffff:")
    ? cleaned.slice(7)
    : cleaned;

  if (net.isIPv4(ipv4Match)) {
    const parts = ipv4Match.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(cleaned)) {
    if (
      cleaned === "::1" ||
      cleaned.startsWith("fc") ||
      cleaned.startsWith("fd") ||
      cleaned.startsWith("fe80")
    ) {
      return true;
    }
    return false;
  }

  return true;
}

const BUILTIN_ALLOWED_HOST_PATTERNS: ReadonlyArray<string> = [
  "download.real-debrid.com",
  "*.download.real-debrid.com",
  "*.rdeb.io",
  "api.real-debrid.com",
  "*.torbox.app",
  "torbox.app",
  "*.torbox.host",
  "*.torbox.cloud",
  "*.tbcdn.net",
  "*.hakunaymatata.com",
  "*.aoneroom.com",
  "*.inmoviebox.com",
  "torrentio.strem.fun",
  "itorrents.org",
  "torcache.net",
];

function getAllowedHostPatterns(): string[] {
  const patterns = [...BUILTIN_ALLOWED_HOST_PATTERNS];
  const cobalt = process.env.COBALT_URL?.trim();
  if (cobalt) {
    try {
      patterns.push(new URL(cobalt).hostname.toLowerCase());
    } catch {
      // ignore invalid COBALT_URL
    }
  }
  const moviebox = process.env.MOVIEBOX_API_URL?.trim();
  if (moviebox) {
    try {
      patterns.push(new URL(moviebox).hostname.toLowerCase());
    } catch {
      // ignore invalid MOVIEBOX_API_URL
    }
  }
  const extra = process.env.DL_ALLOWED_HOSTS?.trim();
  if (extra) {
    for (const entry of extra.split(",")) {
      const trimmed = entry.trim().toLowerCase();
      if (trimmed) patterns.push(trimmed);
    }
  }
  return patterns;
}

export function isHostAllowlisted(hostname: string): boolean {
  const host = hostname.toLowerCase().trim();
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }
  if (net.isIP(host)) {
    return false;
  }

  const patterns = getAllowedHostPatterns();
  for (const pattern of patterns) {
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(1); // .domain.com
      if (host.endsWith(suffix) && host.length > suffix.length) {
        return true;
      }
    } else if (host === pattern) {
      return true;
    }
  }
  return false;
}

export async function assertSafeUpstreamUrl(
  rawUrl: string,
  options: { skipDns?: boolean } = {}
): Promise<
  | { kind: "magnet"; url: string }
  | { kind: "http"; url: URL }
  | { kind: "blocked"; reason: string }
> {
  if (rawUrl.startsWith("magnet:?xt=urn:btih:")) {
    return { kind: "magnet", url: rawUrl };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { kind: "blocked", reason: "Malformed upstream URL" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { kind: "blocked", reason: "Unsupported upstream protocol" };
  }

  if (parsed.username || parsed.password) {
    return { kind: "blocked", reason: "Credentials in upstream URL are forbidden" };
  }

  if (!isHostAllowlisted(parsed.hostname)) {
    return {
      kind: "blocked",
      reason: `Upstream host ${parsed.hostname} is not on the allowlist`,
    };
  }

  if (!options.skipDns) {
    try {
      const records = await dns.lookup(parsed.hostname, { all: true });
      if (records.length === 0) {
        return { kind: "blocked", reason: "Upstream hostname did not resolve" };
      }
      for (const rec of records) {
        if (isPrivateOrBlockedIp(rec.address)) {
          return {
            kind: "blocked",
            reason: "Upstream hostname resolved to a private or blocked IP",
          };
        }
      }
    } catch {
      return { kind: "blocked", reason: "Upstream DNS lookup failed" };
    }
  }

  return { kind: "http", url: parsed };
}

const activeStreamsByIp = new Map<string, number>();

export function acquireIpStreamSlot(
  ip: string,
  maxConcurrent: number = 3
): { acquired: boolean; release: () => void } {
  const key = ip.trim() || "unknown";
  const current = activeStreamsByIp.get(key) ?? 0;
  if (current >= maxConcurrent) {
    return { acquired: false, release: () => {} };
  }
  activeStreamsByIp.set(key, current + 1);
  let released = false;
  return {
    acquired: true,
    release: () => {
      if (released) return;
      released = true;
      const nowCount = activeStreamsByIp.get(key) ?? 1;
      if (nowCount <= 1) {
        activeStreamsByIp.delete(key);
      } else {
        activeStreamsByIp.set(key, nowCount - 1);
      }
    },
  };
}
