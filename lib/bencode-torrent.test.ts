import test from "node:test";
import assert from "node:assert/strict";
import { generateTorrentBuffer } from "./bencode-torrent";

test("generateTorrentBuffer creates a valid BEncoded torrent file from infoHash", () => {
  const buf = generateTorrentBuffer({
    title: "Inception 2010 1080p",
    infoHashHex: "224bf45881252643dfc2e71abc7b2660a21c68c4",
    sizeBytes: 1986422374,
  });

  assert.ok(buf.length > 200);
  const text = buf.toString("latin1");
  assert.ok(text.startsWith("d8:announce"));
  assert.ok(text.includes("13:announce-listl"));
  assert.ok(text.includes("4:infod"));
  assert.ok(text.includes("6:lengthi1986422374e"));
  assert.ok(text.includes("4:name20:Inception 2010 1080p"));
  assert.ok(text.includes("12:piece lengthi262144e"));
  assert.ok(text.includes("6:pieces20:"));
  assert.ok(text.endsWith("ee"));
});

test("generateTorrentBuffer throws on invalid infoHash", () => {
  assert.throws(() => {
    generateTorrentBuffer({
      title: "Bad",
      infoHashHex: "xyz123",
    });
  });
});
