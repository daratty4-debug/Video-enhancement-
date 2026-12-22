import type { AppView } from "../types";

interface TopBarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  hasMedia: boolean;
  targetShortLabel: string;
  isExporting: boolean;
  queueCount: number;
  onOpenFilePicker: () => void;
  onExport: () => void;
}

export function TopBar({
  activeView,
  onNavigate,
  hasMedia,
  targetShortLabel,
  isExporting,
  queueCount,
  onOpenFilePicker,
  onExport,
}: TopBarProps) {
  const navItems: Array<{ id: AppView; label: string }> = [
    { id: "studio", label: "Studio" },
    { id: "presets", label: "Presets" },
    { id: "queue", label: queueCount > 0 ? `Queue (${queueCount})` : "Queue" },
  ];

  return (
    <header className="h-14 shrink-0 border-b border-white/[0.08] bg-[#0E0F11] px-4 sm:px-5 lg:px-7 flex items-center justify-between gap-4 sm:gap-8 overflow-x-auto z-30">
      {/* Zone 1: Single text wordmark */}
      <button
        type="button"
        onClick={() => onNavigate("studio")}
        className="font-display text-[18px] sm:text-[19px] font-semibold tracking-tight text-[#F4F4F5] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-sm"
      >
        Clarivid
      </button>

      {/* Zone 2: Clean single-line navigation links */}
      <nav aria-label="Primary" className="flex items-center gap-4 sm:gap-8 shrink-0">
        {navItems.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={isActive ? "page" : undefined}
              className={`relative py-4 text-[13.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-sm ${
                isActive ? "text-[#F4F4F5]" : "text-[#9CA3AF] hover:text-[#F4F4F5]"
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E5A93C]"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action */}
      <div className="flex items-center shrink-0">
        {hasMedia ? (
          <button
            type="button"
            onClick={onExport}
            disabled={isExporting}
            className="px-4 py-2 text-[13px] font-semibold bg-[#E5A93C] text-[#0E0F11] rounded-md hover:bg-[#F0B94E] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E0F11]"
          >
            {isExporting ? "Exporting..." : `Export ${targetShortLabel}`}
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenFilePicker}
            className="px-4 py-2 text-[13px] font-semibold bg-[#E5A93C] text-[#0E0F11] rounded-md hover:bg-[#F0B94E] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E0F11]"
          >
            Open Video
          </button>
        )}
      </div>
    </header>
  );
}
