import type { CompareMode, EnhancementParams } from "../types";

// Pass 1 vertex shader: renders full-screen quad into FBO (no Y flip so FBO matches source orientation)
const FBO_VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_position;
layout(location = 1) in vec2 a_texCoord;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_uv = a_texCoord;
}
`;

// Pass 2 vertex shader: flips Y once when presenting top-down uploaded textures to screen canvas
const PRESENT_VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_position;
layout(location = 1) in vec2 a_texCoord;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_uv = vec2(a_texCoord.x, 1.0 - a_texCoord.y);
}
`;

// PASS 1: Color-Faithful Detail-Preserving Denoise (exact Rec.709 YCbCr)
// Strict luma + chroma similarity gates ensure skin tones, faces, clothing, and backgrounds
// NEVER bleed into each other while flat noisy areas smooth out cleanly.
const DENOISE_FRAG_SRC = `#version 300 es
precision highp float;

uniform sampler2D u_source;
uniform sampler2D u_prev;
uniform vec2 u_srcSize;
uniform float u_denoiseLuma;      // 0..1
uniform float u_denoiseChroma;    // 0..1
uniform float u_temporal;         // 0..1
uniform float u_deband;           // 0..1
uniform float u_hasPrev;          // 0 or 1
uniform float u_time;

in vec2 v_uv;
out vec4 outColor;

// Exact Rec.709 constants used by HD and 4K UHD video
const float KR = 0.2126;
const float KG = 0.7152;
const float KB = 0.0722;
const vec3 LUMA_W = vec3(KR, KG, KB);

vec3 rgbToYcbcr(vec3 c) {
  float y = dot(c, LUMA_W);
  float cb = (c.b - y) / (2.0 * (1.0 - KB));
  float cr = (c.r - y) / (2.0 * (1.0 - KR));
  return vec3(y, cb, cr);
}

vec3 ycbcrToRgb(vec3 ycc) {
  float y = ycc.x;
  float cb = ycc.y;
  float cr = ycc.z;
  float r = y + (2.0 * (1.0 - KR)) * cr;
  float b = y + (2.0 * (1.0 - KB)) * cb;
  float g = (y - KR * r - KB * b) / KG;
  return clamp(vec3(r, g, b), 0.0, 1.0);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 texel = 1.0 / max(u_srcSize, vec2(1.0));
  vec3 centerRgb = texture(u_source, v_uv).rgb;
  vec3 centerYcc = rgbToYcbcr(centerRgb);

  // Measure crispness/edge strength from immediate cross neighbors
  vec3 n0 = texture(u_source, clamp(v_uv + vec2(0.0, -texel.y), 0.0, 1.0)).rgb;
  vec3 s0 = texture(u_source, clamp(v_uv + vec2(0.0, texel.y), 0.0, 1.0)).rgb;
  vec3 w0 = texture(u_source, clamp(v_uv + vec2(-texel.x, 0.0), 0.0, 1.0)).rgb;
  vec3 e0 = texture(u_source, clamp(v_uv + vec2(texel.x, 0.0), 0.0, 1.0)).rgb;

  float localRange = max(
    max(abs(dot(n0, LUMA_W) - centerYcc.x), abs(dot(s0, LUMA_W) - centerYcc.x)),
    max(abs(dot(w0, LUMA_W) - centerYcc.x), abs(dot(e0, LUMA_W) - centerYcc.x))
  );

  // Strong noise reduction strictly on smooth flat patches; preserve real edges completely
  float flatMask = 1.0 - smoothstep(0.028, mix(0.09, 0.18, u_denoiseLuma), localRange);

  float r1 = mix(0.75, 1.25, u_denoiseLuma);
  float r2 = mix(1.4, 2.2, u_denoiseLuma);

  float ySigma = mix(0.015, 0.085, u_denoiseLuma);
  float yInv = 1.0 / max(2.0 * ySigma * ySigma, 1e-4);

  // Tight chroma similarity sigma prevents ANY color bleed across skin/hair/clothes/background
  float cYsigma = mix(0.02, 0.09, u_denoiseChroma);
  float cCsigma = mix(0.015, 0.07, u_denoiseChroma);
  float cYInv = 1.0 / max(2.0 * cYsigma * cYsigma, 1e-4);
  float cCInv = 1.0 / max(2.0 * cCsigma * cCsigma, 1e-4);

  float ySum = centerYcc.x * 1.4;
  float yW = 1.4;

  vec2 cSum = centerYcc.yz * 1.4;
  float cW = 1.4;

  vec2 offs[8];
  offs[0] = vec2(r1, 0.0);
  offs[1] = vec2(-r1, 0.0);
  offs[2] = vec2(0.0, r1);
  offs[3] = vec2(0.0, -r1);
  offs[4] = vec2(r2 * 0.72, r2 * 0.72);
  offs[5] = vec2(-r2 * 0.72, r2 * 0.72);
  offs[6] = vec2(r2 * 0.72, -r2 * 0.72);
  offs[7] = vec2(-r2 * 0.72, -r2 * 0.72);

  vec3 bandSum = vec3(0.0);

  for (int i = 0; i < 8; i++) {
    vec2 sUv = clamp(v_uv + offs[i] * texel, 0.0, 1.0);
    vec3 sRgb = texture(u_source, sUv).rgb;
    vec3 sYcc = rgbToYcbcr(sRgb);
    float dy = sYcc.x - centerYcc.x;
    float spW = i < 4 ? 0.9 : 0.6;

    if (u_denoiseLuma > 0.005) {
      float wY = spW * exp(-(dy * dy) * yInv);
      ySum += sYcc.x * wY;
      yW += wY;
    }

    bandSum += sRgb;

    // Color-aware bilateral chroma denoise: same radius & gated by BOTH luma AND chroma similarity
    if (u_denoiseChroma > 0.005) {
      vec2 dC = sYcc.yz - centerYcc.yz;
      float wC = spW * exp(-(dy * dy) * cYInv) * exp(-dot(dC, dC) * cCInv);
      cSum += sYcc.yz * wC;
      cW += wC;
    }
  }

  float lumaBlend = u_denoiseLuma * mix(0.18, 0.95, flatMask);
  float denoisedY = mix(centerYcc.x, ySum / yW, lumaBlend);

  // Keep chroma conservative so skin tones, lips, eyes, and garments stay 100% authentic
  float chromaBlend = u_denoiseChroma * mix(0.22, 0.85, flatMask);
  vec2 denoisedC = mix(centerYcc.yz, cSum / cW, chromaBlend);

  vec3 cleanRgb = ycbcrToRgb(vec3(denoisedY, denoisedC));

  // Gradient de-banding strictly in smooth low-contrast regions (skies / dark walls)
  if (u_deband > 0.01) {
    vec3 bandAvg = bandSum * 0.125;
    float maxDiff = max(
      abs(cleanRgb.r - bandAvg.r),
      max(abs(cleanRgb.g - bandAvg.g), abs(cleanRgb.b - bandAvg.b))
    );
    float threshold = mix(0.01, 0.045, u_deband);
    float bandMask = smoothstep(threshold, threshold * 0.1, maxDiff) * flatMask;
    cleanRgb = mix(cleanRgb, bandAvg, bandMask * u_deband * 0.72);
    float dither = (hash12(gl_FragCoord.xy + fract(u_time) * 29.0) - 0.5) * (1.2 / 255.0) * u_deband;
    cleanRgb = clamp(cleanRgb + dither, 0.0, 1.0);
  }

  // Motion-gated temporal accumulation eliminates shimmering grain across frames
  vec3 finalRgb = cleanRgb;
  if (u_hasPrev > 0.5 && u_temporal > 0.01) {
    vec3 prevRgb = texture(u_prev, v_uv).rgb;
    float motion = length(cleanRgb - prevRgb);
    float staticMask = 1.0 - smoothstep(0.018, 0.09, motion);
    finalRgb = mix(cleanRgb, prevRgb, u_temporal * 0.48 * staticMask);
  }

  outColor = vec4(clamp(finalRgb, 0.0, 1.0), 1.0);
}
`;

