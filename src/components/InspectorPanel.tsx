import { Loader2, RotateCcw, Sparkles } from "lucide-react";
import { isMobileOrLowMemoryDevice } from "../lib/videoExporter";
import {
  MODEL_PROFILES,
  RESOLUTION_SPECS,
  computeTargetDimensions,
  type EnhancementModelId,
  type EnhancementParams,
  type FrameAnalysisResult,
  type MediaSource,
  type ResolutionKey,
} from "../types";

interface InspectorPanelProps {
  source: MediaSource;
  targetKey: ResolutionKey;
  onChangeTarget: (key: ResolutionKey) => void;
  activeModel: EnhancementModelId | null;
  onSelectModel: (id: EnhancementModelId) => void;
  params: EnhancementParams;
  onChangeParam: (key: keyof EnhancementParams, value: number) => void;
  onResetParams: () => void;
  simulateNoise: boolean;
  onToggleSimulateNoise: () => void;
  isAnalyzing: boolean;
  analysisError: string | null;
  analysisResult: FrameAnalysisResult | null;
  onAnalyzeFrame: () => void;
  onApplyAnalysis: () => void;
  isExporting: boolean;
  exportProgress: number;
  exportStatusText: string;
  onExport: () => void;
  onCancelExport: () => void;
  isWebGL2: boolean;
}

const SLIDER_FIELDS: Array<{
  key: keyof EnhancementParams;
  label: string;
  hint: string;
}> = [
  { key: "denoiseLuma", label: "Luma Denoise", hint: "Smooths flat grain while keeping edges" },
  { key: "denoiseChroma", label: "Chroma Denoise", hint: "Removes red / green shadow blotches" },
  { key: "temporalStrength", label: "Temporal Stabilize", hint: "Reduces shimmer across frames" },
  { key: "sharpness", label: "Edge Sharpening", hint: "Contrast-adaptive 4K edge lift" },
  { key: "detailRecovery", label: "Detail Recovery", hint: "Mid-frequency texture clarity" },
  { key: "deband", label: "Gradient De-Band", hint: "Softens 8-bit sky and shadow steps" },
];

