import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import readline from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  buildSearchVector,
  getSqlite,
  type AsyncSqliteBatchStatement,
  type AsyncSqliteClient,
} from "./db";

export type ExportKind = "movie" | "tv";

export interface ExportRecord {
  id?: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  popularity?: number;
  adult?: boolean;
  video?: boolean;
}

export interface IngestStats {
  kind: ExportKind;
  exportDate: string;
  filePath: string;
  rowsRead: number;
  rowsSkipped: number;
  rowsUpserted: number;
  rowsMarkedRemoved: number;
  durationMs: number;
}

const DEFAULT_EXPORT_DIR = path.join(process.cwd(), "data", "exports");

export function formatExportDate(date: Date): string {
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const yyyy = String(date.getUTCFullYear());
  return `${mm}_${dd}_${yyyy}`;
}

export function buildExportUrl(kind: ExportKind, date: Date): string {
  const prefix = kind === "movie" ? "movie_ids" : "tv_series_ids";
  return `https://files.tmdb.org/p/exports/${prefix}_${formatExportDate(date)}.json.gz`;
}

export function parseExportLine(
  rawLine: string,
  kind: ExportKind
): {
  skip: boolean;
  tmdbId?: number;
  title?: string;
  originalTitle?: string;
  popularity?: number;
} {
  const trimmed = rawLine.trim();
  if (!trimmed) return { skip: true };

  let parsed: ExportRecord;
  try {
    parsed = JSON.parse(trimmed) as ExportRecord;
  } catch {
    return { skip: true };
  }

  if (!parsed || typeof parsed.id !== "number" || !Number.isInteger(parsed.id) || parsed.id <= 0) {
    return { skip: true };
  }
  if (parsed.adult === true || parsed.video === true) {
    return { skip: true };
  }

  const primaryTitle = (
    kind === "movie"
      ? parsed.title || parsed.original_title || parsed.name || parsed.original_name
      : parsed.name || parsed.original_name || parsed.title || parsed.original_title
  )?.trim();

  if (!primaryTitle) {
    return { skip: true };
  }

  const orig = (
    kind === "movie"
      ? parsed.original_title || primaryTitle
      : parsed.original_name || primaryTitle
  ).trim();

  const popularity =
    typeof parsed.popularity === "number" && Number.isFinite(parsed.popularity)
      ? Math.max(0, parsed.popularity)
      : 0;

  return {
    skip: false,
    tmdbId: parsed.id,
    title: primaryTitle,
    originalTitle: orig,
    popularity,
  };
}

