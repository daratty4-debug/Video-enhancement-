import {
  RESOLUTION_SPECS,
  computeTargetDimensions,
  type EnhancementParams,
  type MediaSource,
  type ResolutionKey,
} from "../types";
import { SampleFrameGenerator } from "./sampleRenderer";
import { WebGLVideoProcessor } from "./webglProcessor";

export interface ExportProgress {
  progress: number; // 0..100
  elapsedSec: number;
  totalSec: number;
  stage?: string;
}

export interface ExportResult {
  blob?: Blob;
  url: string;
  serverJobId?: string;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  sizeBytes: number;
  cappedForDevice: boolean;
}

export function isMobileOrLowMemoryDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const lowMem = typeof mem === "number" && mem <= 4;
  const narrowTouch =
    typeof window !== "undefined" &&
    window.innerWidth <= 820 &&
    ("ontouchstart" in window || navigator.maxTouchPoints > 0);
  return isMobileUa || lowMem || narrowTouch;
}

function chooseSupportedMimeType(): { mimeType: string; extension: string } {
  if (typeof MediaRecorder === "undefined") {
    return { mimeType: "", extension: "webm" };
  }
  const candidates = [
    { mimeType: "video/mp4;codecs=avc1.42E01E", extension: "mp4" },
    { mimeType: "video/mp4;codecs=avc1", extension: "mp4" },
    { mimeType: "video/mp4", extension: "mp4" },
    { mimeType: "video/webm;codecs=vp9", extension: "webm" },
    { mimeType: "video/webm;codecs=vp8", extension: "webm" },
    { mimeType: "video/webm", extension: "webm" },
  ];

  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    } catch {
      // ignore browser quirks
    }
  }
  return { mimeType: "", extension: "webm" };
}

export function isExportSupported(): boolean {
  return typeof fetch === "function";
}

function generateJobId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(16)}-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`;
}

async function parseErrorMessage(resp: Response, fallback: string): Promise<string> {
  const rawText = await resp.text().catch(() => "");
  try {
    const json = JSON.parse(rawText);
    if (json?.error && typeof json.error === "string") return json.error;
  } catch {
    // non-JSON response (e.g., proxy HTML)
  }
  return `${fallback} (HTTP ${resp.status})`;
}

function parseRetryAfterMs(resp: Response, attempt: number): number {
  const raw = resp.headers.get("Retry-After");
  if (raw) {
    const sec = Number(raw);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(20_000, Math.max(1000, sec * 1000));
    }
  }
  const schedule = [1500, 3000, 5000, 8000, 12000, 15000];
  return schedule[Math.min(schedule.length - 1, Math.max(0, attempt - 1))];
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Export cancelled by user", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Export cancelled by user", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  userSignal: AbortSignal,
): Promise<Response> {
  if (userSignal.aborted) {
    throw new DOMException("Export cancelled by user", "AbortError");
  }
  const reqCtrl = new AbortController();
  let timedOut = false;
  const onUserAbort = () => reqCtrl.abort();
  userSignal.addEventListener("abort", onUserAbort, { once: true });
  const timer = window.setTimeout(() => {
    timedOut = true;
    reqCtrl.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: reqCtrl.signal });
  } catch (err) {
    if (userSignal.aborted) {
      throw new DOMException("Export cancelled by user", "AbortError");
    }
    if (timedOut) {
      throw new Error("Network request timed out");
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    userSignal.removeEventListener("abort", onUserAbort);
  }
}

async function uploadBlobInChunks(
  endpoint: string,
  blob: Blob,
  label: string,
  totalSec: number,
  progressStart: number,
  progressEnd: number,
  onProgress: (info: ExportProgress) => void,
  signal: AbortSignal,
): Promise<void> {
  let chunkSize = 4 * 1024 * 1024; // 4 MB is universally proxy-safe on mobile & Cloud Run
  let offset = 0;
  const totalBytes = blob.size;
  const totalMb = (totalBytes / (1024 * 1024)).toFixed(0);

  while (offset < totalBytes) {
    if (signal.aborted) {
      throw new DOMException("Export cancelled by user", "AbortError");
    }

    let uploaded = false;
    let attempt = 0;
    let lastErr: Error | null = null;

    while (attempt < 6 && !uploaded) {
      attempt++;
      const end = Math.min(totalBytes, offset + chunkSize);
      const chunk = blob.slice(offset, end);

      const pct = progressStart + ((progressEnd - progressStart) * offset) / totalBytes;
      const doneMb = (offset / (1024 * 1024)).toFixed(0);
      onProgress({
        progress: pct,
        elapsedSec: 0,
        totalSec,
        stage:
          totalBytes > 8 * 1024 * 1024
            ? `${label} (${doneMb} / ${totalMb} MB)...`
            : `${label}...`,
      });

      try {
        const resp = await fetchWithTimeout(
          `${endpoint}?chunked=1&offset=${offset}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: chunk,
          },
          35_000,
          signal,
        );

        if (resp.ok) {
          offset = end;
          uploaded = true;
          lastErr = null;
          break;
        }

        // If reverse proxy rejects body size, automatically shrink chunk size & retry
        if ((resp.status === 413 || resp.status === 502) && chunkSize > 1024 * 1024) {
          chunkSize = Math.max(1024 * 1024, Math.floor(chunkSize / 2));
          attempt--;
          continue;
        }

        const errMsg = await parseErrorMessage(resp, `Could not upload ${label.toLowerCase()}`);

        // Transient rate limits / gateway blips -> exponential backoff & retry
        if (
          resp.status === 429 ||
          resp.status === 408 ||
          resp.status === 502 ||
          resp.status === 503 ||
          resp.status === 504
        ) {
          lastErr = new Error(errMsg);
          if (attempt < 6) {
            await sleepWithAbort(parseRetryAfterMs(resp, attempt), signal);
          }
          continue;
        }

        // Permanent 4xx
        if (resp.status >= 400 && resp.status < 500) {
          throw new Error(errMsg);
        }

        lastErr = new Error(errMsg);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") throw err;
        lastErr = err instanceof Error ? err : new Error("Upload interrupted");
        if (
          lastErr.message.includes("(HTTP 4") &&
          !lastErr.message.includes("(HTTP 408") &&
          !lastErr.message.includes("(HTTP 429")
        ) {
          throw lastErr;
        }
        // Shrink chunk on mobile socket reset/timeout so next attempt clears easily
        if (chunkSize > 1024 * 1024) {
          chunkSize = Math.max(1024 * 1024, Math.floor(chunkSize / 2));
        }
        if (attempt < 6) {
          await sleepWithAbort(1200 * attempt, signal);
        }
      }
    }

    if (!uploaded) {
      throw lastErr ?? new Error(`Failed to upload ${label.toLowerCase()}.`);
    }

    if (offset < totalBytes && totalBytes > 64 * 1024 * 1024) {
      await sleepWithAbort(20, signal);
    }
  }
}

