import { useRef, useState } from "react";
import {
  Camera,
  Columns2,
  FolderOpen,
  Maximize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Search,
  SplitSquareHorizontal,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  formatTimecode,
  type CompareMode,
  type MediaSource,
  type ResolutionKey,
  RESOLUTION_SPECS,
} from "../types";

interface StudioViewportProps {
  source: MediaSource;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  targetKey: ResolutionKey;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  isMuted: boolean;
  isLooping: boolean;
  compareMode: CompareMode;
  splitPos: number;
  loupeCenter: { x: number; y: number };
  loupeActive: boolean;
  isSavingSnapshot: boolean;
  isLoadingMedia: boolean;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onRestart: () => void;
  onToggleMute: () => void;
  onToggleLoop: () => void;
  onChangeCompareMode: (mode: CompareMode) => void;
  onChangeSplitPos: (pos: number) => void;
  onChangeLoupe: (pos: { x: number; y: number }, active: boolean) => void;
  onSaveSnapshot: () => void;
  onOpenFilePicker: () => void;
  onDropFile: (file: File) => void;
}

const COMPARE_OPTIONS: Array<{
  id: CompareMode;
  label: string;
  icon: typeof SplitSquareHorizontal;
}> = [
  { id: "split", label: "Split", icon: SplitSquareHorizontal },
  { id: "side_by_side", label: "Side by Side", icon: Columns2 },
  { id: "enhanced", label: "Enhanced", icon: Maximize2 },
  { id: "loupe", label: "Loupe", icon: Search },
];

