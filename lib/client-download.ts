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
  document.body.removeChild(anchor);
}

async function runSingleHeadPreflight(
  url: string,
  externalSignal?: AbortSignal
): Promise<
  | { ok: true; status: number }
  | { ok: false; status: number; error: string }
> {
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), 28_000);
  const combinedSignal = externalSignal
    ? AbortSignal.any([timeoutCtrl.signal, externalSignal])
    : timeoutCtrl.signal;

  try {
    let res = await fetch(url, {
      method: "HEAD",
      cache: "no-store",
      signal: combinedSignal,
    });

    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, {
        method: "GET",
        headers: { Range: "bytes=0-0" },
        cache: "no-store",
        signal: combinedSignal,
      });
      void res.body?.cancel().catch(() => {});
    }

    const ct = res.headers.get("content-type");
    if (isValidMediaPreflightResponse(res.status, ct)) {
      return { ok: true, status: res.status };
    }
    return {
      ok: false,
      status: res.status,
      error: extractPreflightErrorMessage(res.status),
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

  if (!probe.ok) {
    return { ok: false, error: probe.error };
  }

  triggerBrowserAnchorDownload(targetUrl, options.filename);
  return { ok: true, finalUrl: targetUrl };
}