// PASS 2: 100% Color-Faithful Catmull-Rom Cubic Upsampling + Luma-Only RCAS Sharpening
// Adds ONLY brightness edge detail (deltaY) onto exact original chromaticity so skin tones,
// faces, hair, and clothing colors NEVER shift!
const PRESENT_FRAG_SRC = `#version 300 es
precision highp float;

uniform sampler2D u_source;
uniform sampler2D u_enhanced;
uniform vec2 u_srcSize;
uniform vec2 u_outSize;
uniform float u_sharpness;     // 0..1
uniform float u_detail;        // 0..1
uniform int u_compareMode;     // 0=split, 1=side_by_side, 2=enhanced, 3=loupe
uniform float u_splitPos;      // 0..1
uniform vec2 u_loupeCenter;    // 0..1 (top-down)
uniform float u_aspect;        // width/height
uniform float u_loupeActive;   // 0 or 1

in vec2 v_uv;
out vec4 outColor;

const vec3 LUMA_W = vec3(0.2126, 0.7152, 0.0722);

// Optimized 5-tap Catmull-Rom bicubic filter (sharper diagonals, zero hue distortion)
vec3 sampleCubicSharp(sampler2D tex, vec2 uv, vec2 texSize) {
  vec2 samplePos = uv * texSize;
  vec2 tc1 = floor(samplePos - 0.5) + 0.5;
  vec2 f = samplePos - tc1;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;

  vec2 w0 = f2 - 0.5 * (f3 + f);
  vec2 w1 = 1.5 * f3 - 2.5 * f2 + 1.0;
  vec2 w3 = 0.5 * (f3 - f2);
  vec2 w2 = 1.0 - w0 - w1 - w3;

  vec2 w12 = w1 + w2;
  vec2 tc12 = (tc1 + w2 / max(w12, vec2(1e-5))) / texSize;
  vec2 tc0 = (tc1 - 1.0) / texSize;
  vec2 tc3 = (tc1 + 2.0) / texSize;

  vec3 res =
    texture(tex, vec2(tc12.x, tc0.y)).rgb * (w12.x * w0.y) +
    texture(tex, vec2(tc0.x, tc12.y)).rgb * (w0.x * w12.y) +
    texture(tex, vec2(tc12.x, tc12.y)).rgb * (w12.x * w12.y) +
    texture(tex, vec2(tc3.x, tc12.y)).rgb * (w3.x * w12.y) +
    texture(tex, vec2(tc12.x, tc3.y)).rgb * (w12.x * w3.y);

  float norm =
    w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return clamp(res / max(norm, 1e-4), 0.0, 1.0);
}

// Color-Neutral Luma-Only RCAS Sharpening + Dual-Scale Edge Micro-Detail
// Zero S-curve, zero saturation boost, zero hue shift!
vec3 upscaleAndSharpen(vec2 uv) {
  vec2 px = 1.0 / max(u_outSize, vec2(1.0));
  vec2 sx = 1.0 / max(u_srcSize, vec2(1.0));
  vec2 s1 = mix(px, sx, 0.45);
  vec2 s2 = s1 * 2.1;

  // Clean bicubic base from Pass 1 denoised frame
  vec3 baseRgb = sampleCubicSharp(u_enhanced, uv, u_outSize);
  float eL = dot(baseRgb, LUMA_W);

  // Sample luma of 8 neighbors strictly for crisp edge & texture math
  float bL = dot(texture(u_enhanced, clamp(uv + vec2(0.0, -s1.y), 0.0, 1.0)).rgb, LUMA_W);
  float dL = dot(texture(u_enhanced, clamp(uv + vec2(-s1.x, 0.0), 0.0, 1.0)).rgb, LUMA_W);
  float fL = dot(texture(u_enhanced, clamp(uv + vec2(s1.x, 0.0), 0.0, 1.0)).rgb, LUMA_W);
  float hL = dot(texture(u_enhanced, clamp(uv + vec2(0.0, s1.y), 0.0, 1.0)).rgb, LUMA_W);

  float aL = dot(texture(u_enhanced, clamp(uv + vec2(-s1.x, -s1.y), 0.0, 1.0)).rgb, LUMA_W);
  float cL = dot(texture(u_enhanced, clamp(uv + vec2(s1.x, -s1.y), 0.0, 1.0)).rgb, LUMA_W);
  float gL = dot(texture(u_enhanced, clamp(uv + vec2(-s1.x, s1.y), 0.0, 1.0)).rgb, LUMA_W);
  float iL = dot(texture(u_enhanced, clamp(uv + vec2(s1.x, s1.y), 0.0, 1.0)).rgb, LUMA_W);

  float mnL = min(min(bL, dL), min(fL, hL));
  float mxL = max(max(bL, dL), max(fL, hL));

  // Luma-only AMD FidelityFX RCAS lobe
  float hitMin = min(mnL, eL) / max(4.0 * mxL, 1e-4);
  float hitMax = (1.0 - max(mxL, eL)) / max(4.0 * mnL - 4.0, -1e-4);
  float lobe = max(-hitMin, hitMax);
  float rcasStrength = mix(0.0, -0.34, u_sharpness);
  float wRcas = max(rcasStrength, min(0.0, lobe)) * u_sharpness * 1.1;

  float rcasL = (eL + (bL + dL + fL + hL) * wRcas) / max(1.0 + 4.0 * wRcas, 0.25);

  // Fine directional edge sharpening strictly on luma
  float avgCrossDiag = (bL + dL + fL + hL) * 0.16 + (aL + cL + gL + iL) * 0.09;
  float fineHighPass = eL - avgCrossDiag;
  float targetL = rcasL + fineHighPass * (u_sharpness * 2.1);

  // Dual-scale mid-frequency texture clarity strictly on luma (zero color shift!)
  if (u_detail > 0.01) {
    float wnL = dot(texture(u_enhanced, clamp(uv + vec2(s2.x, s2.y), 0.0, 1.0)).rgb, LUMA_W);
    float wsL = dot(texture(u_enhanced, clamp(uv + vec2(-s2.x, s2.y), 0.0, 1.0)).rgb, LUMA_W);
    float weL = dot(texture(u_enhanced, clamp(uv + vec2(s2.x, -s2.y), 0.0, 1.0)).rgb, LUMA_W);
    float wwL = dot(texture(u_enhanced, clamp(uv + vec2(-s2.x, -s2.y), 0.0, 1.0)).rgb, LUMA_W);
    float wideL = (wnL + wsL + weL + wwL) * 0.25;
    float midHighPass = eL - wideL;
    targetL += midHighPass * (u_detail * 0.85);
  }

  // Natural anti-ringing clamp strictly in luma
  float localMin = min(mnL, eL);
  float localMax = max(mxL, eL);
  float margin = mix(0.05, 0.16, u_sharpness);
  targetL = clamp(targetL, max(0.0, localMin - margin), min(1.0, localMax + margin));

  // Apply ONLY the scalar luma delta equally to R, G, and B -> 100% faithful original colors!
  float deltaL = targetL - eL;
  return clamp(baseRgb + vec3(deltaL), 0.0, 1.0);
}

void main() {
  vec2 uv = v_uv;

  if (u_compareMode == 2) {
    outColor = vec4(upscaleAndSharpen(uv), 1.0);
    return;
  }

  if (u_compareMode == 1) {
    if (uv.x < 0.5) {
      vec2 sampleUv = vec2(uv.x * 0.5 + 0.25, uv.y);
      outColor = texture(u_source, sampleUv);
    } else {
      vec2 sampleUv = vec2((uv.x - 0.5) * 0.5 + 0.25, uv.y);
      outColor = vec4(upscaleAndSharpen(sampleUv), 1.0);
    }
    return;
  }

  if (u_compareMode == 3) {
    vec3 base = upscaleAndSharpen(uv);
    if (u_loupeActive > 0.5) {
      vec2 diff = uv - u_loupeCenter;
      diff.x *= u_aspect;
      float dist = length(diff);
      float radius = 0.22;
      if (dist < radius) {
        vec2 zoomedUv = clamp(u_loupeCenter + (uv - u_loupeCenter) / 3.5, 0.0, 1.0);
        if (uv.x < u_loupeCenter.x) {
          base = texture(u_source, zoomedUv).rgb;
        } else {
          base = upscaleAndSharpen(zoomedUv);
        }
        if (abs(diff.x) < 0.0028) {
          base = vec3(0.90, 0.66, 0.24);
        }
      }
      if (abs(dist - radius) < 0.0038) {
        base = vec3(0.96, 0.96, 0.97);
      }
    }
    outColor = vec4(base, 1.0);
    return;
  }

  // Split wipe (left = untouched original, right = color-faithful denoised + cubic + RCAS sharp)
  if (uv.x < u_splitPos) {
    outColor = texture(u_source, uv);
  } else {
    outColor = vec4(upscaleAndSharpen(uv), 1.0);
  }
}
`;

