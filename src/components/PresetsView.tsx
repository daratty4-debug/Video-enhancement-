import { ArrowRight } from "lucide-react";
import { ENHANCEMENT_PRESETS, type EnhancementPreset } from "../types";

interface PresetsViewProps {
  activePresetId: string | null;
  hasMedia: boolean;
  onApplyPreset: (preset: EnhancementPreset) => void;
}

export function PresetsView({ activePresetId, hasMedia, onApplyPreset }: PresetsViewProps) {
  return (
    <main className="flex-1 lg:overflow-y-auto px-5 sm:px-6 py-8 lg:py-12 max-w-[1200px] mx-auto w-full">
      <header className="mb-8 border-b border-white/[0.08] pb-6">
        <h1 className="font-display text-[clamp(1.75rem,3vw,2.25rem)] font-semibold tracking-tight text-[#F4F4F5]">
          Restoration Presets
        </h1>
        <p className="mt-2 text-[14.5px] text-[#9CA3AF] max-w-2xl">
          Calibrated starting profiles for common camera sensors, lighting conditions, and compression levels. Loading a preset updates the real-time shader pipeline immediately.
        </p>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {ENHANCEMENT_PRESETS.map((preset) => {
          const isActive = activePresetId === preset.id;
          return (
            <article
              key={preset.id}
              className={`flex flex-col rounded-lg border p-5 bg-[#131518] transition-colors ${
                isActive ? "border-[#E5A93C]/70" : "border-white/[0.08] hover:border-white/[0.16]"
              }`}
            >
              <div className="flex items-baseline justify-between gap-2 mb-2">
                <span className="text-[12px] text-[#71717A]">{preset.category}</span>
                {isActive && (
                  <span className="text-[12px] font-medium text-[#E5A93C]">Active</span>
                )}
              </div>

              <h2 className="font-display text-[17px] font-semibold text-[#F4F4F5]">
                {preset.name}
              </h2>

              <p className="mt-2 text-[13.5px] leading-relaxed text-[#9CA3AF] flex-1">
                {preset.description}
              </p>

              {/* Tabular shader breakdown */}
              <dl className="mt-5 pt-4 border-t border-white/[0.06] grid grid-cols-3 gap-y-2.5 gap-x-2 font-mono text-[11.5px] tabular-nums">
                <div>
                  <dt className="text-[#71717A] font-sans text-[11px]">Luma</dt>
                  <dd className="text-[#E4E4E7]">{preset.params.denoiseLuma}</dd>
                </div>
                <div>
                  <dt className="text-[#71717A] font-sans text-[11px]">Chroma</dt>
                  <dd className="text-[#E4E4E7]">{preset.params.denoiseChroma}</dd>
                </div>
                <div>
                  <dt className="text-[#71717A] font-sans text-[11px]">Temporal</dt>
                  <dd className="text-[#E4E4E7]">{preset.params.temporalStrength}</dd>
                </div>
                <div>
                  <dt className="text-[#71717A] font-sans text-[11px]">Sharp</dt>
                  <dd className="text-[#E4E4E7]">{preset.params.sharpness}</dd>
                </div>
                <div>
                  <dt className="text-[#71717A] font-sans text-[11px]">Detail</dt>
                  <dd className="text-[#E4E4E7]">{preset.params.detailRecovery}</dd>
                </div>
                <div>
                  <dt className="text-[#71717A] font-sans text-[11px]">De-band</dt>
                  <dd className="text-[#E4E4E7]">{preset.params.deband}</dd>
                </div>
              </dl>

              <p className="mt-4 text-[12px] text-[#71717A]">
                Best for: {preset.recommendedFor}
              </p>

              <button
                type="button"
                onClick={() => onApplyPreset(preset)}
                className="mt-5 w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-md text-[13px] font-medium border border-white/[0.12] bg-[#1A1D22] hover:bg-[#23272E] hover:text-[#E5A93C] text-[#F4F4F5] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
              >
                {hasMedia ? "Apply in Studio" : "Select & Open Studio"}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </article>
          );
        })}
      </div>
    </main>
  );
}
