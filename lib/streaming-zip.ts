export interface StreamingZipEntryInput {
  filename: string;
  openStream: () => Promise<ReadableStream<Uint8Array> | null>;
}

interface CentralDirRecord {
  nameBytes: Uint8Array;
  crc32: number;
  size: number;
  localHeaderOffset: number;
  dosTime: number;
  dosDate: number;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function updateCrc32(crc: number, chunk: Uint8Array): number {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < chunk.length; i += 1) {
    c = CRC32_TABLE[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function sanitizeZipEntryFilename(raw: string): string {
  const leaf = raw.replace(/[/\\]+/g, " ").replace(/\.\.+/g, " ");
  const clean = leaf
    .replace(/[^A-Za-z0-9 ._-]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s_-]+/, "")
    .trim()
    .slice(0, 120)
    .trim();
  return clean || "episode.mp4";
}

function getDosDateTime(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function buildLocalFileHeader(
  nameBytes: Uint8Array,
  dosTime: number,
  dosDate: number
): Uint8Array {
  const buf = new Uint8Array(30 + nameBytes.length);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0x04034b50, true); // Local file header signature
  view.setUint16(4, 20, true); // Version needed to extract (2.0)
  view.setUint16(6, 0x0808, true); // Flags: bit 3 (data descriptor) + bit 11 (UTF-8)
  view.setUint16(8, 0, true); // Compression method: 0 (STORE - no recompression for MP4)
  view.setUint16(10, dosTime, true);
  view.setUint16(12, dosDate, true);
  view.setUint32(14, 0, true); // CRC32 written in data descriptor
  view.setUint32(18, 0, true); // Compressed size written in data descriptor
  view.setUint32(22, 0, true); // Uncompressed size written in data descriptor
  view.setUint16(26, nameBytes.length, true);
  view.setUint16(28, 0, true); // Extra field length
  buf.set(nameBytes, 30);
  return buf;
}

function buildDataDescriptor(crc32: number, size: number): Uint8Array {
  const buf = new Uint8Array(16);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0x08074b50, true); // Data descriptor signature
  view.setUint32(4, crc32 >>> 0, true);
  view.setUint32(8, size >>> 0, true);
  view.setUint32(12, size >>> 0, true);
  return buf;
}

function buildCentralDirectoryHeader(rec: CentralDirRecord): Uint8Array {
  const buf = new Uint8Array(46 + rec.nameBytes.length);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0x02014b50, true); // Central directory signature
  view.setUint16(4, 20, true); // Version made by
  view.setUint16(6, 20, true); // Version needed
  view.setUint16(8, 0x0808, true); // Flags: data descriptor + UTF-8
  view.setUint16(10, 0, true); // Compression: STORE
  view.setUint16(12, rec.dosTime, true);
  view.setUint16(14, rec.dosDate, true);
  view.setUint32(16, rec.crc32 >>> 0, true);
  view.setUint32(20, rec.size >>> 0, true);
  view.setUint32(24, rec.size >>> 0, true);
  view.setUint16(28, rec.nameBytes.length, true);
  view.setUint16(30, 0, true);
  view.setUint16(32, 0, true);
  view.setUint16(34, 0, true);
  view.setUint16(36, 0, true);
  view.setUint32(38, 0, true);
  view.setUint32(42, rec.localHeaderOffset >>> 0, true);
  buf.set(rec.nameBytes, 46);
  return buf;
}

function buildEndOfCentralDirectory(
  entryCount: number,
  centralDirSize: number,
  centralDirOffset: number
): Uint8Array {
  const buf = new Uint8Array(22);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0x06054b50, true); // EOCD signature
  view.setUint16(4, 0, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, entryCount, true);
  view.setUint16(10, entryCount, true);
  view.setUint32(12, centralDirSize >>> 0, true);
  view.setUint32(16, centralDirOffset >>> 0, true);
  view.setUint16(20, 0, true);
  return buf;
}

export function createStreamingZipStream(
  entries: StreamingZipEntryInput[],
  onCancel?: () => void,
  onFinish?: () => void
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let cancelled = false;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const centralRecords: CentralDirRecord[] = [];
      let totalOffset = 0;

      try {
        const usedNames = new Set<string>();

        for (const entry of entries) {
          if (cancelled) break;

          const stream = await entry.openStream().catch(() => null);
          if (!stream) continue;

          let uniqueName = sanitizeZipEntryFilename(entry.filename);
          let suffix = 2;
          while (usedNames.has(uniqueName)) {
            const dot = uniqueName.lastIndexOf(".");
            uniqueName =
              dot > 0
                ? `${uniqueName.slice(0, dot)} (${suffix})${uniqueName.slice(dot)}`
                : `${uniqueName} (${suffix})`;
            suffix += 1;
          }
          usedNames.add(uniqueName);

          const nameBytes = encoder.encode(uniqueName);
          const { dosTime, dosDate } = getDosDateTime();
          const localHeaderOffset = totalOffset;

          const localHeader = buildLocalFileHeader(nameBytes, dosTime, dosDate);
          controller.enqueue(localHeader);
          totalOffset += localHeader.length;

          let crc = 0;
          let size = 0;
          activeReader = stream.getReader();

          try {
            while (!cancelled) {
              const { done, value } = await activeReader.read();
              if (done) break;
              if (value && value.length > 0) {
                crc = updateCrc32(crc, value);
                size += value.length;
                totalOffset += value.length;
                controller.enqueue(value);
              }
            }
          } finally {
            activeReader.releaseLock();
            activeReader = null;
          }

          if (cancelled) break;

          const descriptor = buildDataDescriptor(crc, size);
          controller.enqueue(descriptor);
          totalOffset += descriptor.length;

          centralRecords.push({
            nameBytes,
            crc32: crc,
            size,
            localHeaderOffset,
            dosTime,
            dosDate,
          });
        }

        if (!cancelled) {
          const centralDirOffset = totalOffset;
          let centralDirSize = 0;

          for (const rec of centralRecords) {
            const cd = buildCentralDirectoryHeader(rec);
            controller.enqueue(cd);
            centralDirSize += cd.length;
          }

          const eocd = buildEndOfCentralDirectory(
            centralRecords.length,
            centralDirSize,
            centralDirOffset
          );
          controller.enqueue(eocd);
          controller.close();
        }
      } catch (err) {
        if (!cancelled) {
          controller.error(err);
        }
      } finally {
        onFinish?.();
      }
    },
    cancel() {
      cancelled = true;
      onCancel?.();
      if (activeReader) {
        void activeReader.cancel().catch(() => {});
      }
    },
  });
}
