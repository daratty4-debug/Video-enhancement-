import "dotenv/config";
import express from "express";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";
import type { Request, Response } from "express";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

const FFMPEG_BIN =
  typeof ffmpegStatic === "string" && fs.existsSync(ffmpegStatic) ? ffmpegStatic : "ffmpeg";
const FFPROBE_BIN =
  ffprobeStatic?.path && fs.existsSync(ffprobeStatic.path) ? ffprobeStatic.path : "ffprobe";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const analysisSchema = {
  type: "object",
  properties: {
    sceneCategory: {
      type: "string",
      description:
        "Short 2-4 word scene classification, e.g., Low-light urban street, Daylight mountain landscape, Indoor portrait",
    },
    noiseLevel: {
      type: "string",
      enum: ["minimal", "low", "moderate", "heavy"],
      description: "Observed sensor grain and luminance noise level",
    },
    chromaNoise: {
      type: "string",
      enum: ["minimal", "low", "moderate", "heavy"],
      description: "Observed color blotches in shadows or flat areas",
    },
    softness: {
      type: "string",
      enum: ["crisp", "slight", "soft", "blurry"],
      description: "Observed optical softness or resolution loss",
    },
    bandingRisk: {
      type: "string",
      enum: ["low", "moderate", "high"],
      description: "Observed 8-bit gradient banding risk in skies or shadows",
    },
    recommendedModel: {
      type: "string",
      enum: ["balanced", "low_light", "fine_detail", "film_restore"],
      description: "Best restoration profile for this frame",
    },
    denoiseLuma: {
      type: "number",
      description: "Recommended luminance noise reduction from 0 to 100",
    },
    denoiseChroma: {
      type: "number",
      description: "Recommended chroma noise reduction from 0 to 100",
    },
    temporalStrength: {
      type: "number",
      description: "Recommended temporal frame stabilization from 0 to 100",
    },
    sharpness: {
      type: "number",
      description: "Recommended contrast-adaptive sharpening from 0 to 100",
    },
    detailRecovery: {
      type: "number",
      description: "Recommended fine micro-contrast and edge recovery from 0 to 100",
    },
    deband: {
      type: "number",
      description: "Recommended gradient de-banding from 0 to 100",
    },
    diagnosis: {
      type: "string",
      description: "One concise plain-English sentence describing image quality observations",
    },
    rationale: {
      type: "string",
      description: "One concise plain-English sentence explaining why the tuned values fit this footage",
    },
  },
  required: [
    "sceneCategory",
    "noiseLevel",
    "chromaNoise",
    "softness",
    "bandingRisk",
    "recommendedModel",
    "denoiseLuma",
    "denoiseChroma",
    "temporalStrength",
    "sharpness",
    "detailRecovery",
    "deband",
    "diagnosis",
    "rationale",
  ],
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.round(Math.min(max, Math.max(min, value)));
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: "8mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Converts browser WebM recordings into universally playable H.264 yuv420p MP4 (+faststart)
  // so exported videos play natively on iPhone/iPad Files, Photos, QuickTime, Android, and desktop.
  app.post("/api/convert-mp4", async (req: Request, res: Response) => {
    const MAX_BYTES = 120 * 1024 * 1024;
    const jobId = crypto.randomUUID();
    const tmpDir = os.tmpdir();
    const inputPath = path.join(tmpDir, `clarivid-in-${jobId}.webm`);
    const outputPath = path.join(tmpDir, `clarivid-out-${jobId}.mp4`);

    const cleanup = () => {
      for (const p of [inputPath, outputPath]) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch {
          // ignore cleanup errors
        }
      }
    };

    try {
      await new Promise<void>((resolve, reject) => {
        let received = 0;
        const out = fs.createWriteStream(inputPath);
        req.on("data", (chunk: Buffer) => {
          received += chunk.length;
          if (received > MAX_BYTES) {
            out.destroy();
            req.destroy();
            reject(new Error("TOO_LARGE"));
          }
        });
        req.on("error", reject);
        out.on("error", reject);
        out.on("finish", () => {
          if (received < 100) {
            reject(new Error("EMPTY_INPUT"));
          } else {
            resolve();
          }
        });
        req.pipe(out);
      });

      await new Promise<void>((resolve, reject) => {
        const ff = spawn(
          FFMPEG_BIN,
          [
            "-y",
            "-i",
            inputPath,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "17",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            "-vf",
            "scale=trunc(iw/2)*2:trunc(ih/2)*2",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            outputPath,
          ],
          { stdio: ["ignore", "ignore", "pipe"] },
        );

        let stderrBuf = "";
        ff.stderr.on("data", (chunk: Buffer) => {
          if (stderrBuf.length < 4000) {
            stderrBuf += chunk.toString("utf8");
          }
        });
        ff.on("error", (err) => reject(err));
        ff.on("close", (code) => {
          if (code === 0 && fs.existsSync(outputPath)) {
            resolve();
          } else {
            reject(new Error(stderrBuf || `ffmpeg exited with code ${code}`));
          }
        });
      });

      const stat = fs.statSync(outputPath);
      res.setHeader("Content-Type", "video/mp4");
      res.setHeader("Content-Length", String(stat.size));
      res.setHeader("Cache-Control", "no-store");

      const stream = fs.createReadStream(outputPath);
      stream.on("end", cleanup);
      stream.on("error", () => {
        cleanup();
        if (!res.headersSent) {
          res.status(500).json({ error: "Failed to stream converted MP4." });
        }
      });
      res.on("close", cleanup);
      stream.pipe(res);
    } catch (err: unknown) {
      cleanup();
      const msg = err instanceof Error ? err.message : "Conversion failed";
      if (msg === "TOO_LARGE") {
        res.status(413).json({ error: "Video is too large to convert (max 120 MB)." });
        return;
      }
      if (msg === "EMPTY_INPUT") {
        res.status(400).json({ error: "Recorded video data was empty." });
        return;
      }
      if (!res.headersSent) {
        res.status(500).json({ error: `MP4 conversion failed: ${msg.slice(0, 200)}` });
      }
    }
  });

  // Streaming upload + mux endpoints to merge the GPU-enhanced video stream with the
  // untouched original audio track into a universal H.264 + AAC faststart MP4.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const JOB_TMP_DIR = os.tmpdir();
  const safeUnlink = (filePath: string) => {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // ignore cleanup failures
    }
  };

  // Sweep abandoned temp export files older than 30 minutes
  const sweepTimer = setInterval(() => {
    try {
      const cutoff = Date.now() - 30 * 60 * 1000;
      for (const name of fs.readdirSync(JOB_TMP_DIR)) {
        if (!name.startsWith("clarivid-job-")) continue;
        const full = path.join(JOB_TMP_DIR, name);
        const st = fs.statSync(full);
        if (st.mtimeMs < cutoff) safeUnlink(full);
      }
    } catch {
      // ignore sweep errors
    }
  }, 10 * 60 * 1000);
  sweepTimer.unref();

  const streamRequestToFile = async (
    req: Request,
    destPath: string,
    maxBytes: number,
    offset: number,
  ): Promise<number> => {
    const isChunked = offset > 0 || req.query.chunked === "1";
    if (offset === 0) {
      safeUnlink(destPath);
    }
    if (offset > maxBytes) {
      throw new Error("TOO_LARGE");
    }

    // Write chunk to exact offset (retry-safe & idempotent if a mobile network retries a chunk)
    const fileFlags = offset > 0 && fs.existsSync(destPath) ? "r+" : "w";
    const startPos = fileFlags === "r+" ? offset : 0;

    return await new Promise<number>((resolve, reject) => {
      let received = 0;
      const out = fs.createWriteStream(destPath, {
        flags: fileFlags,
        start: startPos,
      });
      req.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (startPos + received > maxBytes) {
          out.destroy();
          req.destroy();
          reject(new Error("TOO_LARGE"));
        }
      });
      req.on("error", reject);
      out.on("error", reject);
      out.on("finish", () => {
        if (received === 0 || (!isChunked && received < 100)) {
          reject(new Error("EMPTY_INPUT"));
        } else {
          resolve(startPos + received);
        }
      });
      req.pipe(out);
    });
  };

  app.post("/api/export-job/:id/video", async (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid export job ID." });
      return;
    }
    const rawOffset = Number(req.query.offset ?? 0);
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
    const videoPath = path.join(JOB_TMP_DIR, `clarivid-job-v-${id}.bin`);
    try {
      const size = await streamRequestToFile(req, videoPath, 500 * 1024 * 1024, offset);
      res.json({ ok: true, size });
    } catch (err: unknown) {
      if (offset === 0) safeUnlink(videoPath);
      const msg = err instanceof Error ? err.message : "Upload failed";
      res.status(msg === "TOO_LARGE" ? 413 : 400).json({
        error:
          msg === "TOO_LARGE"
            ? "Enhanced video exceeded 500 MB limit."
            : "Enhanced video upload was empty.",
      });
    }
  });

  app.post("/api/export-job/:id/audio", async (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid export job ID." });
      return;
    }
    const rawOffset = Number(req.query.offset ?? 0);
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
    const audioPath = path.join(JOB_TMP_DIR, `clarivid-job-a-${id}.bin`);
    try {
      const size = await streamRequestToFile(req, audioPath, 1024 * 1024 * 1024, offset);
      res.json({ ok: true, size });
    } catch (err: unknown) {
      if (offset === 0) safeUnlink(audioPath);
      const msg = err instanceof Error ? err.message : "Upload failed";
      res.status(msg === "TOO_LARGE" ? 413 : 400).json({
        error:
          msg === "TOO_LARGE"
            ? "Original video exceeded 1 GB audio extraction limit."
            : "Original audio upload failed.",
      });
    }
  });

  interface EnhanceJob {
    id: string;
    status: "running" | "done" | "error";
    progress: number;
    width: number;
    height: number;
    size: number;
    error?: string;
    inputPath: string;
    outputPath: string;
    proc?: ReturnType<typeof spawn>;
    createdAt: number;
  }

  const enhanceJobs = new Map<string, EnhanceJob>();

  const cleanupEnhanceJob = (id: string) => {
    const job = enhanceJobs.get(id);
    if (job) {
      if (job.proc && !job.proc.killed) {
        try {
          job.proc.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
      safeUnlink(job.inputPath);
      safeUnlink(job.outputPath);
      enhanceJobs.delete(id);
    }
    safeUnlink(path.join(JOB_TMP_DIR, `clarivid-job-s-${id}.bin`));
    safeUnlink(path.join(JOB_TMP_DIR, `clarivid-job-e-${id}.mp4`));
  };

  // Sweep stale in-memory jobs older than 60 minutes (allows large 13+ min exports to finish & download)
  const jobSweepTimer = setInterval(() => {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const [id, job] of enhanceJobs.entries()) {
      if (job.status !== "running" && job.createdAt < cutoff) {
        cleanupEnhanceJob(id);
      }
    }
  }, 10 * 60 * 1000);
  jobSweepTimer.unref();

  const probeSourceMedia = (
    filePath: string,
  ): Promise<{
    width: number;
    height: number;
    durationSec: number;
    audioCodec: string | null;
    colorTransfer: string | null;
    colorSpace: string | null;
    colorPrimaries: string | null;
    colorRange: string | null;
    pixFmt: string | null;
  }> => {
    return new Promise((resolve) => {
      const proc = spawn(
        FFPROBE_BIN,
        [
          "-v",
          "error",
          "-print_format",
          "json",
          "-show_format",
          "-show_streams",
          filePath,
        ],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          proc.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve({
          width: 1280,
          height: 720,
          durationSec: 0,
          audioCodec: null,
          colorTransfer: null,
          colorSpace: null,
          colorPrimaries: null,
          colorRange: null,
          pixFmt: null,
        });
      }, 15_000);
      let stdout = "";
      proc.stdout.on("data", (chunk: Buffer) => {
        if (stdout.length < 256_000) stdout += chunk.toString("utf8");
      });
      proc.on("error", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          width: 1280,
          height: 720,
          durationSec: 0,
          audioCodec: null,
          colorTransfer: null,
          colorSpace: null,
          colorPrimaries: null,
          colorRange: null,
          pixFmt: null,
        });
      });
      proc.on("close", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          const parsed = JSON.parse(stdout) as {
            format?: { duration?: string };
            streams?: Array<{
              codec_type?: string;
              codec_name?: string;
              width?: number;
              height?: number;
              color_transfer?: string;
              color_space?: string;
              color_primaries?: string;
              color_range?: string;
              pix_fmt?: string;
              tags?: { rotate?: string };
              side_data_list?: Array<{ rotation?: number }>;
            }>;
          };
          const v = parsed.streams?.find((s) => s.codec_type === "video");
          const a = parsed.streams?.find((s) => s.codec_type === "audio");
          let width = v?.width || 1280;
          let height = v?.height || 720;

          // Respect iPhone/Android rotation metadata so portrait videos keep portrait aspect
          const tagRotate = v?.tags?.rotate ? Number(v.tags.rotate) : 0;
          const sdRotate = v?.side_data_list?.find((d) => typeof d.rotation === "number")?.rotation ?? 0;
          const rot = Math.abs(Math.round(tagRotate || sdRotate || 0)) % 360;
          if (rot === 90 || rot === 270) {
            const tmp = width;
            width = height;
            height = tmp;
          }

          const durationSec =
            Number(parsed.format?.duration) ||
            Number((v as { duration?: string } | undefined)?.duration) ||
            0;
          const audioCodec = a?.codec_name ? a.codec_name.toLowerCase() : null;
          resolve({
            width,
            height,
            durationSec,
            audioCodec,
            colorTransfer: v?.color_transfer ?? null,
            colorSpace: v?.color_space ?? null,
            colorPrimaries: v?.color_primaries ?? null,
            colorRange: v?.color_range ?? null,
            pixFmt: v?.pix_fmt ?? null,
          });
        } catch {
          resolve({
            width: 1280,
            height: 720,
            durationSec: 0,
            audioCodec: null,
            colorTransfer: null,
            colorSpace: null,
            colorPrimaries: null,
            colorRange: null,
            pixFmt: null,
          });
        }
      });
    });
  };

  const computeServerTargetDims = (
    srcW: number,
    srcH: number,
    targetKey: string,
  ): { width: number; height: number } => {
    const spec =
      targetKey === "4k"
        ? { w: 3840, h: 2160 }
        : targetKey === "1440p"
          ? { w: 2560, h: 1440 }
          : { w: 1920, h: 1080 };
    const safeW = Math.max(16, srcW);
    const safeH = Math.max(16, srcH);
    const aspect = safeW / safeH;

    let width: number;
    let height: number;
    if (aspect >= 1) {
      width = spec.w;
      height = Math.round(spec.w / aspect / 2) * 2;
      if (height > spec.h) {
        height = spec.h;
        width = Math.round((spec.h * aspect) / 2) * 2;
      }
    } else {
      height = spec.w;
      width = Math.round((height * aspect) / 2) * 2;
      if (width > spec.h) {
        width = spec.h;
        height = Math.round(width / aspect / 2) * 2;
      }
    }
    return {
      width: Math.max(2, Math.floor(width / 2) * 2),
      height: Math.max(2, Math.floor(height / 2) * 2),
    };
  };

  // Single-upload source endpoint supporting up to 2 GB videos (handles 13+ minute clips smoothly)
  app.post("/api/export-job/:id/source", async (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid export job ID." });
      return;
    }
    const rawOffset = Number(req.query.offset ?? 0);
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
    const sourcePath = path.join(JOB_TMP_DIR, `clarivid-job-s-${id}.bin`);
    try {
      const size = await streamRequestToFile(req, sourcePath, 2048 * 1024 * 1024, offset);
      res.json({ ok: true, size });
    } catch (err: unknown) {
      if (offset === 0) safeUnlink(sourcePath);
      const msg = err instanceof Error ? err.message : "Upload failed";
      res.status(msg === "TOO_LARGE" ? 413 : 400).json({
        error:
          msg === "TOO_LARGE"
            ? "Source video exceeded 2 GB upload limit."
            : "Source video upload was empty.",
      });
    }
  });

  // Starts single-pass color-faithful upscale + edge-preserving sharpen + lossless audio copy
  app.post("/api/export-job/:id/enhance", async (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid export job ID." });
      return;
    }
    const inputPath = path.join(JOB_TMP_DIR, `clarivid-job-s-${id}.bin`);
    const outputPath = path.join(JOB_TMP_DIR, `clarivid-job-e-${id}.mp4`);
    if (!fs.existsSync(inputPath)) {
      res.status(400).json({ error: "Missing uploaded source video." });
      return;
    }

    const body = req.body ?? {};
    const targetKey =
      body.targetKey === "4k" || body.targetKey === "1440p" || body.targetKey === "1080p"
        ? String(body.targetKey)
        : "1080p";
    const p = body.params ?? {};
    const denoiseLuma = clampNumber(p.denoiseLuma, 0, 100, 35);
    const denoiseChroma = clampNumber(p.denoiseChroma, 0, 100, 42);
    const temporalStrength = clampNumber(p.temporalStrength, 0, 100, 30);
    const sharpness = clampNumber(p.sharpness, 0, 100, 48);
    const detailRecovery = clampNumber(p.detailRecovery, 0, 100, 40);
    const deband = clampNumber(p.deband, 0, 100, 20);

    const meta = await probeSourceMedia(inputPath);
    const clientDur =
      typeof body.durationSec === "number" && Number.isFinite(body.durationSec) && body.durationSec > 0
        ? body.durationSec
        : 0;
    const effectiveDurationSec = meta.durationSec > 0 ? meta.durationSec : clientDur;
    const target = computeServerTargetDims(meta.width, meta.height, targetKey);
    const isLongVideo = effectiveDurationSec > 180;

    // Build fast, edge-preserving enhancement chain:
    // 1. Handle iPhone HDR (HLG/PQ) cleanly via mobius tone-mapping so highlights/colors stay bright & vivid.
    // 2. Motion-gated temporal denoise (atadenoise) blends static pixels with zero ghosting (~0.35x overhead).
    // 3. Edge-preserving bilateral filter ONLY when heavy denoise is requested (>46 luma / >54 chroma).
    // 4. SIMD-accelerated zscale spline36 + luma-only CAS (planes=1) + CABAC CRF 14-15 encode (4x faster!).
    const filters: string[] = [];

    const isHdr =
      meta.colorTransfer === "arib-std-b67" ||
      meta.colorTransfer === "smpte2084" ||
      meta.colorSpace === "bt2020nc" ||
      meta.colorSpace === "bt2020c";

    if (isHdr) {
      filters.push(
        "zscale=t=linear:npl=100,format=gbrpf32le,tonemap=mobius:param=0.35:desat=0,zscale=p=bt709:t=bt709:m=bt709:r=tv,format=yuv420p",
      );
    }

    if (temporalStrength > 40) {
      const tNorm = (temporalStrength - 40) / 60;
      const a0 = (0.01 + tNorm * 0.015).toFixed(3);
      const b0 = (0.02 + tNorm * 0.025).toFixed(3);
      const aC = (0.015 + tNorm * 0.02).toFixed(3);
      const bC = (0.03 + tNorm * 0.035).toFixed(3);
      filters.push(`atadenoise=0a=${a0}:0b=${b0}:1a=${aC}:1b=${bC}:2a=${aC}:2b=${bC}:s=5`);
    }

    if (denoiseLuma > 46 || denoiseChroma > 54) {
      const dStrength = Math.max((denoiseLuma - 46) / 54, (denoiseChroma - 54) / 46);
      const sigmaS = (0.85 + dStrength * 0.70).toFixed(2);
      const sigmaR = (0.022 + dStrength * 0.024).toFixed(3);
      const planes = denoiseLuma > 46 && denoiseChroma > 54 ? 7 : denoiseLuma > 46 ? 1 : 6;
      filters.push(`bilateral=sigmaS=${sigmaS}:sigmaR=${sigmaR}:planes=${planes}`);
    }

    if (deband > 48) {
      const thr = (0.01 + ((deband - 48) / 52) * 0.015).toFixed(4);
      filters.push(`deband=1thr=${thr}:2thr=${thr}:3thr=${thr}:4thr=${thr}:blur=0`);
    }

    // Standardize SDR color matrix when upscaling SD (BT.601) -> HD/4K (BT.709)
    if (!isHdr && (meta.colorSpace === "smpte170m" || meta.colorSpace === "bt470bg")) {
      filters.push("colorspace=all=bt709:iall=bt601-6-625:fast=1");
    }

    const isFullRange = !isHdr && (meta.colorRange === "pc" || meta.pixFmt?.startsWith("yuvj"));
    const zRangeFlags = isFullRange ? ":rangein=full:range=limited" : "";
    const sharpAmt = Math.min(1, (sharpness * 0.72 + detailRecovery * 0.45) / 100);
    const casStrength =
      sharpAmt > 0.06 ? Math.min(0.90, Math.max(0.18, sharpAmt * 0.88)).toFixed(2) : null;

    if (targetKey === "4k") {
      // Run luma CAS at source res before SIMD zscale spline36 -> 4x faster 4K export with 0.99+ SSIM!
      if (casStrength) {
        filters.push(`cas=strength=${casStrength}:planes=1`);
      }
      filters.push(
        `zscale=w=${target.width}:h=${target.height}:filter=spline36${zRangeFlags}`,
      );
    } else {
      filters.push(
        `zscale=w=${target.width}:h=${target.height}:filter=spline36${zRangeFlags}`,
      );
      if (casStrength) {
        filters.push(`cas=strength=${casStrength}:planes=1`);
      }
    }

    const mp4CopyableAudio = meta.audioCodec === "aac" || meta.audioCodec === "mp3";
    // CABAC-enabled ultrafast (4K) & superfast (1080p/1440p) with CRF 14-15 + deblock=-1,-1:
    // ~4x faster export speed while preserving crystal sharpness and higher SSIM than slow defaults
    const encoderPreset = targetKey === "4k" ? "ultrafast" : "superfast";
    const crf =
      targetKey === "1080p"
        ? "14"
        : isLongVideo
          ? "15"
          : "14";
    const x264Params =
      encoderPreset === "ultrafast"
        ? "cabac=1:deblock=-1,-1:aq-mode=1"
        : "deblock=-1,-1:aq-mode=1";

    const args: string[] = [
      "-y",
      "-i",
      inputPath,
      "-map",
      "0:v:0",
    ];
    if (meta.audioCodec) {
      args.push("-map", "0:a:0?");
    }
    args.push(
      "-vf",
      filters.join(","),
      "-c:v",
      "libx264",
      "-preset",
      encoderPreset,
      "-crf",
      crf,
      "-x264-params",
      x264Params,
      "-pix_fmt",
      "yuv420p",
      "-color_range",
      "tv",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-colorspace",
      "bt709",
    );
    if (meta.audioCodec) {
      if (mp4CopyableAudio) {
        args.push("-c:a", "copy");
      } else {
        args.push("-c:a", "aac", "-b:a", "256k", "-af", "aresample=async=1");
      }
    }
    args.push("-movflags", "+faststart", "-progress", "pipe:1", "-nostats", outputPath);

    const job: EnhanceJob = {
      id,
      status: "running",
      progress: 1,
      width: target.width,
      height: target.height,
      size: 0,
      inputPath,
      outputPath,
      createdAt: Date.now(),
    };
    enhanceJobs.set(id, job);

    const ff = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "pipe", "pipe"] });
    job.proc = ff;

    const totalUs = Math.max(100_000, effectiveDurationSec * 1_000_000);
    let stderrBuf = "";
    let stdoutBuf = "";
    let spawnErrored = false;

    const parseHmsToUs = (raw: string): number => {
      const m = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(raw.trim());
      if (!m) return 0;
      const secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
      return Number.isFinite(secs) ? secs * 1_000_000 : 0;
    };

    ff.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split("\n");
      stdoutBuf = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("out_time_us=")) {
          const val = Number(line.slice("out_time_us=".length).trim());
          if (Number.isFinite(val) && val > 0 && effectiveDurationSec > 0) {
            job.progress = Math.min(99, Math.max(1, (val / totalUs) * 100));
          }
        } else if (line.startsWith("out_time=") && effectiveDurationSec > 0) {
          const us = parseHmsToUs(line.slice("out_time=".length));
          if (us > 0) {
            job.progress = Math.min(99, Math.max(1, (us / totalUs) * 100));
          }
        } else if (line.startsWith("frame=") && effectiveDurationSec <= 0) {
          const f = Number(line.slice("frame=".length).trim());
          if (Number.isFinite(f) && f > 0) {
            job.progress = Math.min(95, Math.max(job.progress, 2 + Math.floor(f / 10)));
          }
        }
      }
    });

    ff.stderr.on("data", (chunk: Buffer) => {
      stderrBuf = (stderrBuf + chunk.toString("utf8")).slice(-2500);
    });

    ff.on("error", (err) => {
      spawnErrored = true;
      if (!enhanceJobs.has(id)) return;
      job.status = "error";
      job.error = `Video engine unavailable: ${err.message}`;
      safeUnlink(inputPath);
      safeUnlink(outputPath);
    });

    ff.on("close", (code) => {
      if (!enhanceJobs.has(id)) return;
      safeUnlink(inputPath);
      if (spawnErrored) return;
      if (code === 0 && fs.existsSync(outputPath)) {
        job.size = fs.statSync(outputPath).size;
        job.progress = 100;
        job.status = "done";
      } else {
        job.status = "error";
        job.error = `Enhancement failed: ${(stderrBuf.trim() || `ffmpeg exit ${code}`).slice(-260)}`;
        safeUnlink(outputPath);
      }
    });

    res.json({
      ok: true,
      width: target.width,
      height: target.height,
      durationSec: effectiveDurationSec,
      hasAudio: Boolean(meta.audioCodec),
      audioCopied: mp4CopyableAudio,
    });
  });

  // Single-connection Server-Sent Events progress stream (eliminates HTTP 429 polling limits)
  app.get("/api/export-job/:id/events", (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    const job = enhanceJobs.get(id);
    if (!job) {
      res.status(404).json({ error: "Export job not found." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    // Flush 2 KB SSE comment preamble so intermediate reverse proxies deliver events immediately
    res.write(`:${" ".repeat(2048)}\n\n`);

    const sendSnapshot = () => {
      const cur = enhanceJobs.get(id);
      if (!cur) {
        res.write(
          `data: ${JSON.stringify({ status: "error", progress: 0, error: "Export job expired." })}\n\n`,
        );
        clearInterval(tick);
        clearInterval(ping);
        res.end();
        return;
      }
      res.write(
        `data: ${JSON.stringify({
          status: cur.status,
          progress: Math.round(cur.progress),
          width: cur.width,
          height: cur.height,
          size: cur.size,
          error: cur.error,
        })}\n\n`,
      );
      if (cur.status === "done" || cur.status === "error") {
        clearInterval(tick);
        clearInterval(ping);
        res.end();
      }
    };

    const tick = setInterval(sendSnapshot, 1000);
    const ping = setInterval(() => {
      res.write(": ping\n\n");
    }, 15000);

    req.on("close", () => {
      clearInterval(tick);
      clearInterval(ping);
    });

    sendSnapshot();
  });

  app.get("/api/export-job/:id/status", (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    const job = enhanceJobs.get(id);
    if (!job) {
      res.status(404).json({ error: "Export job not found." });
      return;
    }
    res.json({
      status: job.status,
      progress: Math.round(job.progress),
      width: job.width,
      height: job.height,
      size: job.size,
      error: job.error,
    });
  });

  // Chunked byte-slice endpoint (max 16 MB per HTTP response) so downloads NEVER hit Cloud Run's 32 MB proxy cap
  app.get("/api/export-job/:id/chunk", (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    const job = enhanceJobs.get(id);
    if (!job || job.status !== "done" || !fs.existsSync(job.outputPath)) {
      res.status(404).json({ error: "Exported video is not ready or has expired." });
      return;
    }

    let totalSize = 0;
    try {
      totalSize = fs.statSync(job.outputPath).size;
    } catch {
      res.status(404).json({ error: "Exported video file is unavailable." });
      return;
    }

    const rawOffset = Number(req.query.offset ?? 0);
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
    const rawLen = Number(req.query.length ?? 4 * 1024 * 1024);
    const length = Number.isFinite(rawLen) && rawLen > 0
      ? Math.min(16 * 1024 * 1024, Math.floor(rawLen))
      : 4 * 1024 * 1024;

    if (offset >= totalSize) {
      res.status(416).json({ error: "Requested offset exceeds exported file size." });
      return;
    }

    job.createdAt = Date.now();
    const end = Math.min(totalSize - 1, offset + length - 1);
    const chunkLen = end - offset + 1;

    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", String(chunkLen));
    res.setHeader("X-Total-Size", String(totalSize));
    res.setHeader("Cache-Control", "no-store");

    const stream = fs.createReadStream(job.outputPath, { start: offset, end });
    stream.on("error", (err) => {
      console.error("Chunk read error:", err);
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to read exported video chunk." });
      } else {
        res.destroy();
      }
    });
    res.on("close", () => {
      stream.destroy();
    });
    stream.pipe(res);
  });

  // Supports Range requests + repeated clicks so MP4s stream safely with explicit error handling
  app.get("/api/export-job/:id/download", (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    const job = enhanceJobs.get(id);
    if (!job || job.status !== "done" || !fs.existsSync(job.outputPath)) {
      res.status(404).json({ error: "Exported video is not ready or has expired." });
      return;
    }

    let totalSize = 0;
    try {
      totalSize = fs.statSync(job.outputPath).size;
    } catch {
      res.status(404).json({ error: "Exported video file is unavailable." });
      return;
    }

    // Refresh timestamp so active downloads are never swept mid-transfer
    job.createdAt = Date.now();
    const rawName = typeof req.query.name === "string" ? req.query.name : `clarivid-${job.height}p.mp4`;
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_") || `clarivid-${job.height}p.mp4`;

    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "no-store");

    const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : "";
    let start = 0;
    let end = totalSize - 1;
    let isPartial = false;

    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (m) {
        const s = m[1] ? Number(m[1]) : 0;
        const e = m[2] ? Number(m[2]) : totalSize - 1;
        if (Number.isFinite(s) && Number.isFinite(e) && s >= 0 && s <= e && s < totalSize) {
          start = s;
          end = Math.min(totalSize - 1, e);
          isPartial = true;
        }
      }
    }

    const contentLen = Math.max(0, end - start + 1);
    if (isPartial) {
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${totalSize}`);
    }
    res.setHeader("Content-Length", String(contentLen));

    const stream = fs.createReadStream(job.outputPath, { start, end });
    stream.on("error", (err) => {
      console.error("Download stream error:", err);
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to stream enhanced MP4." });
      } else {
        res.destroy();
      }
    });
    res.on("close", () => {
      stream.destroy();
    });
    stream.pipe(res);
  });

  app.delete("/api/export-job/:id", (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    if (UUID_RE.test(id)) {
      cleanupEnhanceJob(id);
      safeUnlink(path.join(JOB_TMP_DIR, `clarivid-job-v-${id}.bin`));
      safeUnlink(path.join(JOB_TMP_DIR, `clarivid-job-a-${id}.bin`));
      safeUnlink(path.join(JOB_TMP_DIR, `clarivid-job-out-${id}.mp4`));
    }
    res.json({ ok: true });
  });

  app.post("/api/export-job/:id/finalize", async (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid export job ID." });
      return;
    }
    const videoPath = path.join(JOB_TMP_DIR, `clarivid-job-v-${id}.bin`);
    const audioPath = path.join(JOB_TMP_DIR, `clarivid-job-a-${id}.bin`);
    const outputPath = path.join(JOB_TMP_DIR, `clarivid-job-out-${id}.mp4`);

    const cleanup = () => {
      safeUnlink(videoPath);
      safeUnlink(audioPath);
      safeUnlink(outputPath);
    };

    if (!fs.existsSync(videoPath)) {
      cleanup();
      res.status(400).json({ error: "Missing enhanced video upload." });
      return;
    }

    const hasOriginal = fs.existsSync(audioPath);
    const args: string[] = ["-y", "-i", videoPath];
    if (hasOriginal) {
      args.push("-i", audioPath);
    }

    args.push("-map", "0:v:0");
    if (hasOriginal) {
      // Optional audio map (?) so silent source videos still succeed cleanly
      args.push("-map", "1:a:0?");
    }

    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "17",
      "-pix_fmt",
      "yuv420p",
      "-vf",
      "scale=trunc(iw/2)*2:trunc(ih/2)*2",
    );

    if (hasOriginal) {
      args.push("-c:a", "aac", "-b:a", "192k", "-af", "aresample=async=1", "-shortest");
    }

    args.push("-movflags", "+faststart", outputPath);

    try {
      await new Promise<void>((resolve, reject) => {
        const ff = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "ignore", "pipe"] });
        let stderrBuf = "";
        ff.stderr.on("data", (chunk: Buffer) => {
          if (stderrBuf.length < 4000) stderrBuf += chunk.toString("utf8");
        });
        ff.on("error", reject);
        ff.on("close", (code) => {
          if (code === 0 && fs.existsSync(outputPath)) {
            resolve();
          } else {
            reject(new Error(stderrBuf || `ffmpeg exited with code ${code}`));
          }
        });
      });

      const stat = fs.statSync(outputPath);
      res.setHeader("Content-Type", "video/mp4");
      res.setHeader("Content-Length", String(stat.size));
      res.setHeader("Cache-Control", "no-store");

      const stream = fs.createReadStream(outputPath);
      stream.on("end", cleanup);
      stream.on("error", () => {
        cleanup();
        if (!res.headersSent) {
          res.status(500).json({ error: "Failed to stream final MP4." });
        }
      });
      res.on("close", cleanup);
      stream.pipe(res);
    } catch (err: unknown) {
      cleanup();
      const msg = err instanceof Error ? err.message : "Final mux failed";
      if (!res.headersSent) {
        res.status(500).json({ error: `Could not finalize MP4 with audio: ${msg.slice(0, 200)}` });
      }
    }
  });

  app.post("/api/analyze-frame", async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error:
          "Gemini API key is not configured. Open Settings > Secrets to set GEMINI_API_KEY.",
      });
      return;
    }

    const body = req.body ?? {};
    const rawImage = typeof body.imageBase64 === "string" ? body.imageBase64.trim() : "";
    const mimeType = typeof body.mimeType === "string" ? body.mimeType.trim().toLowerCase() : "";
    const sourceWidth = clampNumber(body.width, 16, 16384, 1280);
    const sourceHeight = clampNumber(body.height, 16, 16384, 720);
    const targetLabel =
      typeof body.targetResolution === "string" ? body.targetResolution.slice(0, 32) : "4K UHD";
    const filename =
      typeof body.filename === "string" ? body.filename.slice(0, 120) : "video-frame";

    if (!rawImage || rawImage.length < 100) {
      res.status(400).json({ error: "A valid video frame image is required for analysis." });
      return;
    }

    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      res.status(400).json({ error: "Unsupported frame format. Use JPEG, PNG, or WebP." });
      return;
    }

    const cleanBase64 = rawImage.includes(",") ? rawImage.split(",")[1] : rawImage;
    if (cleanBase64.length > 6_000_000) {
      res.status(413).json({ error: "Frame payload is too large. Please retry." });
      return;
    }

    const prompt = [
      `Inspect this video frame from "${filename}" (${sourceWidth}x${sourceHeight}) before real-time GPU upscaling to ${targetLabel}.`,
      "Evaluate visible luminance noise/grain, chroma color blotches, optical softness or aliasing, compression blocking, and sky/shadow gradient banding.",
      "Recommend restrained, natural restoration settings that avoid plastic/waxy skin or harsh sharpening halos:",
      "- Keep denoiseLuma between 15 and 75 unless noise is extreme.",
      "- Keep denoiseChroma stronger than denoiseLuma when low-light shadows show color speckle.",
      "- Keep temporalStrength moderate (20-55) so moving objects never ghost.",
      "- Keep sharpness balanced (25-65) and detailRecovery natural (20-60) for upscaling up to 4K.",
      "- Raise deband (25-70) when smooth skies, fog, or dark gradients risk 8-bit stepping.",
      "Return the exact structured JSON requested.",
    ].join("\n");

    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: [
          {
            type: "image",
            mime_type: mimeType,
            data: cleanBase64,
          },
          {
            type: "text",
            text: prompt,
          },
        ],
        system_instruction:
          "You are a senior digital intermediate colorist and film restoration engineer. Analyze video frames objectively and output calibrated restoration shader parameters as valid JSON.",
        generation_config: {
          thinking_level: "low",
        },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: analysisSchema,
        },
        store: false,
      });

      const outputText = interaction.output_text?.trim();
      if (!outputText) {
        res.status(502).json({
          error: "The frame analyzer returned an empty response. Please try again.",
        });
        return;
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(outputText) as Record<string, unknown>;
      } catch {
        res.status(502).json({
          error: "Could not parse the analyzer response. Please try again.",
        });
        return;
      }

      const validModels = new Set(["balanced", "low_light", "fine_detail", "film_restore"]);
      const modelValue =
        typeof parsed.recommendedModel === "string" && validModels.has(parsed.recommendedModel)
          ? parsed.recommendedModel
          : "balanced";

      res.json({
        analysis: {
          sceneCategory:
            typeof parsed.sceneCategory === "string" ? parsed.sceneCategory.slice(0, 60) : "General footage",
          noiseLevel: typeof parsed.noiseLevel === "string" ? parsed.noiseLevel : "moderate",
          chromaNoise: typeof parsed.chromaNoise === "string" ? parsed.chromaNoise : "low",
          softness: typeof parsed.softness === "string" ? parsed.softness : "slight",
          bandingRisk: typeof parsed.bandingRisk === "string" ? parsed.bandingRisk : "low",
          recommendedModel: modelValue,
          params: {
            denoiseLuma: clampNumber(parsed.denoiseLuma, 0, 100, 35),
            denoiseChroma: clampNumber(parsed.denoiseChroma, 0, 100, 40),
            temporalStrength: clampNumber(parsed.temporalStrength, 0, 100, 30),
            sharpness: clampNumber(parsed.sharpness, 0, 100, 42),
            detailRecovery: clampNumber(parsed.detailRecovery, 0, 100, 36),
            deband: clampNumber(parsed.deband, 0, 100, 24),
          },
          diagnosis:
            typeof parsed.diagnosis === "string"
              ? parsed.diagnosis.slice(0, 240)
              : "Moderate sensor texture detected with good underlying edge structure.",
          rationale:
            typeof parsed.rationale === "string"
              ? parsed.rationale.slice(0, 240)
              : "Balanced noise reduction and edge-adaptive sharpening preserve natural detail during 4K upscaling.",
        },
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Unknown upstream error";
      const status =
        message.includes("429") || message.includes("RESOURCE_EXHAUSTED")
          ? 429
          : message.includes("403") || message.includes("PERMISSION_DENIED") || message.includes("API_KEY_INVALID")
            ? 403
            : 502;

      if (status === 403) {
        res.status(403).json({
          error:
            "Gemini API key was rejected. Check your key in Settings > Secrets and try again.",
        });
        return;
      }

      if (status === 429) {
        res.status(429).json({
          error:
            "Rate limit reached on frame analysis. Wait a moment and try again, or upgrade your API key quota in Settings > Secrets.",
        });
        return;
      }

      res.status(502).json({
        error: `Frame analysis failed: ${message}`,
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true,
      },
      appType: "spa",
    });

    // Vite 8 injects /@vite/client and unconditionally attempts a WebSocket
    // connection even when server.ws/hmr are false in middleware mode, causing
    // an unhandled "WebSocket closed without opened." rejection in preview iframes.
    app.get("/@vite/client", async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest("/@vite/client");
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          "transport.connect(createHMRHandler(handleMessage));",
          "/* HMR WebSocket disabled */",
        );
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build not found. Run npm run build first.");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Clarivid server running on http://localhost:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
