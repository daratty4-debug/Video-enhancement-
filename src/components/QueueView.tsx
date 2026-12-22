import { Download, Trash2 } from "lucide-react";
import { formatFileSize, type RenderQueueItem } from "../types";

interface QueueViewProps {
  items: RenderQueueItem[];
  onRemoveItem: (id: string) => void;
  onClearHistory: () => void;
  onGoToStudio: () => void;
}

export function QueueView({
  items,
  onRemoveItem,
  onClearHistory,
  onGoToStudio,
}: QueueViewProps) {
  return (
    <main className="flex-1 lg:overflow-y-auto px-5 sm:px-6 py-8 lg:py-12 max-w-[1200px] mx-auto w-full">
      <header className="mb-8 border-b border-white/[0.08] pb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[clamp(1.75rem,3vw,2.25rem)] font-semibold tracking-tight text-[#F4F4F5]">
            Export Queue
          </h1>
          <p className="mt-2 text-[14.5px] text-[#9CA3AF]">
            Track rendered 1080p, 1440p, and 4K video exports from this session.
          </p>
        </div>

        {items.length > 0 && (
          <button
            type="button"
            onClick={onClearHistory}
            className="text-[13px] font-medium text-[#9CA3AF] hover:text-[#F4F4F5] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-sm"
          >
            Clear Finished
          </button>
        )}
      </header>

      {items.length === 0 ? (
        <div className="rounded-xl border border-white/[0.08] bg-[#131518] px-6 py-16 text-center">
          <h2 className="font-display text-[18px] font-semibold text-[#F4F4F5]">
            No exports yet
          </h2>
          <p className="mt-2 text-[14px] text-[#9CA3AF] max-w-md mx-auto">
            Load a video or sample scene in the Studio, tune noise reduction and sharpening, then export to 4K to see it here.
          </p>
          <button
            type="button"
            onClick={onGoToStudio}
            className="mt-6 px-5 py-2.5 text-[13.5px] font-semibold bg-[#E5A93C] text-[#0E0F11] rounded-md hover:bg-[#F0B94E] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
          >
            Open Studio
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-white/[0.08] bg-[#131518]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-[12px] font-medium text-[#71717A]">
                <th className="py-3 px-4">File</th>
                <th className="py-3 px-4">Resolution</th>
                <th className="py-3 px-4">Mode</th>
                <th className="py-3 px-4 text-right">Duration</th>
                <th className="py-3 px-4 text-right">Size</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-[13px]">
              {items.map((item) => {
                const statusLabel =
                  item.status === "completed"
                    ? "Completed"
                    : item.status === "processing"
                      ? `Rendering ${Math.round(item.progress)}%`
                      : item.status === "cancelled"
                        ? "Cancelled"
                        : "Failed";

                const statusClass =
                  item.status === "completed"
                    ? "text-[#4ADE80]"
                    : item.status === "processing"
                      ? "text-[#E5A93C]"
                      : item.status === "cancelled"
                        ? "text-[#9CA3AF]"
                        : "text-[#F87171]";

                return (
                  <tr
                    key={item.id}
                    className="hover:bg-white/[0.025] transition-colors"
                  >
                    <td className="py-3.5 px-4 font-medium text-[#F4F4F5] max-w-[240px] truncate">
                      {item.sourceName}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-[12px] text-[#9CA3AF] tabular-nums whitespace-nowrap">
                      {item.sourceRes} → {item.targetRes}
                    </td>
                    <td className="py-3.5 px-4 text-[#D4D4D8] whitespace-nowrap">
                      {item.modelName}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-[12px] text-[#9CA3AF] tabular-nums whitespace-nowrap">
                      {item.durationSec >= 60
                        ? `${Math.floor(item.durationSec / 60)}m ${String(Math.round(item.durationSec % 60)).padStart(2, "0")}s`
                        : `${item.durationSec.toFixed(1)}s`}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-[12px] text-[#9CA3AF] tabular-nums whitespace-nowrap">
                      {formatFileSize(item.outputSizeBytes)}
                    </td>
                    <td className={`py-3.5 px-4 font-medium whitespace-nowrap ${statusClass}`}>
                      {statusLabel}
                      {item.errorMessage && (
                        <span className="block text-[11.5px] font-normal text-[#9CA3AF] truncate max-w-[200px]">
                          {item.errorMessage}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {item.downloadUrl && item.status === "completed" && (
                          <a
                            href={item.downloadUrl}
                            download={`${item.sourceName.replace(/\.[^.]+$/, "")}-${item.targetKey}.${item.format}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[4px] border border-white/[0.12] bg-[#1A1D22] hover:bg-[#23272E] text-[12px] font-medium text-[#F4F4F5] transition-colors"
                          >
                            <Download className="h-3.5 w-3.5 text-[#E5A93C]" aria-hidden="true" />
                            Download
                          </a>
                        )}
                        {item.status !== "processing" && (
                          <button
                            type="button"
                            onClick={() => onRemoveItem(item.id)}
                            aria-label={`Remove ${item.sourceName}`}
                            className="p-1.5 rounded-[4px] text-[#71717A] hover:text-[#F4F4F5] hover:bg-white/[0.08] transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
