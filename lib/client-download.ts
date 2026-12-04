export function validateSameOriginApiDownloadUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  if (/[\r\n\0]/.test(trimmed)) return null;
  if (!trimmed.startsWith("/api/") || trimmed.startsWith("//")) return null;
  return trimmed;
}

export function isValidMediaPreflightResponse(
  status: number,
  contentType: string | null | undefined
): boolean {
  if (status < 200 || status >= 300) {
    return false;
  }
  const ct = (contentType || "").toLowerCase().trim();
  if (
    ct.includes("application/json") ||
    ct.includes("text/html") ||
    ct.includes("application/xhtml+xml") ||
    ct.includes("text/plain")
  ) {
    return false;
  }
  return true;
}

export function extractPreflightErrorMessage(
  status: number,
  bodyJson?: { error?: string } | null
): string {
  const custom = bodyJson?.error?.trim();
  if (custom) return custom;
  if (status === 404) {
    return "No playable stream found for this selection. Tap Retry to refresh.";
  }
  if (status === 429) {
    return "Too many download requests. Wait a few seconds and retry.";
  }
  if (status === 503) {
    return "Data Saver transcode server is busy or unavailable. Try Direct MP4 or retry.";
  }
  if (status === 502 || status === 504) {
    return `Stream link expired or upstream timed out (HTTP ${status}). Tap Retry to refresh.`;
  }
  if (status === 400 || status === 403) {
    return `Stream request rejected (HTTP ${status}). Tap Retry to refresh links.`;
  }
  return `Download unavailable (HTTP ${status}). Tap Retry to refresh.`;
}

export function triggerBrowserAnchorDownload(url: string, filename: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener noreferrer";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    anchor.remove();
  }, 2000);
}

export interface RecordedDownloadItem {
  id: string;
  title: string;
  type: "movie" | "tv";
  season?: number;
  episode?: number;
  resolution?: string;
  format: "mp4" | "mkv";
  fileSizeLabel: string;
  downloadUrl: string;
  timestamp: number;
  poster?: string;
}

export function recordOfflineDownload(item: Omit<RecordedDownloadItem, "id" | "timestamp">): void {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem("reel_downloads_v1");
    const list: RecordedDownloadItem[] = raw ? JSON.parse(raw) : [];
    const id = `${item.type}-${item.title}-${item.season ?? 0}-${item.episode ?? 0}-${item.format}`;
    const cleanItem: RecordedDownloadItem = {
      ...item,
      id,
      timestamp: Date.now(),
    };
    const filtered = list.filter((d) => d.id !== id);
    localStorage.setItem("reel_downloads_v1", JSON.stringify([cleanItem, ...filtered]));
  } catch {
    // ignore
  }
}

async function runSingleHeadPreflight(
  url: string,
  externalSignal?: AbortSignal
): Promise<
  | { ok: true; status: number; resolvedUrl: string | null }
  | { ok: false; status: number; error: string }
> {
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), 8_000);
  const combinedSignal = externalSignal
    ? AbortSignal.any([timeoutCtrl.signal, externalSignal])
    : timeoutCtrl.signal;

  try {
    let res = await fetch(url, {
      method: "HEAD",
      cache: "no-store",
      signal: combinedSignal,
    });
    let ct = res.headers.get("content-type");

    if (
      res.status === 405 ||
      res.status === 501 ||
      res.status === 502 ||
      res.status === 504 ||
      (res.status === 403 && !(ct || "").toLowerCase().includes("application/json"))
    ) {
      res = await fetch(url, {
        method: "GET",
        headers: { Range: "bytes=0-0" },
        cache: "no-store",
        signal: combinedSignal,
      });
      ct = res.headers.get("content-type");
      if (isValidMediaPreflightResponse(res.status, ct)) {
        void res.body?.cancel().catch(() => {});
      }
    }

    if (isValidMediaPreflightResponse(res.status, ct)) {
      const resolvedUrl = validateSameOriginApiDownloadUrl(
        res.headers.get("x-resolved-download-url")
      );
      return { ok: true, status: res.status, resolvedUrl };
    }

    let bodyJson: { error?: string } | null = null;
    if ((ct || "").toLowerCase().includes("application/json")) {
      bodyJson = (await res.json().catch(() => null)) as { error?: string } | null;
    } else {
      void res.body?.cancel().catch(() => {});
    }

    return {
      ok: false,
      status: res.status,
      error: extractPreflightErrorMessage(res.status, bodyJson),
    };
  } catch (err: unknown) {
    if (externalSignal?.aborted) {
      return { ok: false, status: 499, error: "Download cancelled" };
    }
    if (err instanceof Error && err.name === "AbortError") {
      return {
        ok: false,
        status: 504,
        error: "Stream check timed out. Tap Retry to refresh.",
      };
    }
    return {
      ok: false,
      status: 502,
      error: "Network error checking stream. Tap Retry.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function preflightAndTriggerDownload(options: {
  url: string;
  filename: string;
  onRefreshUrl?: () => Promise<string | null>;
  signal?: AbortSignal;
}): Promise<{ ok: true; finalUrl: string } | { ok: false; error: string }> {
  let targetUrl = options.url;
  let probe = await runSingleHeadPreflight(targetUrl, options.signal);

  if (!probe.ok && probe.status !== 499 && options.onRefreshUrl) {
    const refreshedUrl = await options.onRefreshUrl().catch(() => null);
    if (refreshedUrl) {
      targetUrl = refreshedUrl;
      probe = await runSingleHeadPreflight(targetUrl, options.signal);
    }
  }

  // If probe failed due to user abort, stop cleanly
  if (!probe.ok && (probe.status === 499 || options.signal?.aborted)) {
    return { ok: false, error: probe.error };
  }

  // CRITICAL RESILIENCE: If probe failed for any reason (HTTP error, 404, 500, 502, 503, non-media content-type),
  // NEVER trigger a browser anchor download. Triggering anchor download on a failed probe causes the browser
  // to download the 500/502/503 HTML or JSON error document and save it to user disk as a corrupt 10 KB file!
  if (!probe.ok) {
    return { ok: false, error: probe.error };
  }

  const finalDownloadUrl = probe.resolvedUrl || targetUrl;
  triggerBrowserAnchorDownload(finalDownloadUrl, options.filename);
  return { ok: true, finalUrl: finalDownloadUrl };
}

export interface DataSaverJobRequestPayload {
  format: "mp4" | "mkv";
  type: "movie" | "tv";
  id: string;
  tid?: string;
  title: string;
  year?: string;
  se?: number;
  ep?: number;
  absEp?: number;
  duration?: number;
  u?: string;
  c?: string;
  size?: number;
  res?: number;
}

export async function prepareAndTriggerDataSaverDownload(options: {
  payload: DataSaverJobRequestPayload;
  fallbackHref: string;
  filename: string;
  onProgress?: (pct: number) => void;
  onRefreshPayload?: () => Promise<Partial<DataSaverJobRequestPayload> | null>;
  signal?: AbortSignal;
}): Promise<{ ok: true; finalUrl: string } | { ok: false; error: string }> {
  // Stream directly on-the-fly: compress as user downloads in one step without slow multi-minute background polling
  options.onProgress?.(100);
  return preflightAndTriggerDownload({
    url: options.fallbackHref,
    filename: options.filename,
    signal: options.signal,
  });
}