export function InspectorPanel({
  source,
  targetKey,
  onChangeTarget,
  activeModel,
  onSelectModel,
  params,
  onChangeParam,
  onResetParams,
  simulateNoise,
  onToggleSimulateNoise,
  isAnalyzing,
  analysisError,
  analysisResult,
  onAnalyzeFrame,
  onApplyAnalysis,
  isExporting,
  exportProgress,
  exportStatusText,
  onExport,
  onCancelExport,
  isWebGL2,
}: InspectorPanelProps) {
  const targetDims = computeTargetDimensions(source.width, source.height, targetKey);
  const spec = RESOLUTION_SPECS[targetKey];
  const scaleFactor = (targetDims.width / Math.max(1, source.width)).toFixed(1);

  return (
    <aside
      aria-label="Enhancement controls"
      className="w-full lg:w-[328px] xl:w-[348px] shrink-0 border-t lg:border-t-0 lg:border-l border-white/[0.08] bg-[#131518] flex flex-col lg:overflow-y-auto"
    >
      {/* Section 1: Output Resolution */}
      <section className="px-5 py-4 border-b border-white/[0.07]">
        <div className="flex items-baseline justify-between gap-2 mb-3">
          <h2 className="font-display text-[13.5px] font-semibold text-[#F4F4F5]">
            Output Resolution
          </h2>
          <span className="font-mono text-[11.5px] text-[#E5A93C] tabular-nums">
            {scaleFactor}× upscale
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 rounded-md bg-[#0B0C0E] border border-white/[0.06]">
          {(["1080p", "1440p", "4k"] as ResolutionKey[]).map((key) => {
            const active = targetKey === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onChangeTarget(key)}
                className={`py-1.5 text-[12.5px] font-medium rounded-[4px] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] ${
                  active
                    ? "bg-[#23262C] text-[#F4F4F5]"
                    : "text-[#9CA3AF] hover:text-[#F4F4F5]"
                }`}
              >
                {RESOLUTION_SPECS[key].shortLabel}
              </button>
            );
          })}
        </div>

        <p className="mt-2.5 font-mono text-[11.5px] text-[#9CA3AF] tabular-nums truncate">
          {source.width}×{source.height} → {targetDims.width}×{targetDims.height} &nbsp;·&nbsp; {spec.bitrateMbps} Mbps
        </p>
      </section>

      {/* Section 2: AI Scene Analysis (Gemini server-side) */}
      <section className="px-5 py-4 border-b border-white/[0.07]">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <h2 className="font-display text-[13.5px] font-semibold text-[#F4F4F5]">
            AI Scene Analysis
          </h2>
          {analysisResult && (
            <button
              type="button"
              onClick={onApplyAnalysis}
              className="text-[12px] font-medium text-[#E5A93C] hover:text-[#F0B94E] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-sm"
            >
              Apply Tuning
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onAnalyzeFrame}
          disabled={isAnalyzing}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-md border border-white/[0.12] bg-[#1A1D22] hover:bg-[#22262D] hover:border-white/[0.2] text-[13px] font-medium text-[#F4F4F5] transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
        >
          {isAnalyzing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E5A93C]" aria-hidden="true" />
              Inspecting current frame...
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5 text-[#E5A93C]" aria-hidden="true" />
              {analysisResult ? "Re-analyze Current Frame" : "Analyze Frame & Auto-Tune"}
            </>
          )}
        </button>

        {analysisError && (
          <p
            role="alert"
            className="mt-2.5 text-[12px] leading-snug text-[#FCA5A5] bg-[#DC2626]/10 border border-[#DC2626]/30 rounded-md px-3 py-2"
          >
            {analysisError}
          </p>
        )}

        {analysisResult && !analysisError && (
          <div className="mt-3 space-y-1.5 text-[12.5px]">
            <p className="font-medium text-[#E4E4E7]">{analysisResult.sceneCategory}</p>
            <p className="font-mono text-[11px] text-[#9CA3AF]">
              Noise: {analysisResult.noiseLevel} · Chroma: {analysisResult.chromaNoise} · Edge: {analysisResult.softness}
            </p>
            <p className="text-[#9CA3AF] leading-relaxed">{analysisResult.diagnosis}</p>
            <p className="text-[#71717A] leading-relaxed">{analysisResult.rationale}</p>
          </div>
        )}
      </section>

      {/* Section 3: Enhancement Profile */}
      <section className="px-5 py-4 border-b border-white/[0.07]">
        <h2 className="font-display text-[13.5px] font-semibold text-[#F4F4F5] mb-3">
          Enhancement Mode
        </h2>
        <div className="grid grid-cols-2 gap-1.5">
          {MODEL_PROFILES.map((profile) => {
            const active = activeModel === profile.id;
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => onSelectModel(profile.id)}
                className={`px-3 py-2 text-left text-[12.5px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] ${
                  active
                    ? "border-[#E5A93C]/70 bg-[#E5A93C]/12 text-[#F4F4F5]"
                    : "border-white/[0.07] bg-[#0F1114] text-[#9CA3AF] hover:text-[#F4F4F5] hover:border-white/[0.14]"
                }`}
              >
                {profile.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Section 4: Precision Sliders */}
      <section className="px-5 py-4 border-b border-white/[0.07] flex-1">
        <div className="flex items-center justify-between gap-2 mb-3.5">
          <h2 className="font-display text-[13.5px] font-semibold text-[#F4F4F5]">
            Noise &amp; Detail Controls
          </h2>
          <button
            type="button"
            onClick={onResetParams}
            className="inline-flex items-center gap-1 text-[12px] text-[#9CA3AF] hover:text-[#F4F4F5] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-sm"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Reset
          </button>
        </div>

        <div className="space-y-3.5">
          {SLIDER_FIELDS.map((field) => {
            const val = params[field.key];
            return (
              <div key={field.key}>
                <div className="flex items-baseline justify-between gap-2 mb-1">
                  <label
                    htmlFor={`slider-${field.key}`}
                    title={field.hint}
                    className="text-[12.5px] font-medium text-[#D4D4D8]"
                  >
                    {field.label}
                  </label>
                  <span className="font-mono text-[11.5px] text-[#9CA3AF] tabular-nums">
                    {val}
                  </span>
                </div>
                <input
                  id={`slider-${field.key}`}
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={val}
                  onChange={(e) => onChangeParam(field.key, Number(e.target.value))}
                  style={{ "--slider-fill": `${val}%` } as React.CSSProperties}
                  className="grade-slider"
                />
              </div>
            );
          })}
        </div>

        {source.kind === "sample" && (
          <div className="mt-5 pt-4 border-t border-white/[0.06] flex items-center justify-between gap-3">
            <div>
              <p className="text-[12.5px] font-medium text-[#D4D4D8]">Simulate Low-Light Noise</p>
              <p className="text-[11.5px] text-[#71717A]">Adds ISO grain to test denoising</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={simulateNoise}
              onClick={onToggleSimulateNoise}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] ${
                simulateNoise ? "bg-[#E5A93C]" : "bg-white/[0.14]"
              }`}
            >
              <span
                className={`block h-4 w-4 rounded-full bg-[#0E0F11] transition-transform duration-150 ${
                  simulateNoise ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        )}
      </section>

      {/* Section 5: Export Action */}
      <section className="px-5 py-4 bg-[#101215]">
        {isExporting ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-[12.5px]">
              <span className="text-[#E4E4E7] truncate">{exportStatusText}</span>
              <span className="font-mono text-[#E5A93C] tabular-nums shrink-0 ml-2">
                {Math.round(exportProgress)}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/[0.1] overflow-hidden">
              <div
                className="h-full bg-[#E5A93C] transition-[width] duration-150"
                style={{ width: `${Math.min(100, Math.max(0, exportProgress))}%` }}
              />
            </div>
            <button
              type="button"
              onClick={onCancelExport}
              className="w-full py-2 text-[13px] font-medium text-[#E4E4E7] border border-white/[0.14] rounded-md hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              Cancel Export
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <button
              type="button"
              onClick={onExport}
              className="w-full py-2.5 px-4 text-[13.5px] font-semibold bg-[#E5A93C] text-[#0E0F11] rounded-md hover:bg-[#F0B94E] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] focus-visible:ring-offset-2 focus-visible:ring-offset-[#101215]"
            >
              Export {spec.label} Video
            </button>
            <p className="text-center text-[11.5px] text-[#71717A]">
              {source.kind !== "sample"
                ? source.durationSec > 180
                  ? `Long video (${Math.round(source.durationSec / 60)}m): high-quality ${spec.shortLabel} MP4 · keep tab open`
                  : `Single-pass ${spec.shortLabel} H.264 MP4 · Original audio kept`
                : isMobileOrLowMemoryDevice()
                  ? "Sample clip demo export (upload a video for full resolution)"
                  : isWebGL2
                    ? "WebGL2 real-time GPU rendering"
                    : "Canvas 2D fallback renderer"}
            </p>
          </div>
        )}
      </section>
    </aside>
  );
}
