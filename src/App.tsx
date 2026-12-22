import { useCallback, useEffect, useRef, useState } from "react";
import { DropzoneView } from "./components/DropzoneView";
import { InspectorPanel } from "./components/InspectorPanel";
import { PresetsView } from "./components/PresetsView";
import { QueueView } from "./components/QueueView";
import { StudioViewport } from "./components/StudioViewport";
import { TopBar } from "./components/TopBar";
import { SampleFrameGenerator } from "./lib/sampleRenderer";
import { exportEnhancedVideo, isMobileOrLowMemoryDevice } from "./lib/videoExporter";
import {
  WebGLVideoProcessor,
  captureSourceFrameForAI,
  renderHighResSnapshotBlob,
} from "./lib/webglProcessor";
import {
  DEFAULT_PARAMS,
  MODEL_PROFILES,
  RESOLUTION_SPECS,
  computeTargetDimensions,
  type AppView,
  type CompareMode,
  type EnhancementModelId,
  type EnhancementParams,
  type EnhancementPreset,
  type FrameAnalysisResult,
  type MediaSource,
  type RenderQueueItem,
  type ResolutionKey,
  type SampleScene,
} from "./types";

const QUEUE_STORAGE_KEY = "clarivid_export_history_v1";

function loadInitialQueue(): RenderQueueItem[] {
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RenderQueueItem[];
    if (!Array.isArray(parsed)) return [];
    // Active blob URLs do not survive reload; keep clean history entries
    return parsed
      .filter(
        (item) =>
          item &&
          typeof item.id === "string" &&
          typeof item.sourceName === "string" &&
          typeof item.durationSec === "number" &&
          item.status !== "processing",
      )
      .slice(0, 20)
      .map((item) => ({ ...item, downloadUrl: undefined, serverJobId: undefined }));
  } catch {
    return [];
  }
}