interface JobSnapshot {
  status: "running" | "done" | "error";
  progress: number;
  width: number;
  height: number;
  size: number;
  error?: string;
}

/**
 * Monitors an active ffmpeg enhancement job using Server-Sent Events (1 HTTP connection,
 * zero 429s) with seamless automatic fallback to resilient exponential-backoff polling.
 */
async function waitForJobCompletion(options: {
  jobId: string;
  initialWidth: number;
  initialHeight: number;
  totalSec: number;
  targetLabel: string;
  onProgress: (info: ExportProgress) => void;
  signal: AbortSignal;
}): Promise<JobSnapshot> {
  const { jobId, initialWidth, initialHeight, totalSec, targetLabel, onProgress, signal } =
    options;

  let latestWidth = initialWidth;
  let latestHeight = initialHeight;

  const reportPct = (rawPct: number) => {
    const pct = Math.max(0, Math.min(99, rawPct || 0));
    onProgress({
      progress: 30 + pct * 0.65,
      elapsedSec: (totalSec * pct) / 100,
      totalSec,
      stage: `Enhancing ${targetLabel} (${pct}%)...`,
    });
  };

  // Phase 1: Single persistent SSE connection with 4.5s initial / 6s stall watchdog
  if (typeof EventSource !== "undefined") {
    const sseResult = await new Promise<JobSnapshot | null>((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException("Export cancelled by user", "AbortError"));
        return;
      }

      const es = new EventSource(`/api/export-job/${jobId}/events`);
      let settled = false;
      let stallTimer = 0;

      const cleanup = () => {
        window.clearTimeout(stallTimer);
        signal.removeEventListener("abort", onAbort);
        es.close();
      };

      const resetWatchdog = (ms: number) => {
        window.clearTimeout(stallTimer);
        stallTimer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          // Proxy buffered or stalled SSE — switch immediately to resilient status polling
          resolve(null);
        }, ms);
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new DOMException("Export cancelled by user", "AbortError"));
      };
      signal.addEventListener("abort", onAbort, { once: true });

      resetWatchdog(4500);

      es.onmessage = (ev) => {
        if (settled) return;
        resetWatchdog(6000);
        try {
          const data = JSON.parse(ev.data) as JobSnapshot;
          if (data.width) latestWidth = data.width;
          if (data.height) latestHeight = data.height;

          if (data.status === "error") {
            settled = true;
            cleanup();
            reject(new Error(data.error || "Video enhancement failed."));
            return;
          }
          if (data.status === "done") {
            settled = true;
            cleanup();
            resolve(data);
            return;
          }
          reportPct(data.progress);
        } catch {
          // ignore malformed heartbeat frame
        }
      };

      es.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        // Do NOT treat SSE close/proxy timeout as fatal — seamlessly resume via gentle polling
        resolve(null);
      };
    });

    if (sseResult) {
      return sseResult;
    }
  }

  // Phase 2: Resilient gentle polling fallback (never crashes on 429 / 502 / 503 / network blip)
  let pollIntervalMs = 2000;
  let notFoundStreak = 0;

  while (true) {
    try {
      const resp = await fetchWithTimeout(`/api/export-job/${jobId}/status`, {}, 12_000, signal);

      if (resp.status === 429 || resp.status === 502 || resp.status === 503 || resp.status === 504) {
        pollIntervalMs = Math.min(15000, Math.max(parseRetryAfterMs(resp, 2), pollIntervalMs * 1.5));
        continue;
      }

      if (resp.status === 404) {
        notFoundStreak++;
        if (notFoundStreak >= 4) {
          throw new Error("Export job expired or was interrupted on the server.");
        }
        pollIntervalMs = 4000;
        continue;
      }

      if (!resp.ok) {
        throw new Error(await parseErrorMessage(resp, "Lost track of export job"));
      }

      notFoundStreak = 0;
      pollIntervalMs = 3000;

      const st = (await resp.json()) as JobSnapshot;
      if (st.width) latestWidth = st.width;
      if (st.height) latestHeight = st.height;

      if (st.status === "error") {
        throw new Error(st.error || "Video enhancement failed.");
      }
      if (st.status === "done") {
        return {
          ...st,
          width: latestWidth,
          height: latestHeight,
        };
      }
      reportPct(st.progress);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      const msg = err instanceof Error ? err.message : "";
      if (
        msg.includes("enhancement failed") ||
        msg.includes("expired") ||
        msg.includes("Enhancement failed") ||
        msg.includes("Video engine")
      ) {
        throw err;
      }
      // Transient network interruption (e.g., phone screen sleep/wake) — back off and keep tracking
      pollIntervalMs = Math.min(12000, pollIntervalMs + 1500);
    }

    await sleepWithAbort(pollIntervalMs, signal);
  }
}

