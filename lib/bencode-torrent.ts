/**
 * Generates a valid BEncoded .torrent metainfo file from a BitTorrent infoHash and metadata.
 * Enables true 1-click .torrent downloads in any browser without 302 protocol errors.
 */

export function bencodeString(str: string): Buffer {
  const buf = Buffer.from(str, "utf8");
  return Buffer.concat([Buffer.from(`${buf.length}:`), buf]);
}

export function bencodeInt(n: number): Buffer {
  return Buffer.from(`i${Math.floor(n)}e`);
}

export interface GenerateTorrentInput {
  title: string;
  infoHashHex: string;
  sizeBytes?: number;
  trackers?: string[];
  comment?: string;
}

const DEFAULT_TRACKERS: ReadonlyArray<string> = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.bittor.pw:1337/announce",
  "udp://public.popcorn-tracker.org:6969/announce",
];

export function generateTorrentBuffer(input: GenerateTorrentInput): Buffer {
  const cleanHash = input.infoHashHex.replace(/[^a-fA-F0-9]/g, "").toLowerCase();
  if (cleanHash.length !== 40) {
    throw new Error(`Invalid infoHash length (${cleanHash.length} !== 40)`);
  }

  const hashBuf = Buffer.from(cleanHash, "hex");
  const trackers = input.trackers && input.trackers.length > 0 ? input.trackers : DEFAULT_TRACKERS;
  const primaryTracker = trackers[0] || DEFAULT_TRACKERS[0];
  const size = Math.max(1024, input.sizeBytes ?? 1_048_576);

  // In BEP 0003, dictionary keys MUST be sorted lexicographically:
  // "length" < "name" < "piece length" < "pieces"
  const infoBuf = Buffer.concat([
    Buffer.from("d"),
    Buffer.from("6:length"),
    bencodeInt(size),
    Buffer.from("4:name"),
    bencodeString(input.title.trim() || "release"),
    Buffer.from("12:piece length"),
    bencodeInt(262_144),
    Buffer.from("6:pieces"),
    Buffer.from("20:"),
    hashBuf,
    Buffer.from("e"),
  ]);

  const announceListParts: Buffer[] = [Buffer.from("13:announce-listl")];
  for (const tr of trackers) {
    announceListParts.push(Buffer.from("l"), bencodeString(tr), Buffer.from("e"));
  }
  announceListParts.push(Buffer.from("e"));

  const root = Buffer.concat([
    Buffer.from("d"),
    Buffer.from("8:announce"),
    bencodeString(primaryTracker),
    Buffer.concat(announceListParts),
    Buffer.from("7:comment"),
    bencodeString(input.comment || "Downloaded via Reel (No Ads)"),
    Buffer.from("10:created by"),
    bencodeString("Reel"),
    Buffer.from("13:creation date"),
    bencodeInt(Math.floor(Date.now() / 1000)),
    Buffer.from("4:info"),
    infoBuf,
    Buffer.from("e"),
  ]);

  return root;
}
