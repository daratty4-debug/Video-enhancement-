export type AppView = "studio" | "presets" | "queue";

export type CompareMode = "split" | "side_by_side" | "enhanced" | "loupe";

export type ResolutionKey = "1080p" | "1440p" | "4k";

export type EnhancementModelId =
  | "balanced"
  | "low_light"
  | "fine_detail"
  | "film_restore";

export interface EnhancementParams {
  denoiseLuma: number; // 0-100
  denoiseChroma: number; // 0-100
  temporalStrength: number; // 0-100
  sharpness: number; // 0-100
  detailRecovery: number; // 0-100
  deband: number; // 0-100
}

export interface ResolutionSpec {
  key: ResolutionKey;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  bitrateMbps: number;
}

export interface SampleScene {
  id: string;
  title: string;
  subtitle: string;
  imageUrl: string;
  simulatedSourceWidth: number;
  simulatedSourceHeight: number;
  durationSec: number;
  fps: number;
  defaultNoiseAmount: number;
  defaultSoftness: number;
  codecLabel: string;
  recommendedParams: EnhancementParams;
  recommendedModel: EnhancementModelId;
}

export interface MediaSource {
  id: string;
  kind: "video" | "sample";
  name: string;
  url: string;
  file?: File;
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  fileSizeBytes: number | null;
  codecLabel: string;
  sample?: SampleScene;
}

export interface EnhancementPreset {
  id: EnhancementModelId | "archival_clean" | "documentary_crisp";
  name: string;
  shortName: string;
  category: string;
  description: string;
  params: EnhancementParams;
  recommendedFor: string;
}

export interface FrameAnalysisResult {
  sceneCategory: string;
  noiseLevel: string;
  chromaNoise: string;
  softness: string;
  bandingRisk: string;
  recommendedModel: EnhancementModelId;
  params: EnhancementParams;
  diagnosis: string;
  rationale: string;
  analyzedAt: number;
}

export interface RenderQueueItem {
  id: string;
  sourceName: string;
  sourceRes: string;
  targetRes: string;
  targetKey: ResolutionKey;
  modelName: string;
  durationSec: number;
  status: "completed" | "processing" | "failed" | "cancelled";
  progress: number;
  createdAt: number;
  outputSizeBytes: number | null;
  format: string;
  downloadUrl?: string;
  serverJobId?: string;
  errorMessage?: string;
}

export const RESOLUTION_SPECS: Record<ResolutionKey, ResolutionSpec> = {
  "1080p": {
    key: "1080p",
    label: "1080p Full HD",
    shortLabel: "1080p",
    width: 1920,
    height: 1080,
    bitrateMbps: 7,
  },
  "1440p": {
    key: "1440p",
    label: "1440p QHD",
    shortLabel: "1440p",
    width: 2560,
    height: 1440,
    bitrateMbps: 12,
  },
  "4k": {
    key: "4k",
    label: "4K UHD",
    shortLabel: "4K",
    width: 3840,
    height: 2160,
    bitrateMbps: 18,
  },
};

export const MODEL_PROFILES: Array<{
  id: EnhancementModelId;
  label: string;
  summary: string;
  params: EnhancementParams;
}> = [
  {
    id: "balanced",
    label: "Balanced",
    summary: "Clean everyday upscaling with restrained edge sharpening and mild noise reduction.",
    params: {
      denoiseLuma: 34,
      denoiseChroma: 42,
      temporalStrength: 30,
      sharpness: 46,
      detailRecovery: 38,
      deband: 22,
    },
  },
  {
    id: "low_light",
    label: "Low-Light",
    summary: "Aggressive chroma blotch suppression and temporal smoothing for night or high-ISO shots.",
    params: {
      denoiseLuma: 64,
      denoiseChroma: 78,
      temporalStrength: 54,
      sharpness: 38,
      detailRecovery: 42,
      deband: 48,
    },
  },
  {
    id: "fine_detail",
    label: "Fine Detail",
    summary: "Prioritizes crisp texture reconstruction and micro-contrast for landscapes and daylight video.",
    params: {
      denoiseLuma: 18,
      denoiseChroma: 26,
      temporalStrength: 18,
      sharpness: 68,
      detailRecovery: 64,
      deband: 30,
    },
  },
  {
    id: "film_restore",
    label: "Film Restore",
    summary: "Stabilizes uneven grain and removes 8-bit banding while keeping organic skin texture.",
    params: {
      denoiseLuma: 46,
      denoiseChroma: 58,
      temporalStrength: 42,
      sharpness: 34,
      detailRecovery: 30,
      deband: 56,
    },
  },
];