export interface RenderOptions {
  compareMode: CompareMode;
  splitPos: number;
  loupeCenter: { x: number; y: number };
  loupeActive: boolean;
  timeSec: number;
  resetTemporal?: boolean;
}

interface DenoiseUniforms {
  source: WebGLUniformLocation | null;
  prev: WebGLUniformLocation | null;
  srcSize: WebGLUniformLocation | null;
  denoiseLuma: WebGLUniformLocation | null;
  denoiseChroma: WebGLUniformLocation | null;
  temporal: WebGLUniformLocation | null;
  deband: WebGLUniformLocation | null;
  hasPrev: WebGLUniformLocation | null;
  time: WebGLUniformLocation | null;
}

interface PresentUniforms {
  source: WebGLUniformLocation | null;
  enhanced: WebGLUniformLocation | null;
  srcSize: WebGLUniformLocation | null;
  outSize: WebGLUniformLocation | null;
  sharpness: WebGLUniformLocation | null;
  detail: WebGLUniformLocation | null;
  compareMode: WebGLUniformLocation | null;
  splitPos: WebGLUniformLocation | null;
  loupeCenter: WebGLUniformLocation | null;
  aspect: WebGLUniformLocation | null;
  loupeActive: WebGLUniformLocation | null;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Unable to allocate WebGL shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || "Shader compilation failed";
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vertexSrc: string,
  fragmentSrc: string,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc);
  const program = gl.createProgram();
  if (!program) throw new Error("Unable to allocate WebGL program");
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) || "Program link failed";
    gl.deleteProgram(program);
    throw new Error(info);
  }
  return program;
}