async function downloadBlobInChunks(
  jobId: string,
  totalBytes: number,
  totalSec: number,
  onProgress: (info: ExportProgress) => void,
  signal: AbortSignal,
): Promise<Blob> {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
    throw new Error("Enhanced video download was empty.");
  }

  let chunkSize = 4 * 1024 * 1024; // 4 MB avoids proxy limits while keeping transfer fast
  let offset = 0;
  const parts: Blob[] = [];
  const totalMb = Math.max(1, Math.round(totalBytes / (1024 * 1024)));

  while (offset < totalBytes) {
    if (signal.aborted) {
      throw new DOMException("Export cancelled by user", "AbortError");
    }

    let fetched = false;
    let attempt = 0;
    let lastErr: Error | null = null;

    while (attempt < 6 && !fetched) {
      attempt++;
      const length = Math.min(chunkSize, totalBytes - offset);
      const pct = 95 + (4 * offset) / totalBytes;
      const doneMb = Math.round(offset / (1024 * 1024));
      onProgress({
        progress: pct,
        elapsedSec: totalSec,
        totalSec,
        stage:
          totalBytes > 6 * 1024 * 1024
            ? `Downloading MP4 (${doneMb} / ${totalMb} MB)...`
            : "Preparing MP4 download...",
      });

      try {
        const resp = await fetchWithTimeout(
          `/api/export-job/${jobId}/chunk?offset=${offset}&length=${length}`,
          {},
          35_000,
          signal,
        );

        if (resp.ok) {
          const partBlob = await resp.blob();
          if (partBlob.size === 0) {
            throw new Error("Received empty MP4 chunk.");
          }
          parts.push(partBlob);
          offset += partBlob.size;
          fetched = true;
          lastErr = null;
          break;
        }

        if ((resp.status === 500 || resp.status === 413) && chunkSize > 1024 * 1024) {
          chunkSize = Math.max(1024 * 1024, Math.floor(chunkSize / 2));
          attempt--;
          continue;
        }

        const errMsg = await parseErrorMessage(resp, "Could not download enhanced MP4");
        if (
          resp.status === 429 ||
          resp.status === 408 ||
          resp.status === 500 ||
          resp.status === 502 ||
          resp.status === 503 ||
          resp.status === 504
        ) {
          lastErr = new Error(errMsg);
          if (attempt < 6) {
            await sleepWithAbort(parseRetryAfterMs(resp, attempt), signal);
          }
          continue;
        }

        throw new Error(errMsg);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") throw err;
        lastErr = err instanceof Error ? err : new Error("Download interrupted");
        if (lastErr.message.includes("(HTTP 404") || lastErr.message.includes("(HTTP 400")) {
          throw lastErr;
        }
        if (chunkSize > 1024 * 1024) {
          chunkSize = Math.max(1024 * 1024, Math.floor(chunkSize / 2));
        }
        if (attempt < 6) {
          await sleepWithAbort(1200 * attempt, signal);
        }
      }
    }

    if (!fetched) {
      throw lastErr ?? new Error("Could not download enhanced MP4.");
    }
  }

  const finalBlob = new Blob(parts, { type: "video/mp4" });
  if (finalBlob.size === 0) {
    throw new Error("Enhanced video download was empty.");
  }
  return finalBlob;
}