export function pruneOldExports(
  exportDir: string,
  kind: ExportKind,
  keep: number = 3
): string[] {
  if (!fs.existsSync(exportDir)) return [];
  const prefix = kind === "movie" ? "movie_ids_" : "tv_series_ids_";
  const entries = fs
    .readdirSync(exportDir)
    .filter((name) => name.startsWith(prefix) && name.endsWith(".json.gz"))
    .map((name) => {
      const fullPath = path.join(exportDir, name);
      const stat = fs.statSync(fullPath);
      return { name, fullPath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const removed: string[] = [];
  for (const old of entries.slice(keep)) {
    try {
      fs.unlinkSync(old.fullPath);
      removed.push(old.fullPath);
    } catch {
      // Ignore unlink race
    }
  }
  return removed;
}

export async function downloadExportWithFallback(
  kind: ExportKind,
  options: {
    baseDate?: Date;
    maxFallbackDays?: number;
    exportDir?: string;
    fetcher?: typeof fetch;
  } = {}
): Promise<{ filePath: string; exportDate: string }> {
  const baseDate = options.baseDate ?? new Date();
  const maxFallbackDays = options.maxFallbackDays ?? 3;
  const exportDir = options.exportDir ?? DEFAULT_EXPORT_DIR;
  const fetcher = options.fetcher ?? fetch;

  if (!fs.existsSync(exportDir)) {
    fs.mkdirSync(exportDir, { recursive: true });
  }

  const prefix = kind === "movie" ? "movie_ids" : "tv_series_ids";
  let lastError: Error | null = null;

  for (let offset = 0; offset <= maxFallbackDays; offset += 1) {
    const candidateDate = new Date(baseDate.getTime() - offset * 86_400_000);
    const dateStr = formatExportDate(candidateDate);
    const destPath = path.join(exportDir, `${prefix}_${dateStr}.json.gz`);

    if (fs.existsSync(destPath) && fs.statSync(destPath).size > 100) {
      pruneOldExports(exportDir, kind, 3);
      return { filePath: destPath, exportDate: dateStr };
    }

    const url = buildExportUrl(kind, candidateDate);
    try {
      const res = await fetcher(url, {
        headers: { "User-Agent": "ReelCatalogIngest/1.0" },
        signal: AbortSignal.timeout(120_000),
      });

      if (!res.ok || !res.body) {
        lastError = new Error(`Export ${url} returned HTTP ${res.status}`);
        continue;
      }

      const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}`;
      try {
        const nodeReadable = Readable.fromWeb(
          res.body as unknown as import("node:stream/web").ReadableStream
        );
        await pipeline(nodeReadable, fs.createWriteStream(tmpPath));
        const stat = fs.statSync(tmpPath);
        if (stat.size < 20) {
          throw new Error(`Export ${url} was unexpectedly empty`);
        }
        fs.renameSync(tmpPath, destPath);
        pruneOldExports(exportDir, kind, 3);
        return { filePath: destPath, exportDate: dateStr };
      } catch (err) {
        if (fs.existsSync(tmpPath)) {
          try {
            fs.unlinkSync(tmpPath);
          } catch {
            // ignore cleanup failure
          }
        }
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError ?? new Error(`Failed to fetch TMDB ${kind} export`);
}

export async function streamIngestNdjsonFile(
  filePath: string,
  kind: ExportKind,
  sqlite?: AsyncSqliteClient,
  options: {
    batchSize?: number;
    reconcile?: boolean;
    exportDate?: string;
  } = {}
): Promise<IngestStats> {
  const client = sqlite ?? (await getSqlite());
  const startedAt = Date.now();
  const batchSize = options.batchSize ?? 5000;
  const reconcile = options.reconcile ?? false;
  const exportDate = options.exportDate ?? formatExportDate(new Date());

  const upsertSql = `
    INSERT INTO titles (
      tmdb_id, type, title, original_title, popularity,
      overview, genres, category, status, search_vector, updated_at
    ) VALUES (?, ?, ?, ?, ?, '', '[]', ?, 'active', ?, ?)
    ON CONFLICT(tmdb_id, type) DO UPDATE SET
      popularity = excluded.popularity,
      title = CASE
        WHEN titles.hydrated_at IS NULL THEN excluded.title
        ELSE titles.title
      END,
      original_title = CASE
        WHEN titles.hydrated_at IS NULL THEN excluded.original_title
        ELSE titles.original_title
      END,
      search_vector = CASE
        WHEN titles.hydrated_at IS NULL THEN excluded.search_vector
        ELSE titles.search_vector
      END,
      status = 'active',
      updated_at = excluded.updated_at
  `;

  const flushBatch = async (
    rows: Array<{
      tmdbId: number;
      title: string;
      originalTitle: string;
      popularity: number;
      searchVector: string;
    }>
  ) => {
    const statements: AsyncSqliteBatchStatement[] = rows.map((row) => ({
      sql: upsertSql,
      params: [
        row.tmdbId,
        kind,
        row.title,
        row.originalTitle,
        row.popularity,
        kind,
        row.searchVector,
        startedAt,
      ],
    }));
    await client.batch(statements);
  };

  let rowsRead = 0;
  let rowsSkipped = 0;
  let rowsUpserted = 0;
  let batch: Array<{
    tmdbId: number;
    title: string;
    originalTitle: string;
    popularity: number;
    searchVector: string;
  }> = [];

  const fileStream = fs.createReadStream(filePath);
  const gunzip = zlib.createGunzip();
  // Wire upstream stream error propagation so rl doesn't hang on corrupt gzip
  fileStream.on("error", (err) => gunzip.destroy(err));
  const stream = fileStream.pipe(gunzip);
  const rl = readline.createInterface({
    input: stream,
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    rowsRead += 1;
    const parsed = parseExportLine(line, kind);
    if (parsed.skip || !parsed.tmdbId || !parsed.title) {
      rowsSkipped += 1;
      continue;
    }

    batch.push({
      tmdbId: parsed.tmdbId,
      title: parsed.title,
      originalTitle: parsed.originalTitle || parsed.title,
      popularity: parsed.popularity ?? 0,
      searchVector: buildSearchVector(
        parsed.title,
        parsed.originalTitle || parsed.title,
        kind
      ),
    });

    if (batch.length >= batchSize) {
      await flushBatch(batch);
      rowsUpserted += batch.length;
      batch = [];
    }
  }

  if (batch.length > 0) {
    await flushBatch(batch);
    rowsUpserted += batch.length;
    batch = [];
  }

  let rowsMarkedRemoved = 0;
  if (reconcile && rowsUpserted > 0) {
    const res = await client.run(
      `UPDATE titles
       SET status = 'removed'
       WHERE type = ? AND status = 'active' AND updated_at < ?`,
      kind,
      startedAt
    );
    rowsMarkedRemoved = res.changes;
  }

  const durationMs = Date.now() - startedAt;
  return {
    kind,
    exportDate,
    filePath,
    rowsRead,
    rowsSkipped,
    rowsUpserted,
    rowsMarkedRemoved,
    durationMs,
  };
}

export async function runDailyIngest(
  options: {
    kinds?: ExportKind[];
    reconcile?: boolean;
    exportDir?: string;
    maxFallbackDays?: number;
  } = {}
): Promise<IngestStats[]> {
  const sqlite = await getSqlite();
  const kinds = options.kinds ?? ["movie", "tv"];
  const reconcile = options.reconcile ?? true;
  const results: IngestStats[] = [];

  for (const kind of kinds) {
    const startedAt = Date.now();
    const runInsert = await sqlite.run(
      `INSERT INTO ingest_runs (kind, export_date, status, started_at)
       VALUES (?, ?, 'running', ?)`,
      kind,
      formatExportDate(new Date()),
      startedAt
    );
    const runId = Number(runInsert.lastInsertRowid);

    try {
      const downloaded = await downloadExportWithFallback(kind, {
        exportDir: options.exportDir,
        maxFallbackDays: options.maxFallbackDays ?? 3,
      });

      const stats = await streamIngestNdjsonFile(
        downloaded.filePath,
        kind,
        sqlite,
        {
          reconcile,
          exportDate: downloaded.exportDate,
        }
      );

      await sqlite.run(
        `UPDATE ingest_runs
         SET export_date = ?,
             file_path = ?,
             rows_read = ?,
             rows_skipped = ?,
             rows_upserted = ?,
             rows_marked_removed = ?,
             status = 'completed',
             finished_at = ?
         WHERE id = ?`,
        stats.exportDate,
        stats.filePath,
        stats.rowsRead,
        stats.rowsSkipped,
        stats.rowsUpserted,
        stats.rowsMarkedRemoved,
        Date.now(),
        runId
      );

      console.info(
        `[ingest:${kind}] date=${stats.exportDate} read=${stats.rowsRead} skipped=${stats.rowsSkipped} upserted=${stats.rowsUpserted} removed=${stats.rowsMarkedRemoved} ms=${stats.durationMs}`
      );
      results.push(stats);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await sqlite.run(
        `UPDATE ingest_runs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?`,
        message,
        Date.now(),
        runId
      );
      console.error(`[ingest:${kind}] failed: ${message}`);
    }
  }

  return results;
}