export default function App() {
  const [activeView, setActiveView] = useState<AppView>("studio");
  const [media, setMedia] = useState<MediaSource | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [isLoadingMedia, setIsLoadingMedia] = useState(false);

  const [targetKey, setTargetKey] = useState<ResolutionKey>("4k");
  const [activeModel, setActiveModel] = useState<EnhancementModelId | null>("balanced");
  const [activePresetId, setActivePresetId] = useState<string | null>("balanced");
  const [params, setParams] = useState<EnhancementParams>(DEFAULT_PARAMS);
  const [simulateNoise, setSimulateNoise] = useState(true);

  const [compareMode, setCompareMode] = useState<CompareMode>("split");
  const [splitPos, setSplitPos] = useState(0.5);
  const [loupeCenter, setLoupeCenter] = useState({ x: 0.5, y: 0.5 });
  const [loupeActive, setLoupeActive] = useState(false);

  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(12);
  const [isMuted, setIsMuted] = useState(true);
  const [isLooping, setIsLooping] = useState(true);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<FrameAnalysisResult | null>(null);

  const [isSavingSnapshot, setIsSavingSnapshot] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatusText, setExportStatusText] = useState("Preparing render...");
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isWebGL2, setIsWebGL2] = useState(true);

  const [queue, setQueue] = useState<RenderQueueItem[]>(loadInitialQueue);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null);
  const processorRef = useRef<WebGLVideoProcessor | null>(null);
  const sampleGenRef = useRef<SampleFrameGenerator | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const sampleTimeRef = useRef(0);
  const lastFrameWallRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  // Refs synced for the 60fps requestAnimationFrame loop so sliders never restart playback
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const compareModeRef = useRef(compareMode);
  compareModeRef.current = compareMode;
  const splitPosRef = useRef(splitPos);
  splitPosRef.current = splitPos;
  const loupeCenterRef = useRef(loupeCenter);
  loupeCenterRef.current = loupeCenter;
  const loupeActiveRef = useRef(loupeActive);
  loupeActiveRef.current = loupeActive;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const isLoopingRef = useRef(isLooping);
  isLoopingRef.current = isLooping;
  const simulateNoiseRef = useRef(simulateNoise);
  simulateNoiseRef.current = simulateNoise;
  const mediaRef = useRef(media);
  mediaRef.current = media;

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3600);
  }, []);

  // Persist lightweight queue history
  useEffect(() => {
    try {
      const serializable = queue
        .filter((item) => item.status !== "processing")
        .slice(0, 20)
        .map(({ downloadUrl: _omit, ...rest }) => rest);
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // ignore storage quota errors
    }
  }, [queue]);

  // Initialize hidden <video> element once
  useEffect(() => {
    const vid = document.createElement("video");
    vid.playsInline = true;
    vid.muted = true;
    vid.loop = true;
    vid.crossOrigin = "anonymous";
    hiddenVideoRef.current = vid;

    return () => {
      vid.pause();
      vid.src = "";
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      processorRef.current?.dispose();
    };
  }, []);

  // Sync mute and loop properties onto <video>
  useEffect(() => {
    const vid = hiddenVideoRef.current;
    if (!vid) return;
    vid.muted = isMuted;
    vid.loop = isLooping;
  }, [isMuted, isLooping]);

  // Main WebGL2 rendering loop (pauses & frees preview GPU memory while exporting)
  useEffect(() => {
    if (!media || activeView !== "studio" || isExporting) return;
    const canvas = displayCanvasRef.current;
    if (!canvas) return;

    const mobile = isMobileOrLowMemoryDevice();
    const maxPreviewWidth = mobile ? 960 : 1600;
    const aspect = media.width / Math.max(1, media.height);
    const renderW = Math.min(maxPreviewWidth, Math.max(mobile ? 640 : 1280, Math.round(media.width * (mobile ? 1 : 1.5))));
    const renderH = Math.max(2, Math.round(renderW / aspect / 2) * 2);
    canvas.width = renderW;
    canvas.height = renderH;

    const processor = new WebGLVideoProcessor(canvas);
    processorRef.current = processor;
    setIsWebGL2(processor.isWebGL2());

    let rafId = 0;
    let lastTimeUiUpdate = 0;
    lastFrameWallRef.current = performance.now();

    const tick = (now: number) => {
      const currentMedia = mediaRef.current;
      if (!currentMedia) return;

      const dt = Math.min(0.1, (now - lastFrameWallRef.current) / 1000);
      lastFrameWallRef.current = now;

      if (currentMedia.kind === "video") {
        const vid = hiddenVideoRef.current;
        if (vid && vid.readyState >= 2) {
          processor.render(
            vid,
            vid.videoWidth || currentMedia.width,
            vid.videoHeight || currentMedia.height,
            paramsRef.current,
            {
              compareMode: compareModeRef.current,
              splitPos: splitPosRef.current,
              loupeCenter: loupeCenterRef.current,
              loupeActive: loupeActiveRef.current,
              timeSec: vid.currentTime,
            },
          );
          if (now - lastTimeUiUpdate > 80) {
            setCurrentTime(vid.currentTime);
            lastTimeUiUpdate = now;
          }
        }
      } else if (currentMedia.kind === "sample" && currentMedia.sample) {
        const gen = sampleGenRef.current;
        if (gen && gen.isReady()) {
          if (isPlayingRef.current) {
            sampleTimeRef.current += dt;
            if (sampleTimeRef.current >= currentMedia.durationSec) {
              if (isLoopingRef.current) {
                sampleTimeRef.current = sampleTimeRef.current % currentMedia.durationSec;
              } else {
                sampleTimeRef.current = currentMedia.durationSec;
                setIsPlaying(false);
              }
            }
          }
          const noiseAmt = simulateNoiseRef.current ? currentMedia.sample.defaultNoiseAmount : 0;
          const softAmt = simulateNoiseRef.current ? currentMedia.sample.defaultSoftness : 0;
          const frameCanvas = gen.drawFrame(sampleTimeRef.current, noiseAmt, softAmt);
          const dims = gen.getDimensions();
          processor.render(frameCanvas, dims.width, dims.height, paramsRef.current, {
            compareMode: compareModeRef.current,
            splitPos: splitPosRef.current,
            loupeCenter: loupeCenterRef.current,
            loupeActive: loupeActiveRef.current,
            timeSec: sampleTimeRef.current,
          });
          if (now - lastTimeUiUpdate > 80) {
            setCurrentTime(sampleTimeRef.current);
            lastTimeUiUpdate = now;
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      processor.dispose();
      processorRef.current = null;
    };
  }, [media, activeView, isExporting]);

  const handleOpenFilePicker = () => {
    fileInputRef.current?.click();
  };

  const handleSelectFile = async (file: File) => {
    setMediaError(null);
    if (!file.type.startsWith("video/") && !/\.(mp4|webm|mov|m4v|mkv)$/i.test(file.name)) {
      setMediaError("Please select a video file (MP4, WebM, or MOV).");
      return;
    }

    const vid = hiddenVideoRef.current;
    if (!vid) return;

    setIsLoadingMedia(true);
    setAnalysisResult(null);
    setAnalysisError(null);
    setActiveView("studio");

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;

    vid.src = url;
    vid.load();

    try {
      await new Promise<void>((resolve, reject) => {
        const onReady = () => {
          cleanup();
          resolve();
        };
        const onErr = () => {
          cleanup();
          reject(new Error("Your browser could not decode this video format."));
        };
        const cleanup = () => {
          vid.removeEventListener("loadedmetadata", onReady);
          vid.removeEventListener("error", onErr);
        };
        vid.addEventListener("loadedmetadata", onReady, { once: true });
        vid.addEventListener("error", onErr, { once: true });
      });

      const w = vid.videoWidth || 1280;
      const h = vid.videoHeight || 720;
      const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 10;

      setMedia({
        id: `vid-${Date.now()}`,
        kind: "video",
        name: file.name,
        url,
        file,
        width: w,
        height: h,
        durationSec: dur,
        fps: 30,
        fileSizeBytes: file.size,
        codecLabel: file.type || "video/mp4",
      });
      setDuration(dur);
      setCurrentTime(0);
      setIsPlaying(true);
      processorRef.current?.resetTemporal();
      await vid.play().catch(() => {
        setIsPlaying(false);
      });
      showToast(`Loaded ${file.name} (${w}×${h})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not open video file.";
      setMediaError(msg);
      showToast(msg);
    } finally {
      setIsLoadingMedia(false);
    }
  };

  const handleSelectSample = async (scene: SampleScene) => {
    setMediaError(null);
    setAnalysisError(null);
    setAnalysisResult(null);
    setIsLoadingMedia(true);
    setActiveView("studio");

    const vid = hiddenVideoRef.current;
    if (vid) {
      vid.pause();
    }

    try {
      if (!sampleGenRef.current) {
        sampleGenRef.current = new SampleFrameGenerator(854, 480);
      }
      await sampleGenRef.current.load(scene);
      sampleTimeRef.current = 0;

      setMedia({
        id: scene.id,
        kind: "sample",
        name: `${scene.title}.mp4`,
        url: scene.imageUrl,
        width: scene.simulatedSourceWidth,
        height: scene.simulatedSourceHeight,
        durationSec: scene.durationSec,
        fps: scene.fps,
        fileSizeBytes: null,
        codecLabel: scene.codecLabel,
        sample: scene,
      });
      setDuration(scene.durationSec);
      setCurrentTime(0);
      setParams(scene.recommendedParams);
      setActiveModel(scene.recommendedModel);
      setActivePresetId(scene.recommendedModel);
      setSimulateNoise(true);
      setIsPlaying(true);
      processorRef.current?.resetTemporal();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not load sample scene.";
      setMediaError(msg);
      showToast(msg);
    } finally {
      setIsLoadingMedia(false);
    }
  };

  const handleTogglePlay = () => {
    if (!media) return;
    if (media.kind === "video") {
      const vid = hiddenVideoRef.current;
      if (!vid) return;
      if (vid.paused) {
        void vid.play();
        setIsPlaying(true);
      } else {
        vid.pause();
        setIsPlaying(false);
      }
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  const handleSeek = (time: number) => {
    if (!media) return;
    const clamped = Math.max(0, Math.min(duration, time));
    setCurrentTime(clamped);
    processorRef.current?.resetTemporal();
    if (media.kind === "video" && hiddenVideoRef.current) {
      hiddenVideoRef.current.currentTime = clamped;
    } else {
      sampleTimeRef.current = clamped;
    }
  };

  const handleRestart = () => {
    handleSeek(0);
  };

  const handleSelectModel = (id: EnhancementModelId) => {
    const profile = MODEL_PROFILES.find((m) => m.id === id);
    if (!profile) return;
    setActiveModel(id);
    setActivePresetId(id);
    setParams(profile.params);
  };

  const handleChangeParam = (key: keyof EnhancementParams, value: number) => {
    setParams((prev) => ({ ...prev, [key]: value }));
    setActivePresetId(null);
  };

  const handleResetParams = () => {
    if (media?.sample) {
      setParams(media.sample.recommendedParams);
      setActiveModel(media.sample.recommendedModel);
      setActivePresetId(media.sample.recommendedModel);
    } else {
      setParams(DEFAULT_PARAMS);
      setActiveModel("balanced");
      setActivePresetId("balanced");
    }
    showToast("Enhancement controls reset");
  };

  const handleApplyPreset = (preset: EnhancementPreset) => {
    setParams(preset.params);
    setActivePresetId(preset.id);
    if (
      preset.id === "balanced" ||
      preset.id === "low_light" ||
      preset.id === "fine_detail" ||
      preset.id === "film_restore"
    ) {
      setActiveModel(preset.id);
    } else {
      setActiveModel(null);
    }
    setActiveView("studio");
    showToast(`Applied ${preset.name}`);
  };

  const handleAnalyzeFrame = async () => {
    if (!media) return;
    const frameSource =
      media.kind === "video" ? hiddenVideoRef.current : sampleGenRef.current?.getCanvas();

    if (
      !frameSource ||
      (frameSource instanceof HTMLVideoElement &&
        (frameSource.readyState < 2 || frameSource.videoWidth === 0))
    ) {
      setAnalysisError("Wait for the video frame to finish loading before analyzing.");
      return;
    }

    setIsAnalyzing(true);
    setAnalysisError(null);

    try {
      const { base64, mimeType } = captureSourceFrameForAI(frameSource, 1024);
      if (!base64 || base64.length < 100) {
        throw new Error("Frame capture was empty. Play or scrub the video briefly and try again.");
      }

      const spec = RESOLUTION_SPECS[targetKey];

      const response = await fetch("/api/analyze-frame", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType,
          width: media.width,
          height: media.height,
          targetResolution: spec.label,
          filename: media.name,
        }),
      });

      const rawText = await response.text().catch(() => "");
      let data: { error?: string; analysis?: FrameAnalysisResult } | null = null;
      try {
        data = rawText ? (JSON.parse(rawText) as { error?: string; analysis?: FrameAnalysisResult }) : null;
      } catch {
        data = null;
      }

      if (!response.ok) {
        throw new Error(
          data?.error ||
            (response.status === 503
              ? "AI scene analysis is not configured on this deployment."
              : `Frame analysis failed (HTTP ${response.status}). Please try again.`),
        );
      }

      if (!data?.analysis) {
        throw new Error("Analyzer returned an unexpected response. Please try again.");
      }

      const result: FrameAnalysisResult = {
        ...data.analysis,
        analyzedAt: Date.now(),
      };
      setAnalysisResult(result);
      setParams(result.params);
      setActiveModel(result.recommendedModel);
      setActivePresetId(null);
      showToast(`AI tuned parameters for ${result.sceneCategory}`);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "Could not analyze frame.";
      const friendlyMsg = /did not match the expected pattern/i.test(rawMsg)
        ? "Could not analyze frame right now. Refresh or try a different timestamp."
        : rawMsg;
      setAnalysisError(friendlyMsg);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleApplyAnalysis = () => {
    if (!analysisResult) return;
    setParams(analysisResult.params);
    setActiveModel(analysisResult.recommendedModel);
    setActivePresetId(null);
    showToast("Applied AI recommended settings");
  };

  const handleSaveSnapshot = async () => {
    if (!media || isSavingSnapshot) return;
    const frameSource =
      media.kind === "video" ? hiddenVideoRef.current : sampleGenRef.current?.getCanvas();
    if (!frameSource) return;

    setIsSavingSnapshot(true);
    try {
      const mobile = isMobileOrLowMemoryDevice();
      const rawDims = computeTargetDimensions(media.width, media.height, targetKey);
      const scale = mobile ? Math.min(1, 1920 / rawDims.width, 1080 / rawDims.height) : 1;
      const targetDims = {
        width: Math.max(2, Math.round((rawDims.width * scale) / 2) * 2),
        height: Math.max(2, Math.round((rawDims.height * scale) / 2) * 2),
      };
      const blob = await renderHighResSnapshotBlob(
        frameSource,
        media.width,
        media.height,
        targetDims.width,
        targetDims.height,
        params,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${media.name.replace(/\.[^.]+$/, "")}-${targetKey}-frame.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      showToast(`Saved ${targetDims.width}×${targetDims.height} PNG frame`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Snapshot export failed.";
      showToast(msg);
    } finally {
      setIsSavingSnapshot(false);
    }
  };

  const handleExport = async () => {
    if (!media || isExporting) return;

    const targetDims = computeTargetDimensions(media.width, media.height, targetKey);
    const modelLabel =
      MODEL_PROFILES.find((m) => m.id === activeModel)?.label || "Custom";
    const jobId = `job-${Date.now()}`;

    const newItem: RenderQueueItem = {
      id: jobId,
      sourceName: media.name,
      sourceRes: `${media.width}×${media.height}`,
      targetRes: `${targetDims.width}×${targetDims.height}`,
      targetKey,
      modelName: modelLabel,
      durationSec: media.kind === "sample" ? Math.min(media.durationSec, 8) : media.durationSec,
      status: "processing",
      progress: 0,
      createdAt: Date.now(),
      outputSizeBytes: null,
      format: "webm",
    };

    setQueue((prev) => [newItem, ...prev]);
    setIsExporting(true);
    setExportProgress(0);
    setExportStatusText(`Rendering ${RESOLUTION_SPECS[targetKey].shortLabel}...`);

    const controller = new AbortController();
    exportAbortRef.current = controller;

    try {
      // Allow React effect cleanup to fully dispose the preview WebGL2 context before allocating export buffers
      await new Promise((resolve) => window.setTimeout(resolve, 60));

      const result = await exportEnhancedVideo({
        source: media,
        targetKey,
        params,
        simulateNoise,
        signal: controller.signal,
        onProgress: ({ progress, elapsedSec, totalSec, stage }) => {
          setExportProgress(progress);
          setExportStatusText(
            stage || `Rendering ${elapsedSec.toFixed(1)}s / ${totalSec.toFixed(1)}s`,
          );
          setQueue((prev) =>
            prev.map((it) => (it.id === jobId ? { ...it, progress } : it)),
          );
        },
      });

      // Update recorded queue item with actual safe output resolution
      setQueue((prev) =>
        prev.map((it) =>
          it.id === jobId
            ? {
                ...it,
                targetRes: `${result.width}×${result.height}`,
                status: "completed",
                progress: 100,
                outputSizeBytes: result.sizeBytes,
                format: result.extension,
                downloadUrl: result.url,
                serverJobId: result.serverJobId,
              }
            : it,
        ),
      );

      // Navigate to Queue view so Download button is always visible (even when mobile blocks auto-download)
      setActiveView("queue");

      // Safe automatic download attempt
      try {
        const a = document.createElement("a");
        a.href = result.url;
        a.download = `${media.name.replace(/\.[^.]+$/, "")}-${result.height}p.${result.extension}`;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch {
        // User can tap Download button inside Queue view
      }

      const sizeMb = (result.sizeBytes / (1024 * 1024)).toFixed(1);
      showToast(
        result.cappedForDevice
          ? `Exported ${result.width}×${result.height} (${sizeMb} MB, safe device limit)`
          : `Exported ${result.width}×${result.height} video (${sizeMb} MB)`,
      );
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === "AbortError";
      const msg = err instanceof Error ? err.message : "Export failed.";
      setQueue((prev) =>
        prev.map((it) =>
          it.id === jobId
            ? {
                ...it,
                status: isAbort ? "cancelled" : "failed",
                errorMessage: isAbort ? undefined : msg,
              }
            : it,
        ),
      );
      showToast(isAbort ? "Export cancelled" : msg);
    } finally {
      setIsExporting(false);
      setExportProgress(0);
      exportAbortRef.current = null;
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const handleRemoveQueueItem = (id: string) => {
    setQueue((prev) => {
      const target = prev.find((it) => it.id === id);
      if (target?.downloadUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(target.downloadUrl);
      }
      if (target?.serverJobId) {
        fetch(`/api/export-job/${target.serverJobId}`, { method: "DELETE" }).catch(() => {});
      }
      return prev.filter((it) => it.id !== id);
    });
  };

  const handleClearQueue = () => {
    setQueue((prev) => {
      prev.forEach((it) => {
        if (it.status !== "processing") {
          if (it.downloadUrl?.startsWith("blob:")) {
            URL.revokeObjectURL(it.downloadUrl);
          }
          if (it.serverJobId) {
            fetch(`/api/export-job/${it.serverJobId}`, { method: "DELETE" }).catch(() => {});
          }
        }
      });
      return prev.filter((it) => it.status === "processing");
    });
  };

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#0E0F11] text-[#F4F4F5] lg:overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mp4,.webm,.mov,.m4v,.mkv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleSelectFile(file);
          }
          e.target.value = "";
        }}
      />

      <TopBar
        activeView={activeView}
        onNavigate={setActiveView}
        hasMedia={media !== null}
        targetShortLabel={RESOLUTION_SPECS[targetKey].shortLabel}
        isExporting={isExporting}
        queueCount={queue.length}
        onOpenFilePicker={handleOpenFilePicker}
        onExport={() => void handleExport()}
      />

      {activeView === "studio" &&
        (!media ? (
          <div className="flex-1 flex flex-col lg:overflow-y-auto">
            <DropzoneView
              onSelectFile={(file) => void handleSelectFile(file)}
              onSelectSample={(scene) => void handleSelectSample(scene)}
              onOpenFilePicker={handleOpenFilePicker}
              errorMessage={mediaError}
            />
          </div>
        ) : (
          <main className="flex-1 lg:min-h-0 flex flex-col lg:flex-row lg:overflow-hidden">
            <StudioViewport
              source={media}
              canvasRef={displayCanvasRef}
              targetKey={targetKey}
              isPlaying={isPlaying}
              currentTime={currentTime}
              duration={duration}
              isMuted={isMuted}
              isLooping={isLooping}
              compareMode={compareMode}
              splitPos={splitPos}
              loupeCenter={loupeCenter}
              loupeActive={loupeActive}
              isSavingSnapshot={isSavingSnapshot}
              isLoadingMedia={isLoadingMedia}
              onTogglePlay={handleTogglePlay}
              onSeek={handleSeek}
              onRestart={handleRestart}
              onToggleMute={() => setIsMuted((m) => !m)}
              onToggleLoop={() => setIsLooping((l) => !l)}
              onChangeCompareMode={setCompareMode}
              onChangeSplitPos={setSplitPos}
              onChangeLoupe={(pos, active) => {
                setLoupeCenter(pos);
                setLoupeActive(active);
              }}
              onSaveSnapshot={() => void handleSaveSnapshot()}
              onOpenFilePicker={handleOpenFilePicker}
              onDropFile={(file) => void handleSelectFile(file)}
            />

            <InspectorPanel
              source={media}
              targetKey={targetKey}
              onChangeTarget={setTargetKey}
              activeModel={activeModel}
              onSelectModel={handleSelectModel}
              params={params}
              onChangeParam={handleChangeParam}
              onResetParams={handleResetParams}
              simulateNoise={simulateNoise}
              onToggleSimulateNoise={() => setSimulateNoise((prev) => !prev)}
              isAnalyzing={isAnalyzing}
              analysisError={analysisError}
              analysisResult={analysisResult}
              onAnalyzeFrame={() => void handleAnalyzeFrame()}
              onApplyAnalysis={handleApplyAnalysis}
              isExporting={isExporting}
              exportProgress={exportProgress}
              exportStatusText={exportStatusText}
              onExport={() => void handleExport()}
              onCancelExport={handleCancelExport}
              isWebGL2={isWebGL2}
            />
          </main>
        ))}

      {activeView === "presets" && (
        <PresetsView
          activePresetId={activePresetId}
          hasMedia={media !== null}
          onApplyPreset={handleApplyPreset}
        />
      )}

      {activeView === "queue" && (
        <QueueView
          items={queue}
          onRemoveItem={handleRemoveQueueItem}
          onClearHistory={handleClearQueue}
          onGoToStudio={() => setActiveView("studio")}
        />
      )}

      {/* Subtle transient toast notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-md bg-[#1C1F24] border border-white/[0.14] text-[13px] font-medium text-[#F4F4F5] shadow-[0_10px_30px_rgba(0,0,0,0.5)] whitespace-nowrap"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
