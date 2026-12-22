import type { SampleScene } from "../types";

/**
 * Generates smooth animated video-like frames from a built-in cinematic still,
 * optionally adding realistic low-light ISO luminance grain, chroma speckle,
 * and slight softness so users can inspect real-time GPU denoising & 4K sharpening.
 */
export class SampleFrameGenerator {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private noiseCanvas: HTMLCanvasElement;
  private noiseCtx: CanvasRenderingContext2D;
  private image: HTMLImageElement | null = null;
  private ready = false;
  private scene: SampleScene | null = null;
  private noiseTick = 0;
  private lastNoiseTime = 0;

  constructor(width = 854, height = 480) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = width;
    this.canvas.height = height;
    const ctx = this.canvas.getContext("2d", { willReadFrequently: false });
    if (!ctx) throw new Error("Unable to initialize 2D context for sample preview");
    this.ctx = ctx;

    // Small tiling noise buffer updated smoothly per frame for realistic ISO chroma/luma grain
    this.noiseCanvas = document.createElement("canvas");
    this.noiseCanvas.width = 240;
    this.noiseCanvas.height = 135;
    const nCtx = this.noiseCanvas.getContext("2d");
    if (!nCtx) throw new Error("Unable to initialize noise context");
    this.noiseCtx = nCtx;
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  public isReady(): boolean {
    return this.ready && this.image !== null;
  }

  public getDimensions(): { width: number; height: number } {
    return { width: this.canvas.width, height: this.canvas.height };
  }

  public async load(scene: SampleScene): Promise<void> {
    this.scene = scene;
    this.ready = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(`Could not load sample scene: ${scene.title}`));
      img.src = scene.imageUrl;
    });
    this.image = img;
    this.ready = true;
    this.drawFrame(0, scene.defaultNoiseAmount, scene.defaultSoftness);
  }

  private refreshNoisePattern(intensity: number): void {
    const w = this.noiseCanvas.width;
    const h = this.noiseCanvas.height;
    const imgData = this.noiseCtx.createImageData(w, h);
    const data = imgData.data;

    // Fast deterministic-ish PRNG for authentic high-ISO luma + chroma grain
    let seed = ((this.noiseTick * 1664525 + 1013904223) >>> 0) || 1;
    const alpha = Math.min(255, Math.round(intensity * 155));

    for (let i = 0; i < data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const n1 = ((seed >>> 16) & 0xff) - 128;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const n2 = ((seed >>> 16) & 0xff) - 128;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const n3 = ((seed >>> 16) & 0xff) - 128;

      const luma = n1 * 0.82;
      data[i] = Math.max(0, Math.min(255, 128 + luma + n2 * 0.85));
      data[i + 1] = Math.max(0, Math.min(255, 128 + luma + n3 * 0.48));
      data[i + 2] = Math.max(0, Math.min(255, 128 + luma - n2 * 0.72));
      data[i + 3] = alpha;
    }
    this.noiseCtx.putImageData(imgData, 0, 0);
  }

  public drawFrame(
    timeSec: number,
    noiseAmount: number,
    softnessAmount = 0.5,
  ): HTMLCanvasElement {
    if (!this.ready || !this.image || !this.scene) {
      return this.canvas;
    }

    const w = this.canvas.width;
    const h = this.canvas.height;
    const duration = this.scene.durationSec || 12;
    const phase = (timeSec % duration) / duration;

    // Gentle cinema camera drift (slow zoom-in & horizontal pan)
    const zoom = 1.0 + Math.sin(phase * Math.PI) * 0.08;
    const panX = Math.sin(phase * Math.PI * 2) * 0.025;
    const panY = Math.cos(phase * Math.PI * 2) * 0.012;

    const srcW = this.image.naturalWidth;
    const srcH = this.image.naturalHeight;
    const cropW = srcW / zoom;
    const cropH = srcH / zoom;
    const sx = Math.max(0, Math.min(srcW - cropW, (srcW - cropW) * 0.5 + panX * srcW * 0.25));
    const sy = Math.max(0, Math.min(srcH - cropH, (srcH - cropH) * 0.5 + panY * srcH * 0.25));

    this.ctx.save();
    this.ctx.filter =
      softnessAmount > 0.05 ? `blur(${(softnessAmount * 1.65).toFixed(2)}px)` : "none";
    this.ctx.drawImage(this.image, sx, sy, cropW, cropH, 0, 0, w, h);
    this.ctx.restore();

    if (noiseAmount > 0.02) {
      const now = performance.now();
      if (now - this.lastNoiseTime > 55 || this.noiseTick === 0) {
        this.noiseTick = (this.noiseTick + 1) % 100000;
        this.refreshNoisePattern(noiseAmount);
        this.lastNoiseTime = now;
      }
      this.ctx.save();
      this.ctx.globalCompositeOperation = "overlay";
      this.ctx.imageSmoothingEnabled = false;
      const tileW = w / 3;
      const tileH = h / 3;
      for (let x = 0; x < w; x += tileW) {
        for (let y = 0; y < h; y += tileH) {
          this.ctx.drawImage(this.noiseCanvas, x, y, tileW, tileH);
        }
      }
      this.ctx.restore();
    }

    return this.canvas;
  }
}
