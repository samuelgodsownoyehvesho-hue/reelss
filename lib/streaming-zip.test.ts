import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  createStreamingZipStream,
  sanitizeZipEntryFilename,
  updateCrc32,
} from "./streaming-zip";

function chunkStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
}

test("sanitizeZipEntryFilename removes traversal and invalid characters", () => {
  assert.equal(
    sanitizeZipEntryFilename("../../evil/Show S01E01?.mp4"),
    "evil Show S01E01 .mp4"
  );
});

test("createStreamingZipStream writes a valid PKZIP archive readable by system unzip", async () => {
  const payload1 = Buffer.from("MP4-CHUNK-ONE-HELLO-MOVIEBOX");
  const payload2 = Buffer.from("MP4-CHUNK-TWO-SECOND-EPISODE-DATA-1234567890");

  const zipStream = createStreamingZipStream([
    {
      filename: "Breaking Bad S01E01 360p.mp4",
      openStream: async () =>
        chunkStream([
          new Uint8Array(payload1.subarray(0, 10)),
          new Uint8Array(payload1.subarray(10)),
        ]),
    },
    {
      filename: "Skipped Unavailable Episode.mp4",
      openStream: async () => null,
    },
    {
      filename: "Breaking Bad S01E01 360p.mp4", // duplicate name must deduplicate cleanly
      openStream: async () => chunkStream([new Uint8Array(payload2)]),
    },
  ]);

  const reader = zipStream.getReader();
  const outChunks: Buffer[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) outChunks.push(Buffer.from(value));
  }
  const zipBuffer = Buffer.concat(outChunks);

  // Check local file header signature & EOCD signature
  assert.equal(zipBuffer.readUInt32LE(0), 0x04034b50);
  const eocdSig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  assert.ok(zipBuffer.includes(eocdSig));

  // Verify CRC32 helper
  const crc = updateCrc32(0, new Uint8Array(payload1));
  assert.notEqual(crc, 0);

  // Verify with system unzip/python3 zipfile if installed in sandbox
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mbzip-"));
  const zipPath = path.join(tmpDir, "test.zip");
  fs.writeFileSync(zipPath, zipBuffer);

  try {
    const pyCheck = execFileSync(
      "python3",
      [
        "-c",
        `import zipfile, sys
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
  bad = zf.testzip()
  assert bad is None, f"corrupt entry: {bad}"
  names = zf.namelist()
  print("|".join(names))
  assert len(names) == 2
  assert zf.read(names[0]) == ${JSON.stringify(payload1.toString("utf8"))}.encode()
  assert zf.read(names[1]) == ${JSON.stringify(payload2.toString("utf8"))}.encode()
`,
        zipPath,
      ],
      { encoding: "utf8" }
    );
    assert.match(pyCheck, /Breaking Bad S01E01 360p\.mp4/);
    assert.match(pyCheck, /Breaking Bad S01E01 360p \(2\)\.mp4/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
