import { useState } from "react";
import { Film, Upload } from "lucide-react";
import { SAMPLE_SCENES, type SampleScene } from "../types";

interface DropzoneViewProps {
  onSelectFile: (file: File) => void;
  onSelectSample: (scene: SampleScene) => void;
  onOpenFilePicker: () => void;
  errorMessage: string | null;
}

export function DropzoneView({
  onSelectFile,
  onSelectSample,
  onOpenFilePicker,
  errorMessage,
}: DropzoneViewProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget === e.target) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onSelectFile(file);
    }
  };

  return (
    <main
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="flex-1 flex flex-col justify-center items-center px-6 py-10 lg:py-14 max-w-[1200px] mx-auto w-full"
    >
      {/* Main Drag-and-Drop Stage */}
      <div
        className={`relative w-full rounded-xl border border-dashed transition-colors duration-150 px-6 py-14 sm:py-20 flex flex-col items-center justify-center text-center ${
          isDragging
            ? "border-[#E5A93C] bg-[#E5A93C]/[0.06]"
            : "border-white/[0.14] bg-[#131518]"
        }`}
      >
        {/* Subtle viewfinder crop marks */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-4 left-4 w-4 h-4 border-t border-l border-white/25"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-4 right-4 w-4 h-4 border-t border-r border-white/25"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-4 left-4 w-4 h-4 border-b border-l border-white/25"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-4 right-4 w-4 h-4 border-b border-r border-white/25"
        />

        <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-lg bg-white/[0.05] text-[#E5A93C]">
          <Upload className="h-5 w-5" aria-hidden="true" />
        </div>

        <h1 className="font-display text-[clamp(2rem,3.6vw,3rem)] font-semibold tracking-tight leading-[1.08] text-[#F4F4F5] max-w-2xl">
          Upscale video to 4K in real time
        </h1>

        <p className="mt-3.5 text-[15px] leading-relaxed text-[#9CA3AF] max-w-xl">
          Drop any clip to run live GPU noise reduction, edge-adaptive sharpening, and AI scene-tuned 4K restoration right in your browser.
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-4">
          <button
            type="button"
            onClick={onOpenFilePicker}
            className="px-6 py-2.5 text-[14px] font-semibold bg-[#E5A93C] text-[#0E0F11] rounded-md hover:bg-[#F0B94E] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] focus-visible:ring-offset-2 focus-visible:ring-offset-[#131518]"
          >
            Select Video File
          </button>
        </div>

        <p className="mt-5 font-mono text-[12px] text-[#71717A] tabular-nums">
          MP4 · WebM · MOV &nbsp;·&nbsp; Up to 3840×2160 &nbsp;·&nbsp; Real-time WebGL2
        </p>

        {errorMessage && (
          <p
            role="alert"
            className="mt-5 text-[13px] text-[#FCA5A5] max-w-lg border border-[#DC2626]/40 bg-[#DC2626]/10 rounded-md px-4 py-2"
          >
            {errorMessage}
          </p>
        )}
      </div>

      {/* Sample Clips Row */}
      <section aria-labelledby="sample-footage-heading" className="w-full mt-10">
        <div className="flex items-baseline justify-between gap-4 mb-4">
          <h2
            id="sample-footage-heading"
            className="font-display text-[15px] font-medium text-[#E4E4E7]"
          >
            Or inspect a sample clip
          </h2>
          <span className="text-[12.5px] text-[#71717A]">
            Includes simulated high-ISO noise for live before / after testing
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {SAMPLE_SCENES.map((scene) => {
            const imgFailed = failedImages[scene.id];
            return (
              <button
                key={scene.id}
                type="button"
                onClick={() => onSelectSample(scene)}
                className="group text-left rounded-lg overflow-hidden border border-white/[0.08] bg-[#131518] hover:border-[#E5A93C]/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
              >
                <div className="relative aspect-video w-full overflow-hidden bg-[#1A1D22]">
                  {imgFailed ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-[#1B1E24] to-[#111316] text-[#9CA3AF]">
                      <Film className="h-6 w-6 mb-2 text-[#E5A93C]/80" aria-hidden="true" />
                      <span className="text-[13px] font-medium">{scene.title}</span>
                    </div>
                  ) : (
                    <img
                      src={scene.imageUrl}
                      alt={scene.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedImages((prev) => ({ ...prev, [scene.id]: true }))
                      }
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-80 group-hover:opacity-60 transition-opacity" />
                </div>

                <div className="px-4 py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-medium text-[#F4F4F5] group-hover:text-[#E5A93C] transition-colors truncate">
                      {scene.title}
                    </span>
                    <span className="font-mono text-[11px] text-[#71717A] tabular-nums shrink-0">
                      480p → 4K
                    </span>
                  </div>
                  <p className="mt-1 text-[12.5px] text-[#9CA3AF] truncate">
                    {scene.subtitle}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </main>
  );
}