/**
 * FAST SINGLE-PASS DIRECT EXPORT for uploaded videos:
 * Supports 13+ minute clips (up to 2 GB) via 4 MB retry-safe chunk upload & download,
 * SSE live progress (zero HTTP 429s), and single-pass Lanczos + CAS sharpening with lossless audio copy.
 */
async function exportUploadedVideoDirect(options: {
  source: MediaSource;
  targetKey: ResolutionKey;
  params: EnhancementParams;
  onProgress: (info: ExportProgress) => void;
  signal: AbortSignal;
}): Promise<ExportResult> {
  const { source, targetKey, params, onProgress, signal } = options;
  const totalSec = Math.max(0.5, source.durationSec || 5);
  const jobId = generateJobId();

  const onAbort = () => {
    fetch(`/api/export-job/${jobId}`, { method: "DELETE" }).catch(() => {});
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    let sourceBlob: Blob | null = source.file ?? null;
    if (!sourceBlob) {
      const resp = await fetch(source.url, { signal });
      if (!resp.ok) {
        throw new Error("Could not read source video file for export.");
      }
      sourceBlob = await resp.blob();
    }
    if (!sourceBlob || sourceBlob.size === 0) {
      throw new Error("Source video file is empty.");
    }

    // Step 1: Single chunked upload of the original video (0% -> 28%)
    await uploadBlobInChunks(
      `/api/export-job/${jobId}/source`,
      sourceBlob,
      "Uploading video",
      totalSec,
      2,
      28,
      onProgress,
      signal,
    );

    if (signal.aborted) {
      throw new DOMException("Export cancelled by user", "AbortError");
    }

    // Step 2: Start single-pass enhancement job
    onProgress({
      progress: 30,
      elapsedSec: 0,
      totalSec,
      stage: `Starting ${RESOLUTION_SPECS[targetKey].shortLabel} enhancement...`,
    });

    const startResp = await fetchWithTimeout(
      `/api/export-job/${jobId}/enhance`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetKey, params, durationSec: source.durationSec }),
      },
      25_000,
      signal,
    );
    if (!startResp.ok) {
      throw new Error(await parseErrorMessage(startResp, "Could not start enhancement"));
    }

    const startMeta = (await startResp.json()) as {
      width: number;
      height: number;
      durationSec?: number;
    };

    const effectiveTotalSec = startMeta.durationSec || totalSec;

    // Step 3: Stream live progress via SSE (or resilient polling fallback)
    const doneSnapshot = await waitForJobCompletion({
      jobId,
      initialWidth: startMeta.width,
      initialHeight: startMeta.height,
      totalSec: effectiveTotalSec,
      targetLabel: RESOLUTION_SPECS[targetKey].shortLabel,
      onProgress,
      signal,
    });

    const finalWidth = doneSnapshot.width || startMeta.width;
    const finalHeight = doneSnapshot.height || startMeta.height;
    const downloadFileName = `${source.name.replace(/\.[^.]+$/, "")}-${finalHeight}p.mp4`;
    const serverDownloadUrl = `/api/export-job/${jobId}/download?name=${encodeURIComponent(downloadFileName)}`;

    // Step 4: Download in retry-safe 4 MB chunks (bypasses Cloud Run's 32 MB single-response limit)
    // Keeping parts as Blob slices stores data off the JS heap so mobile/desktop handle large files smoothly.
    const MAX_CHUNKED_BLOB_BYTES = 500 * 1024 * 1024;
    if (doneSnapshot.size > MAX_CHUNKED_BLOB_BYTES) {
      onProgress({
        progress: 100,
        elapsedSec: effectiveTotalSec,
        totalSec: effectiveTotalSec,
        stage: "Done",
      });
      return {
        url: serverDownloadUrl,
        serverJobId: jobId,
        mimeType: "video/mp4",
        extension: "mp4",
        width: finalWidth,
        height: finalHeight,
        sizeBytes: doneSnapshot.size,
        cappedForDevice: false,
      };
    }

    const finalBlob = await downloadBlobInChunks(
      jobId,
      doneSnapshot.size,
      effectiveTotalSec,
      onProgress,
      signal,
    );

    // Free temp file on server since it's now safely in browser Blob URL
    fetch(`/api/export-job/${jobId}`, { method: "DELETE" }).catch(() => {});

    onProgress({
      progress: 100,
      elapsedSec: effectiveTotalSec,
      totalSec: effectiveTotalSec,
      stage: "Done",
    });

    return {
      blob: finalBlob,
      url: URL.createObjectURL(finalBlob),
      mimeType: "video/mp4",
      extension: "mp4",
      width: finalWidth,
      height: finalHeight,
      sizeBytes: finalBlob.size,
      cappedForDevice: false,
    };
  } catch (err) {
    fetch(`/api/export-job/${jobId}`, { method: "DELETE" }).catch(() => {});
    throw err;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Exports a real-time GPU-enhanced sample clip (used only for built-in demo scenes).
 */
async function exportSampleClip(options: {
  source: MediaSource;
  targetKey: ResolutionKey;
  params: EnhancementParams;
  simulateNoise: boolean;
  onProgress: (info: ExportProgress) => void;
  signal: AbortSignal;
}): Promise<ExportResult> {
  const { source, targetKey, params, simulateNoise, onProgress, signal } = options;

  if (
    typeof MediaRecorder === "undefined" ||
    typeof HTMLCanvasElement === "undefined" ||
    typeof HTMLCanvasElement.prototype.captureStream !== "function"
  ) {
    throw new Error(
      "Video export for built-in sample clips requires Chrome, Safari 16+, or Firefox. Upload your own video or use Save Frame.",
    );
  }

  const mobile = isMobileOrLowMemoryDevice();
  const desired = computeTargetDimensions(source.width, source.height, targetKey);
  const maxW = mobile ? 1280 : desired.width;
  const maxH = mobile ? 720 : desired.height;
  const scale = Math.min(1, maxW / desired.width, maxH / desired.height);
  const width = Math.max(2, Math.round((desired.width * scale) / 2) * 2);
  const height = Math.max(2, Math.round((desired.height * scale) / 2) * 2);
  const bitrateBps = mobile ? 8_000_000 : targetKey === "4k" ? 24_000_000 : 14_000_000;
  const fps = 24;
  const cappedForDevice = scale < 0.98;

  const offCanvas = document.createElement("canvas");
  offCanvas.width = width;
  offCanvas.height = height;

  const processor = new WebGLVideoProcessor(offCanvas);
  const totalSec = Math.min(source.durationSec, mobile ? 4 : 6);
  const sampleGen = new SampleFrameGenerator(mobile ? 640 : 854, mobile ? 360 : 480);
  let canvasStream: MediaStream | null = null;

  try {
    if (!source.sample) {
      throw new Error("Sample clip metadata is missing.");
    }
    await sampleGen.load(source.sample);
    canvasStream = offCanvas.captureStream(fps);

    const { mimeType, extension } = chooseSupportedMimeType();
    const recorderOptions: MediaRecorderOptions = { videoBitsPerSecond: bitrateBps };
    if (mimeType) recorderOptions.mimeType = mimeType;

    const recorder = new MediaRecorder(canvasStream, recorderOptions);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    const recordedPromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: mimeType || recorder.mimeType || "video/webm" }));
      };
      recorder.onerror = () => reject(new Error("Video encoder error. Try a lower resolution."));
    });

    const handleAbort = () => {
      if (recorder.state !== "inactive") recorder.stop();
    };
    signal.addEventListener("abort", handleAbort, { once: true });

    const noiseAmount = simulateNoise ? source.sample.defaultNoiseAmount : 0;
    const softness = simulateNoise ? source.sample.defaultSoftness : 0;
    const dims = sampleGen.getDimensions();

    const firstFrame = sampleGen.drawFrame(0, noiseAmount, softness);
    processor.render(firstFrame, dims.width, dims.height, params, {
      compareMode: "enhanced",
      splitPos: 0,
      loupeCenter: { x: 0.5, y: 0.5 },
      loupeActive: false,
      timeSec: 0,
      resetTemporal: true,
    });

    recorder.start(500);
    const startWall = performance.now();
    const minFrameMs = 1000 / fps;
    let lastDraw = 0;

    await new Promise<void>((resolve) => {
      let rafId = 0;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        cancelAnimationFrame(rafId);
        window.clearInterval(fallbackTimer);
        resolve();
      };
      const tick = (now: number) => {
        if (done) return;
        if (signal.aborted) {
          finish();
          return;
        }
        const elapsed = (performance.now() - startWall) / 1000;
        if (elapsed >= totalSec) {
          finish();
          return;
        }
        if (now - lastDraw >= minFrameMs - 2) {
          lastDraw = now;
          const frameCanvas = sampleGen.drawFrame(elapsed, noiseAmount, softness);
          processor.render(frameCanvas, dims.width, dims.height, params, {
            compareMode: "enhanced",
            splitPos: 0,
            loupeCenter: { x: 0.5, y: 0.5 },
            loupeActive: false,
            timeSec: elapsed,
          });
          onProgress({
            progress: Math.min(92, (elapsed / totalSec) * 92),
            elapsedSec: elapsed,
            totalSec,
            stage: "Rendering enhanced sample...",
          });
        }
      };
      const step = (now: number) => {
        tick(now);
        if (!done) rafId = requestAnimationFrame(step);
      };
      // Fallback interval keeps sample render moving if requestAnimationFrame is throttled in background/iframe
      const fallbackTimer = window.setInterval(() => tick(performance.now()), minFrameMs);
      rafId = requestAnimationFrame(step);
    });

    signal.removeEventListener("abort", handleAbort);
    if (signal.aborted) {
      throw new DOMException("Export cancelled by user", "AbortError");
    }
    if (recorder.state !== "inactive") recorder.stop();

    let finalBlob = await Promise.race([
      recordedPromise,
      new Promise<Blob>((_, reject) =>
        window.setTimeout(
          () => reject(new Error("Browser recorder timed out. Upload your own video for reliable server export.")),
          8000,
        ),
      ),
    ]);
    if (finalBlob.size === 0) {
      throw new Error("Encoded video was empty. Please try again.");
    }

    let finalMime = finalBlob.type || mimeType || "video/webm";
    let finalExt = extension;

    if (finalExt !== "mp4" && !finalMime.includes("mp4")) {
      onProgress({
        progress: 96,
        elapsedSec: totalSec,
        totalSec,
        stage: "Converting to universal MP4...",
      });
      const convertResp = await fetch("/api/convert-mp4", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: finalBlob,
        signal,
      });
      if (!convertResp.ok) {
        throw new Error(await parseErrorMessage(convertResp, "Could not convert sample to MP4"));
      }
      const mp4Blob = await convertResp.blob();
      if (mp4Blob.size > 0) {
        finalBlob = mp4Blob;
        finalMime = "video/mp4";
        finalExt = "mp4";
      }
    }

    onProgress({ progress: 100, elapsedSec: totalSec, totalSec, stage: "Done" });
    return {
      blob: finalBlob,
      url: URL.createObjectURL(finalBlob),
      mimeType: finalMime,
      extension: finalExt,
      width,
      height,
      sizeBytes: finalBlob.size,
      cappedForDevice,
    };
  } finally {
    canvasStream?.getTracks().forEach((t) => t.stop());
    processor.dispose();
    offCanvas.width = 0;
    offCanvas.height = 0;
  }
}

export async function exportEnhancedVideo(options: {
  source: MediaSource;
  targetKey: ResolutionKey;
  params: EnhancementParams;
  simulateNoise: boolean;
  onProgress: (info: ExportProgress) => void;
  signal: AbortSignal;
}): Promise<ExportResult> {
  if (options.source.kind === "video") {
    return exportUploadedVideoDirect(options);
  }
  return exportSampleClip(options);
}
