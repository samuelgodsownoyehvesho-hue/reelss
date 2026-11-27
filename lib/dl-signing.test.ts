import test from "node:test";
import assert from "node:assert/strict";
import {
  acquireIpStreamSlot,
  assertSafeUpstreamUrl,
  buildSignedDlPath,
  formatContentDisposition,
  isPrivateOrBlockedIp,
  verifySignedDlParams,
} from "./dl-signing";
import { buildFallbackSearchLinks } from "./download";

test("HMAC download signing enforces signature integrity and 15m expiry (400 tampered / 410 expired)", () => {
  const now = 1_750_000_000_000;
  const path = buildSignedDlPath({
    upstreamUrl: "https://download.real-debrid.com/d/ABC/Inception.mkv",
    resource: "movie:27205:0",
    filename: "Inception (2010).mkv",
    ttlMs: 15 * 60 * 1000,
    nowMs: now,
  });

  const url = new URL(`http://localhost:3000${path}`);
  const ok = verifySignedDlParams(url.searchParams, now + 60_000);
  assert.equal(ok.ok, true);

  // Expired -> 410
  const expired = verifySignedDlParams(url.searchParams, now + 16 * 60 * 1000);
  assert.equal(expired.ok, false);
  if (!expired.ok) {
    assert.equal(expired.status, 410);
  }

  // Tampered URL -> 400
  const tamperedParams = new URLSearchParams(url.searchParams);
  tamperedParams.set("u", "https://evil.example.com/payload.exe");
  const tampered = verifySignedDlParams(tamperedParams, now + 60_000);
  assert.equal(tampered.ok, false);
  if (!tampered.ok) {
    assert.equal(tampered.status, 400);
  }
});

test("SSRF guard blocks private/loopback IPs and non-allowlisted hosts while permitting magnets and allowlisted hosts", async () => {
  assert.equal(isPrivateOrBlockedIp("127.0.0.1"), true);
  assert.equal(isPrivateOrBlockedIp("10.0.0.5"), true);
  assert.equal(isPrivateOrBlockedIp("169.254.169.254"), true);
  assert.equal(isPrivateOrBlockedIp("192.168.1.10"), true);
  assert.equal(isPrivateOrBlockedIp("172.16.0.1"), true);
  assert.equal(isPrivateOrBlockedIp("::1"), true);
  assert.equal(isPrivateOrBlockedIp("1.1.1.1"), false);

  const localCheck = await assertSafeUpstreamUrl("http://127.0.0.1:8080/secret", {
    skipDns: true,
  });
  assert.equal(localCheck.kind, "blocked");

  const evilHost = await assertSafeUpstreamUrl("https://evil.example.com/file.mp4", {
    skipDns: true,
  });
  assert.equal(evilHost.kind, "blocked");

  const allowedHost = await assertSafeUpstreamUrl(
    "https://node1.download.real-debrid.com/d/XYZ/movie.mkv",
    { skipDns: true }
  );
  assert.equal(allowedHost.kind, "http");

  const magnetCheck = await assertSafeUpstreamUrl(
    "magnet:?xt=urn:btih:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    { skipDns: true }
  );
  assert.equal(magnetCheck.kind, "magnet");
});

test("formatContentDisposition emits RFC 5987 filename and filename*", () => {
  const header = formatContentDisposition("Spirited Away (千と千尋) [1080p].mp4");
  assert.ok(header.startsWith('attachment; filename="'));
  assert.ok(header.includes("filename*=UTF-8''"));
});

test("acquireIpStreamSlot enforces max 3 concurrent streams per IP", () => {
  const ip = "203.0.113.99";
  const s1 = acquireIpStreamSlot(ip, 3);
  const s2 = acquireIpStreamSlot(ip, 3);
  const s3 = acquireIpStreamSlot(ip, 3);
  const s4 = acquireIpStreamSlot(ip, 3);

  assert.equal(s1.acquired, true);
  assert.equal(s2.acquired, true);
  assert.equal(s3.acquired, true);
  assert.equal(s4.acquired, false);

  s1.release();
  const s5 = acquireIpStreamSlot(ip, 3);
  assert.equal(s5.acquired, true);

  s2.release();
  s3.release();
  s5.release();
});

test("buildFallbackSearchLinks emits clean search queries and AnimeTosho only for animation", () => {
  const drama = buildFallbackSearchLinks({
    title: "Interstellar",
    year: "2014",
    category: "sci-fi",
  });
  assert.equal(drama.query, "Interstellar 2014");
  assert.equal(drama.animeToshoUrl, null);

  const anime = buildFallbackSearchLinks({
    title: "Spirited Away",
    year: "2001",
    category: "animation",
  });
  assert.equal(anime.query, "Spirited Away 2001");
  assert.equal(
    anime.animeToshoUrl,
    "https://animetosho.org/search?q=Spirited%20Away%202001"
  );
});