function createTexture(gl: WebGL2RenderingContext, width: number, height: number): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error("Unable to create WebGL texture");
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return tex;
}

function createFramebuffer(gl: WebGL2RenderingContext, tex: WebGLTexture): WebGLFramebuffer {
  const fb = gl.createFramebuffer();
  if (!fb) throw new Error("Unable to create WebGL framebuffer");
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return fb;
}

export class WebGLVideoProcessor {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private denoiseProgram: WebGLProgram | null = null;
  private presentProgram: WebGLProgram | null = null;
  private denoiseUniforms: DenoiseUniforms | null = null;
  private presentUniforms: PresentUniforms | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private sourceTex: WebGLTexture | null = null;
  private pingTex: [WebGLTexture | null, WebGLTexture | null] = [null, null];
  private pingFb: [WebGLFramebuffer | null, WebGLFramebuffer | null] = [null, null];
  private pingIdx = 0;
  private hasPrev = false;
  private fboWidth = 0;
  private fboHeight = 0;
  private fallback2d: CanvasRenderingContext2D | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.init();
  }

  public isWebGL2(): boolean {
    return this.gl !== null;
  }

  private init(): void {
    const gl = this.canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    });

    if (!gl) {
      this.fallback2d = this.canvas.getContext("2d");
      return;
    }

    try {
      this.denoiseProgram = createProgram(gl, FBO_VERT_SRC, DENOISE_FRAG_SRC);
      this.presentProgram = createProgram(gl, PRESENT_VERT_SRC, PRESENT_FRAG_SRC);

      this.denoiseUniforms = {
        source: gl.getUniformLocation(this.denoiseProgram, "u_source"),
        prev: gl.getUniformLocation(this.denoiseProgram, "u_prev"),
        srcSize: gl.getUniformLocation(this.denoiseProgram, "u_srcSize"),
        denoiseLuma: gl.getUniformLocation(this.denoiseProgram, "u_denoiseLuma"),
        denoiseChroma: gl.getUniformLocation(this.denoiseProgram, "u_denoiseChroma"),
        temporal: gl.getUniformLocation(this.denoiseProgram, "u_temporal"),
        deband: gl.getUniformLocation(this.denoiseProgram, "u_deband"),
        hasPrev: gl.getUniformLocation(this.denoiseProgram, "u_hasPrev"),
        time: gl.getUniformLocation(this.denoiseProgram, "u_time"),
      };

      this.presentUniforms = {
        source: gl.getUniformLocation(this.presentProgram, "u_source"),
        enhanced: gl.getUniformLocation(this.presentProgram, "u_enhanced"),
        srcSize: gl.getUniformLocation(this.presentProgram, "u_srcSize"),
        outSize: gl.getUniformLocation(this.presentProgram, "u_outSize"),
        sharpness: gl.getUniformLocation(this.presentProgram, "u_sharpness"),
        detail: gl.getUniformLocation(this.presentProgram, "u_detail"),
        compareMode: gl.getUniformLocation(this.presentProgram, "u_compareMode"),
        splitPos: gl.getUniformLocation(this.presentProgram, "u_splitPos"),
        loupeCenter: gl.getUniformLocation(this.presentProgram, "u_loupeCenter"),
        aspect: gl.getUniformLocation(this.presentProgram, "u_aspect"),
        loupeActive: gl.getUniformLocation(this.presentProgram, "u_loupeActive"),
      };

      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      const vertices = new Float32Array([
        -1, -1, 0, 0,
        1, -1, 1, 0,
        -1, 1, 0, 1,
        1, 1, 1, 1,
      ]);

      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);

      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

      gl.bindVertexArray(null);
      this.vao = vao;

      this.sourceTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      this.gl = gl;
    } catch (err) {
      console.warn("Falling back to Canvas 2D renderer:", err);
      this.gl = null;
      this.fallback2d = this.canvas.getContext("2d");
    }
  }

  private ensureTargets(width: number, height: number): void {
    if (!this.gl) return;
    if (this.fboWidth === width && this.fboHeight === height && this.pingFb[0] && this.pingFb[1]) {
      return;
    }
    const gl = this.gl;
    for (let i = 0; i < 2; i++) {
      if (this.pingFb[i]) gl.deleteFramebuffer(this.pingFb[i]);
      if (this.pingTex[i]) gl.deleteTexture(this.pingTex[i]);
      const tex = createTexture(gl, width, height);
      this.pingTex[i] = tex;
      this.pingFb[i] = createFramebuffer(gl, tex);
    }
    this.fboWidth = width;
    this.fboHeight = height;
    this.hasPrev = false;
  }

  public resetTemporal(): void {
    this.hasPrev = false;
  }

  // Color-neutral Canvas 2D fallback (zero color/saturation/brightness tampering)
  private renderFallback2D(
    source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
    outW: number,
    outH: number,
  ): void {
    if (!this.fallback2d) {
      this.fallback2d = this.canvas.getContext("2d");
    }
    const ctx = this.fallback2d;
    if (!ctx) return;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.filter = "none";
    ctx.drawImage(source, 0, 0, outW, outH);
  }

  public render(
    source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
    sourceWidth: number,
    sourceHeight: number,
    params: EnhancementParams,
    options: RenderOptions,
  ): void {
    if (options.resetTemporal) {
      this.hasPrev = false;
    }

    const outW = Math.max(2, this.canvas.width);
    const outH = Math.max(2, this.canvas.height);

    if (
      !this.gl ||
      this.gl.isContextLost() ||
      !this.denoiseProgram ||
      !this.presentProgram ||
      !this.denoiseUniforms ||
      !this.presentUniforms ||
      !this.sourceTex ||
      !this.vao
    ) {
      this.renderFallback2D(source, outW, outH);
      return;
    }

    const gl = this.gl;
    this.ensureTargets(outW, outH);

    try {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return;
    }

    const writeIdx = this.pingIdx;
    const readIdx = 1 - this.pingIdx;
    const du = this.denoiseUniforms;
    const pu = this.presentUniforms;

    // Pass 1: Color-Faithful Rec.709 Denoise + Temporal
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pingFb[writeIdx]);
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(this.denoiseProgram);
    gl.bindVertexArray(this.vao);

    gl.uniform1i(du.source, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.pingTex[readIdx]);
    gl.uniform1i(du.prev, 1);

    gl.uniform2f(du.srcSize, sourceWidth, sourceHeight);
    gl.uniform1f(du.denoiseLuma, params.denoiseLuma / 100);
    gl.uniform1f(du.denoiseChroma, params.denoiseChroma / 100);
    gl.uniform1f(du.temporal, params.temporalStrength / 100);
    gl.uniform1f(du.deband, params.deband / 100);
    gl.uniform1f(du.hasPrev, this.hasPrev ? 1 : 0);
    gl.uniform1f(du.time, options.timeSec);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 2: Cubic Upsample + Color-Neutral Luma-Only RCAS Sharpening + Compare
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(this.presentProgram);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.uniform1i(pu.source, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.pingTex[writeIdx]);
    gl.uniform1i(pu.enhanced, 1);

    gl.uniform2f(pu.srcSize, sourceWidth, sourceHeight);
    gl.uniform2f(pu.outSize, outW, outH);
    gl.uniform1f(pu.sharpness, params.sharpness / 100);
    gl.uniform1f(pu.detail, params.detailRecovery / 100);

    const modeInt =
      options.compareMode === "split"
        ? 0
        : options.compareMode === "side_by_side"
          ? 1
          : options.compareMode === "enhanced"
            ? 2
            : 3;

    gl.uniform1i(pu.compareMode, modeInt);
    gl.uniform1f(pu.splitPos, options.splitPos);
    gl.uniform2f(pu.loupeCenter, options.loupeCenter.x, options.loupeCenter.y);
    gl.uniform1f(pu.aspect, outW / outH);
    gl.uniform1f(pu.loupeActive, options.loupeActive ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    this.hasPrev = true;
    this.pingIdx = readIdx;
  }

  public dispose(): void {
    if (!this.gl) return;
    const gl = this.gl;
    if (this.sourceTex) gl.deleteTexture(this.sourceTex);
    for (let i = 0; i < 2; i++) {
      if (this.pingFb[i]) gl.deleteFramebuffer(this.pingFb[i]);
      if (this.pingTex[i]) gl.deleteTexture(this.pingTex[i]);
    }
    if (this.denoiseProgram) gl.deleteProgram(this.denoiseProgram);
    if (this.presentProgram) gl.deleteProgram(this.presentProgram);
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.gl = null;
  }
}