export const ENHANCEMENT_PRESETS: EnhancementPreset[] = [
  {
    id: "balanced",
    name: "Studio Balanced 4K",
    shortName: "Balanced",
    category: "General Purpose",
    description:
      "Lifts 720p and 1080p footage to crisp 4K while suppressing light compression noise without over-smoothing.",
    recommendedFor: "YouTube, interviews, B-roll, screen recordings",
    params: MODEL_PROFILES[0].params,
  },
  {
    id: "low_light",
    name: "Night ISO Cleanup",
    shortName: "Low-Light",
    category: "Noise Reduction",
    description:
      "Targets red/green chroma speckle and shadow shimmer in handheld night scenes while keeping signage sharp.",
    recommendedFor: "City nights, concerts, weddings, indoor handheld",
    params: MODEL_PROFILES[1].params,
  },
  {
    id: "fine_detail",
    name: "Optics Sharpener",
    shortName: "Fine Detail",
    category: "Resolution Recovery",
    description:
      "Uses edge-adaptive sharpening and micro-contrast lift to bring out rock, foliage, and architectural edges.",
    recommendedFor: "Aerial drone shots, landscapes, architecture",
    params: MODEL_PROFILES[2].params,
  },
  {
    id: "film_restore",
    name: "Organic Film Restore",
    shortName: "Film Restore",
    category: "Restoration",
    description:
      "Tames harsh digital flicker and shadow banding while protecting natural skin pores and fabric texture.",
    recommendedFor: "Archival clips, portraits, soft cinema lenses",
    params: MODEL_PROFILES[3].params,
  },
  {
    id: "archival_clean",
    name: "Heavy De-Block & De-Band",
    shortName: "De-Band",
    category: "Compression Repair",
    description:
      "Strong bilateral smoothing and wide dither de-banding designed for heavily compressed web downloads.",
    recommendedFor: "Social media rips, Zoom recordings, 8-bit skies",
    params: {
      denoiseLuma: 72,
      denoiseChroma: 84,
      temporalStrength: 60,
      sharpness: 32,
      detailRecovery: 28,
      deband: 76,
    },
  },
  {
    id: "documentary_crisp",
    name: "Broadcast Master",
    shortName: "Broadcast",
    category: "Delivery",
    description:
      "Subtle temporal polish and restrained Catmull-Rom clarity tailored for large 4K displays and mastering.",
    recommendedFor: "Documentaries, commercial spots, cinema reels",
    params: {
      denoiseLuma: 26,
      denoiseChroma: 38,
      temporalStrength: 28,
      sharpness: 54,
      detailRecovery: 48,
      deband: 36,
    },
  },
];

export const SAMPLE_SCENES: SampleScene[] = [
  {
    id: "tokyo-rain",
    title: "Rainy Tokyo Night",
    subtitle: "High-ISO low light · Chroma noise test",
    imageUrl: "/src/assets/images/sample_tokyo_rain_1797948512743.jpg",
    simulatedSourceWidth: 854,
    simulatedSourceHeight: 480,
    durationSec: 12,
    fps: 30,
    defaultNoiseAmount: 0.72,
    defaultSoftness: 0.55,
    codecLabel: "H.264 480p (Demo)",
    recommendedModel: "low_light",
    recommendedParams: {
      denoiseLuma: 68,
      denoiseChroma: 84,
      temporalStrength: 58,
      sharpness: 76,
      detailRecovery: 68,
      deband: 46,
    },
  },
  {
    id: "alpine-dawn",
    title: "Alpine Sunrise",
    subtitle: "Soft detail · Sky banding test",
    imageUrl: "/src/assets/images/sample_alpine_dawn_1797948511002.jpg",
    simulatedSourceWidth: 854,
    simulatedSourceHeight: 480,
    durationSec: 12,
    fps: 30,
    defaultNoiseAmount: 0.48,
    defaultSoftness: 0.85,
    codecLabel: "H.264 480p (Demo)",
    recommendedModel: "fine_detail",
    recommendedParams: {
      denoiseLuma: 40,
      denoiseChroma: 52,
      temporalStrength: 34,
      sharpness: 84,
      detailRecovery: 78,
      deband: 64,
    },
  },
  {
    id: "cinema-portrait",
    title: "Studio Violinist",
    subtitle: "Skin tones · Natural grain test",
    imageUrl: "/src/assets/images/sample_cinema_portrait_1797948512000.jpg",
    simulatedSourceWidth: 854,
    simulatedSourceHeight: 480,
    durationSec: 12,
    fps: 24,
    defaultNoiseAmount: 0.65,
    defaultSoftness: 0.72,
    codecLabel: "H.264 480p (Demo)",
    recommendedModel: "film_restore",
    recommendedParams: {
      denoiseLuma: 58,
      denoiseChroma: 72,
      temporalStrength: 52,
      sharpness: 68,
      detailRecovery: 62,
      deband: 48,
    },
  },
];

export const DEFAULT_PARAMS: EnhancementParams = {
  denoiseLuma: 54,
  denoiseChroma: 68,
  temporalStrength: 42,
  sharpness: 68,
  detailRecovery: 58,
  deband: 38,
};

export function formatTimecode(seconds: number, fps = 30): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const frames = Math.floor((safe % 1) * fps);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

export function formatFileSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) {
    return "—";
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function computeTargetDimensions(
  sourceWidth: number,
  sourceHeight: number,
  targetKey: ResolutionKey,
): { width: number; height: number } {
  const spec = RESOLUTION_SPECS[targetKey];
  const safeW = Math.max(16, sourceWidth || 1280);
  const safeH = Math.max(16, sourceHeight || 720);
  const aspect = safeW / safeH;

  let width: number;
  let height: number;
  if (aspect >= 1) {
    width = spec.width;
    height = Math.round(spec.width / aspect / 2) * 2;
    if (height > spec.height) {
      height = spec.height;
      width = Math.round((spec.height * aspect) / 2) * 2;
    }
  } else {
    height = spec.width;
    width = Math.round((height * aspect) / 2) * 2;
    if (width > spec.height) {
      width = spec.height;
      height = Math.round(width / aspect / 2) * 2;
    }
  }

  return {
    width: Math.max(2, width),
    height: Math.max(2, height),
  };
}