export function StudioViewport({
  source,
  canvasRef,
  targetKey,
  isPlaying,
  currentTime,
  duration,
  isMuted,
  isLooping,
  compareMode,
  splitPos,
  loupeActive,
  isSavingSnapshot,
  isLoadingMedia,
  onTogglePlay,
  onSeek,
  onRestart,
  onToggleMute,
  onToggleLoop,
  onChangeCompareMode,
  onChangeSplitPos,
  onChangeLoupe,
  onSaveSnapshot,
  onOpenFilePicker,
  onDropFile,
}: StudioViewportProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);

  const aspectRatio = source.width / Math.max(1, source.height);
  const targetSpec = RESOLUTION_SPECS[targetKey];

  const getNormalizedCoords = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) {
      return { x: 0.5, y: 0.5 };
    }
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (compareMode === "split") {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors on unsupported synthetic pointers
      }
      setDraggingSplit(true);
      const { x } = getNormalizedCoords(e.clientX, e.clientY);
      onChangeSplitPos(x);
    } else if (compareMode === "loupe") {
      const pos = getNormalizedCoords(e.clientX, e.clientY);
      onChangeLoupe(pos, true);
    } else if (compareMode === "enhanced") {
      onTogglePlay();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pos = getNormalizedCoords(e.clientX, e.clientY);
    if (compareMode === "split" && draggingSplit) {
      onChangeSplitPos(pos.x);
    } else if (compareMode === "loupe") {
      onChangeLoupe(pos, true);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    setDraggingSplit(false);
  };

  const handlePointerLeave = () => {
    setDraggingSplit(false);
    if (compareMode === "loupe" && loupeActive) {
      onChangeLoupe({ x: 0.5, y: 0.5 }, false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!draggingFile) setDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget === e.target) {
      setDraggingFile(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onDropFile(file);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="flex-1 min-w-0 flex flex-col bg-[#08090B] relative"
    >
      {/* Top quiet clip bar */}
      <div className="h-10 shrink-0 px-4 lg:px-5 flex items-center justify-between gap-4 border-b border-white/[0.06] bg-[#0B0C0E]">
        <div className="flex items-center gap-2.5 min-w-0 text-[12.5px]">
          <span className="font-medium text-[#E4E4E7] truncate max-w-[180px] sm:max-w-[340px]">
            {source.name}
          </span>
          <span aria-hidden="true" className="text-[#52525B] hidden sm:inline">·</span>
          <span className="font-mono text-[11.5px] text-[#71717A] tabular-nums whitespace-nowrap shrink-0 hidden sm:inline">
            {source.width}×{source.height} · {source.fps} fps
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenFilePicker}
          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#9CA3AF] hover:text-[#F4F4F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-sm"
        >
          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
          Replace
        </button>
      </div>

      {/* Main grading canvas stage */}
      <div
        ref={stageRef}
        className="flex-1 min-h-[240px] flex items-center justify-center p-3 sm:p-4 lg:p-6 relative select-none"
      >
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          style={{ aspectRatio: String(aspectRatio) }}
          className={`relative w-full max-w-full max-h-[60vh] lg:max-h-full shadow-[0_18px_50px_rgba(0,0,0,0.65)] rounded-[4px] overflow-hidden bg-[#0E0F11] ${
            compareMode === "split"
              ? "cursor-ew-resize touch-none"
              : compareMode === "loupe"
                ? "cursor-crosshair touch-none"
                : "cursor-pointer"
          }`}
        >
          <canvas
            ref={canvasRef}
            className="block w-full h-full object-contain"
            aria-label="Real-time enhanced video preview canvas"
          />

          {/* Overlay scrim labels for Original vs Enhanced */}
          {(compareMode === "split" || compareMode === "side_by_side") && (
            <>
              <div className="pointer-events-none absolute top-3 left-3 px-2 py-0.5 rounded-[3px] bg-black/65 backdrop-blur-[2px] text-[11px] font-medium text-[#F4F4F5]/95">
                Original · {source.height}p
              </div>
              <div className="pointer-events-none absolute top-3 right-3 px-2 py-0.5 rounded-[3px] bg-black/65 backdrop-blur-[2px] text-[11px] font-medium text-[#E5A93C]">
                Enhanced · {targetSpec.shortLabel}
              </div>
            </>
          )}

          {compareMode === "enhanced" && (
            <div className="pointer-events-none absolute top-3 right-3 px-2 py-0.5 rounded-[3px] bg-black/65 backdrop-blur-[2px] text-[11px] font-medium text-[#E5A93C]">
              Enhanced · {targetSpec.shortLabel}
            </div>
          )}

          {compareMode === "loupe" && !loupeActive && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-[3px] bg-black/75 text-[12px] text-[#E4E4E7] whitespace-nowrap">
              Move or drag over frame to inspect 3.5× Original vs Enhanced
            </div>
          )}

          {/* Interactive split divider line */}
          {compareMode === "split" && (
            <div
              aria-hidden="true"
              style={{ left: `${splitPos * 100}%` }}
              className="pointer-events-none absolute inset-y-0 w-[2px] bg-[#E5A93C] -translate-x-1/2 shadow-[0_0_10px_rgba(0,0,0,0.65)]"
            >
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-[#0E0F11]/95 border-2 border-[#E5A93C] flex items-center justify-center shadow-lg">
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  fill="none"
                  className="text-[#E5A93C]"
                >
                  <path
                    d="M5 3.5L2 7L5 10.5M9 3.5L12 7L9 10.5"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            </div>
          )}

          {/* Center divider for side-by-side */}
          {compareMode === "side_by_side" && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-1/2 w-[1px] bg-white/40 -translate-x-1/2"
            />
          )}

          {isLoadingMedia && (
            <div className="absolute inset-0 bg-black/65 flex items-center justify-center text-[13px] text-[#E4E4E7]">
              Loading media frames...
            </div>
          )}
        </div>

        {/* Drag replacement overlay */}
        {draggingFile && (
          <div className="pointer-events-none absolute inset-3 rounded-lg border-2 border-dashed border-[#E5A93C] bg-[#0E0F11]/85 flex flex-col items-center justify-center text-center z-20">
            <p className="font-display text-[20px] font-semibold text-[#F4F4F5]">
              Drop video to replace current clip
            </p>
            <p className="mt-1 text-[13px] text-[#9CA3AF]">
              Current enhancement settings will carry over
            </p>
          </div>
        )}
      </div>

      {/* Direct horizontal wipe control in Split mode for effortless keyboard/trackpad/mobile scrubbing */}
      {compareMode === "split" && (
        <div className="shrink-0 px-4 lg:px-5 py-1.5 border-t border-white/[0.06] bg-[#0B0C0E] flex items-center gap-3">
          <span className="text-[11.5px] text-[#9CA3AF] whitespace-nowrap shrink-0">
            Compare wipe
          </span>
          <input
            type="range"
            aria-label="Before and after split wipe position"
            min={0}
            max={100}
            step={1}
            value={Math.round(splitPos * 100)}
            onChange={(e) => onChangeSplitPos(Number(e.target.value) / 100)}
            style={{ "--slider-fill": `${Math.round(splitPos * 100)}%` } as React.CSSProperties}
            className="grade-slider flex-1"
          />
          <span className="font-mono text-[11.5px] text-[#E5A93C] tabular-nums w-9 text-right shrink-0">
            {Math.round(splitPos * 100)}%
          </span>
        </div>
      )}

      {/* Slim transport & compare toolbar */}
      <div className="shrink-0 border-t border-white/[0.08] bg-[#0E0F11] px-4 lg:px-5 py-2.5 space-y-2">
        {/* Timeline row */}
        <div className="flex items-center gap-3">
          <span className="font-mono text-[11.5px] text-[#E4E4E7] tabular-nums w-[68px] shrink-0">
            {formatTimecode(currentTime, source.fps)}
          </span>
          <input
            type="range"
            aria-label="Timeline seek"
            min={0}
            max={Math.max(0.1, duration)}
            step={0.03}
            value={Math.min(duration, currentTime)}
            onChange={(e) => onSeek(Number(e.target.value))}
            style={{ "--slider-fill": `${progressPct}%` } as React.CSSProperties}
            className="timeline-slider flex-1"
          />
          <span className="font-mono text-[11.5px] text-[#71717A] tabular-nums w-[68px] text-right shrink-0">
            {formatTimecode(duration, source.fps)}
          </span>
        </div>

        {/* Controls row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Playback controls */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? "Pause video" : "Play video"}
              className="h-8 w-8 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-[#F4F4F5] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
            >
              {isPlaying ? (
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5 translate-x-[1px]" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={onRestart}
              aria-label="Restart from beginning"
              className="h-8 w-8 rounded-md hover:bg-white/[0.08] text-[#9CA3AF] hover:text-[#F4F4F5] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {source.kind === "video" && (
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={isMuted ? "Unmute audio" : "Mute audio"}
                className="h-8 w-8 rounded-md hover:bg-white/[0.08] text-[#9CA3AF] hover:text-[#F4F4F5] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
              >
                {isMuted ? (
                  <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onToggleLoop}
              aria-label={isLooping ? "Disable loop" : "Enable loop"}
              aria-pressed={isLooping}
              className={`h-8 w-8 rounded-md flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] ${
                isLooping
                  ? "text-[#E5A93C] bg-[#E5A93C]/12"
                  : "text-[#9CA3AF] hover:text-[#F4F4F5] hover:bg-white/[0.08]"
              }`}
            >
              <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Segmented comparison mode switcher */}
          <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#16181C] border border-white/[0.07] overflow-x-auto max-w-full">
            {COMPARE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const active = compareMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeCompareMode(opt.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium rounded-[4px] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] ${
                    active
                      ? "bg-[#262A31] text-[#F4F4F5]"
                      : "text-[#9CA3AF] hover:text-[#F4F4F5]"
                  }`}
                >
                  <Icon className="h-3 w-3 hidden sm:inline" aria-hidden="true" />
                  {opt.label}
                </button>
              );
            })}
            <button
              type="button"
              onPointerDown={() => {
                if (compareMode !== "split") {
                  onChangeCompareMode("split");
                }
                onChangeSplitPos(1);
              }}
              onPointerUp={() => onChangeSplitPos(0.5)}
              onPointerLeave={() => {
                if (splitPos === 1) onChangeSplitPos(0.5);
              }}
              title="Press and hold to view raw Original"
              className="px-2.5 py-1 text-[12px] font-medium rounded-[4px] text-[#9CA3AF] hover:text-[#F4F4F5] hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0 cursor-pointer select-none"
            >
              Hold Original
            </button>
          </div>

          {/* Snapshot action */}
          <button
            type="button"
            onClick={onSaveSnapshot}
            disabled={isSavingSnapshot}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.12] bg-[#16181C] hover:bg-[#1F2228] text-[12px] font-medium text-[#E4E4E7] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
          >
            <Camera className="h-3.5 w-3.5 text-[#E5A93C]" aria-hidden="true" />
            {isSavingSnapshot ? "Saving..." : `Save ${targetSpec.shortLabel} Frame`}
          </button>
        </div>
      </div>
    </div>
  );
}