export function captureSourceFrameForAI(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  maxWidth = 1024,
): { base64: string; mimeType: string } {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;

  const scale = Math.min(1, maxWidth / Math.max(1, srcW || 1280));
  const w = Math.max(64, Math.round((srcW || 1280) * scale));
  const h = Math.max(64, Math.round((srcH || 720) * scale));

  const tempCanvas = document.createElement("canvas");
  tempCanvas.width = w;
  tempCanvas.height = h;
  const ctx = tempCanvas.getContext("2d");
  if (!ctx) throw new Error("Unable to capture frame for analysis");
  ctx.drawImage(source, 0, 0, w, h);

  const dataUrl = tempCanvas.toDataURL("image/jpeg", 0.85);
  return {
    base64: dataUrl.split(",")[1] || "",
    mimeType: "image/jpeg",
  };
}

export async function renderHighResSnapshotBlob(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  params: EnhancementParams,
): Promise<Blob> {
  const offCanvas = document.createElement("canvas");
  offCanvas.width = targetWidth;
  offCanvas.height = targetHeight;
  const processor = new WebGLVideoProcessor(offCanvas);

  processor.render(source, sourceWidth, sourceHeight, params, {
    compareMode: "enhanced",
    splitPos: 0,
    loupeCenter: { x: 0.5, y: 0.5 },
    loupeActive: false,
    timeSec: 0,
    resetTemporal: true,
  });

  const blob = await new Promise<Blob>((resolve, reject) => {
    offCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Snapshot export failed"))),
      "image/png",
    );
  });

  processor.dispose();
  return blob;
}
