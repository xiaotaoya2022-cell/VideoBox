/**
 * 「解析」按钮冲击波（视频同款六层光学效果）：
 * 1. 页面快照：触发瞬间截取当前窗口快照作为折射底图（快照与真实画面逐像素一致，波带外完全透明露出真实界面）
 * 2. 透镜扭曲：波前外侧拉伸、内侧压缩，叠加轻微热流扰动
 * 3. 通道分离：红/蓝通道相对绿通道 ±8% 位移色散
 * 4. 色环：四道色环沿波前滞后方向平滑过渡，随扩散渐隐；四套配色 Aurora/Halo/Frost/Spark 每次解析轮换
 * 5. 边缘折射：波前抵达窗口边缘时内容像透过玻璃斜边一样向边缘轻微拉伸，最外窗框保持不变
 * 6. 边线反光：波前经过时分割线与描边短暂提亮（快照梯度近似）
 */
import { isReduceMotionActive } from '../hooks/useReduceMotion';
import { SHOCKWAVE_DURATION_MS, shockwaveEase } from './shockwaveCurve';

type SnapshotPayload = { dataUrl: string; width: number; height: number };

interface Palette {
  name: string;
  colors: [number[], number[], number[], number[]];
}

const PALETTES: Palette[] = [
  // Aurora：蓝紫粉桃
  { name: 'Aurora', colors: [[0.42, 0.56, 1.0], [0.62, 0.48, 1.0], [1.0, 0.58, 0.82], [1.0, 0.72, 0.62]] },
  // Halo：橙黄
  { name: 'Halo', colors: [[1.0, 0.54, 0.20], [1.0, 0.72, 0.24], [1.0, 0.86, 0.46], [1.0, 0.62, 0.28]] },
  // Frost：薄荷绿
  { name: 'Frost', colors: [[0.34, 0.86, 0.84], [0.46, 0.92, 0.76], [0.60, 0.86, 1.0], [0.44, 0.72, 0.96]] },
  // Spark：紫金
  { name: 'Spark', colors: [[0.54, 0.36, 1.0], [0.78, 0.46, 0.96], [1.0, 0.72, 0.32], [1.0, 0.84, 0.52]] }
];

const VERT = [
  'attribute vec2 aPos;',
  'varying vec2 vUv;',
  'void main() {',
  '  vUv = aPos * 0.5 + 0.5;',
  '  gl_Position = vec4(aPos, 0.0, 1.0);',
  '}'
].join('\n');

const FRAG = [
  'precision highp float;',
  'varying vec2 vUv;',
  'uniform sampler2D uSnap;',
  'uniform vec2 uRes;',
  'uniform vec2 uOrigin;',
  'uniform float uT;',
  'uniform float uClock;',
  'uniform float uDark;',
  'uniform vec3 uC0;',
  'uniform vec3 uC1;',
  'uniform vec3 uC2;',
  'uniform vec3 uC3;',
  'float hash21(vec2 p) {',
  '  p = fract(p * vec2(123.34, 456.21));',
  '  p += dot(p, p + 45.32);',
  '  return fract(p.x * p.y);',
  '}',
  'float vnoise(vec2 p) {',
  '  vec2 i = floor(p);',
  '  vec2 f = fract(p);',
  '  f = f * f * (3.0 - 2.0 * f);',
  '  float a = hash21(i);',
  '  float b = hash21(i + vec2(1.0, 0.0));',
  '  float c = hash21(i + vec2(0.0, 1.0));',
  '  float d = hash21(i + vec2(1.0, 1.0));',
  '  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);',
  '}',
  'float fbm2(vec2 p) {',
  '  return 0.62 * vnoise(p) + 0.38 * vnoise(p * 2.03 + vec2(11.7, 5.3));',
  '}',
  'float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }',
  'vec3 palAt(float u) {',
  '  vec3 c = mix(uC0, uC1, smoothstep(0.0, 0.34, u));',
  '  c = mix(c, uC2, smoothstep(0.30, 0.64, u));',
  '  c = mix(c, uC3, smoothstep(0.60, 0.96, u));',
  '  return c;',
  '}',
  'void main() {',
  '  vec2 res = max(uRes, vec2(1.0));',
  '  vec2 px = vUv * res;',
  '  vec2 rel = px - uOrigin;',
  '  float d = length(rel);',
  '  vec2 dir = d > 0.0001 ? rel / d : vec2(0.0);',
  '  float maxR = max(max(length(uOrigin), length(uOrigin - vec2(res.x, 0.0))), max(length(uOrigin - vec2(0.0, res.y)), length(uOrigin - res)));',
  '  float t = clamp(uT, 0.0, 1.0);', // 曲线缓出后的状态机进度（由 JS 侧 shockwaveEase 驱动）
  '  float clock = clamp(uClock, 0.0, 1.0);', // 线性时钟：只用于首尾包络，避免缓出曲线让渐隐提前结束
  '  float ease = t;',
  '  float R = maxR * 1.06 * ease;',
  '  float sd = d - R;',
  '  float fade = smoothstep(0.0, 0.04, clock) * (1.0 - smoothstep(0.64, 1.0, clock));',
  // 透镜带：sd>0 外侧拉伸、sd<0 内侧压缩
  '  float waveBand = exp(-pow(sd / 145.0, 2.0));',
  '  float prof = clamp(sd / 135.0, -1.0, 1.0) * exp(-pow(sd / 150.0, 2.0));',
  '  vec2 wob = vec2(fbm2(px * 0.0055 + vec2(2.0, t * 3.0)) - 0.5, fbm2(px * 0.0055 + vec2(7.1, -t * 3.0)) - 0.5);',
  '  float edgeDist = min(min(px.x, res.x - px.x), min(px.y, res.y - px.y));',
  '  float frameMask = smoothstep(2.0, 12.0, edgeDist);',
  // 边缘折射：波前到达边缘时内容向窗口边缘轻微拉伸
  '  float nearEdge = smoothstep(64.0, 0.0, edgeDist);',
  '  float ringNear = exp(-pow(sd / 205.0, 2.0));',
  '  vec2 eDir = normalize(px - res * 0.5 + vec2(0.0001));',
  '  vec2 disp = dir * (prof * 30.0) + wob * (10.0 * waveBand);',
  '  disp += eDir * (nearEdge * ringNear * 10.0);',
  '  disp *= fade * frameMask;',
  // 通道分离：红/蓝相对绿 ±8%
  '  float chromaMask = waveBand * fade;',
  '  vec2 uvBase = vUv - disp / res;',
  '  vec2 uvR = clamp(vUv - (disp + disp * 0.08 * chromaMask) / res, 0.0, 1.0);',
  '  vec2 uvG = clamp(uvBase, 0.0, 1.0);',
  '  vec2 uvB = clamp(vUv - (disp - disp * 0.08 * chromaMask) / res, 0.0, 1.0);',
  '  vec3 samp = vec3(texture2D(uSnap, uvR).r, texture2D(uSnap, uvG).g, texture2D(uSnap, uvB).b);',
  // 四道色环：波前之后宽幅柔光带，沿滞后方向平滑过渡、随扩散渐隐
  '  float washBand = exp(-pow((sd + 72.0) / 235.0, 2.0));',
  '  float angle = atan(rel.y, rel.x);',
  '  float n = fbm2(vec2(angle * 2.1, t * 2.2) + px * 0.0014);',
  '  float palU = clamp((-sd + 42.0) / 250.0 + (n - 0.5) * 0.16, 0.0, 1.0);',
  '  vec3 pc = palAt(palU);',
  // 边线反光：分割线与描边短暂提亮
  '  float l0 = lum(samp);',
  '  float lx = lum(texture2D(uSnap, clamp(uvG + vec2(1.5 / res.x, 0.0), 0.0, 1.0)).rgb);',
  '  float ly = lum(texture2D(uSnap, clamp(uvG + vec2(0.0, 1.5 / res.y), 0.0, 1.0)).rgb);',
  '  float edgeLine = smoothstep(0.03, 0.18, abs(lx - l0) + abs(ly - l0));',
  '  float lineBoost = edgeLine * waveBand * fade * (0.72 + 0.5 * n);',
  '  float washAmt = clamp(washBand * fade * (0.72 + 0.46 * n), 0.0, 1.0);',
  '  vec3 col = samp;',
  '  if (uDark > 0.5) {',
  '    col += pc * (washAmt * 0.17);',
  '    col += vec3(0.86, 0.92, 1.0) * (lineBoost * 0.32);',
  '    col += vec3(1.0) * (waveBand * fade * 0.03);',
  '  } else {',
  '    vec3 tint = mix(pc, vec3(1.0), 0.42);',
  '    col = mix(col, tint, washAmt * 0.50);',
  '    col += vec3(1.0) * (lineBoost * 0.30);',
  '    col = clamp(col, 0.0, 1.0);',
  '  }',
  // 窗框反光（最外几像素只提亮不位移）
  '  float rim = smoothstep(9.0, 0.0, edgeDist) * exp(-pow(sd / 215.0, 2.0)) * fade;',
  '  col = mix(col, vec3(1.0), rim * (uDark > 0.5 ? 0.28 : 0.42));',
  // 只在波带内绘制，其余完全透明露出真实界面
  '  float m = clamp(max(waveBand, washBand) * fade, 0.0, 1.0);',
  '  float alpha = smoothstep(0.03, 0.42, m);',
  '  alpha = max(alpha, rim * 0.85);',
  '  alpha *= smoothstep(0.0, 1.5, edgeDist);',
  '  gl_FragColor = vec4(col * alpha, alpha);',
  '}'
].join('\n');

const PALETTE_ORDER = ['Aurora', 'Halo', 'Frost', 'Spark'] as const;
let paletteCursor = 0;

let cachedSnapshot: { promise: Promise<SnapshotPayload | null>; at: number } | null = null;
let activeOverlay: { stop: () => void } | null = null;

function requestSnapshot(): Promise<SnapshotPayload | null> {
  const now = Date.now();
  if (cachedSnapshot && now - cachedSnapshot.at < 1500) return cachedSnapshot.promise;
  let promise: Promise<SnapshotPayload | null>;
  try {
    promise = window.videobox.captureWindowSnapshot().catch(() => null);
  } catch {
    promise = Promise.resolve(null);
  }
  cachedSnapshot = { promise, at: now };
  return promise;
}

/** 在解析按钮 pointerdown 时预热：提前抓取页面快照，点击时几乎零延迟起波 */
export function prewarmParseShockwave(): void {
  if (isReduceMotionActive()) return;
  void requestSnapshot();
}

function reduceMotionOn(): boolean {
  try {
    if (document.documentElement.dataset.vbReduceMotion === 'true') return true;
    if (document.documentElement.dataset.vbReduceMotion === 'false') return false;
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

/**
 * 在解析按钮处释放一次全窗冲击波。
 * @param anchor 解析按钮元素（取按钮中心作为波源；缺省取视口中心）
 */
export function triggerParseShockwave(anchor?: Element | null): void {
  if (reduceMotionOn()) return;
  let originX = window.innerWidth / 2;
  let originY = window.innerHeight / 2;
  if (anchor && typeof anchor.getBoundingClientRect === 'function') {
    const r = anchor.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      originX = (r.left + r.right) / 2;
      originY = (r.top + r.bottom) / 2;
    }
  }
  const snapshotPromise = requestSnapshot();
  // 触发后缓存作废，避免下一次解析用到旧页面快照
  void snapshotPromise.finally(() => {
    if (cachedSnapshot && cachedSnapshot.promise === snapshotPromise) cachedSnapshot = null;
  });

  void snapshotPromise.then(async (snap) => {
    if (!snap || !snap.dataUrl) return;
    const img = await loadImage(snap.dataUrl);
    if (!img) return;
    activeOverlay?.stop();
    activeOverlay = play(img, originX, originY);
  });
}

function play(img: HTMLImageElement, originX: number, originY: number): { stop: () => void } {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('data-vb-parse-shockwave', '1');
  canvas.style.cssText =
    'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;background:transparent;';
  document.body.appendChild(canvas);

  const cleanup = (): void => {
    try {
      canvas.remove();
    } catch {
      /* ignore */
    }
    if (activeOverlay === handle) activeOverlay = null;
  };
  const handle = { stop: cleanup };

  let raf = 0;
  const finish = (): void => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    cleanup();
  };

  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false
    });
  } catch {
    gl = null;
  }
  if (!gl) {
    cleanup();
    return handle;
  }
  const g = gl;

  const vs = compile(gl, g.VERTEX_SHADER, VERT);
  const fs = compile(gl, g.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) {
    cleanup();
    return handle;
  }
  const program = g.createProgram();
  if (!program) {
    cleanup();
    return handle;
  }
  g.attachShader(program, vs);
  g.attachShader(program, fs);
  g.linkProgram(program);
  if (!g.getProgramParameter(program, g.LINK_STATUS)) {
    cleanup();
    return handle;
  }
  g.useProgram(program);

  const buf = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
  const loc = g.getAttribLocation(program, 'aPos');
  g.enableVertexAttribArray(loc);
  g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);

  const tex = g.createTexture();
  g.activeTexture(g.TEXTURE0);
  g.bindTexture(g.TEXTURE_2D, tex);
  g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
  g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, img);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);

  const uSnap = g.getUniformLocation(program, 'uSnap');
  const uRes = g.getUniformLocation(program, 'uRes');
  const uOrigin = g.getUniformLocation(program, 'uOrigin');
  const uT = g.getUniformLocation(program, 'uT');
  const uClock = g.getUniformLocation(program, 'uClock');
  const uDark = g.getUniformLocation(program, 'uDark');
  const uCs = [
    g.getUniformLocation(program, 'uC0'),
    g.getUniformLocation(program, 'uC1'),
    g.getUniformLocation(program, 'uC2'),
    g.getUniformLocation(program, 'uC3')
  ];
  g.uniform1i(uSnap, 0);

  const paletteName = PALETTE_ORDER[paletteCursor % PALETTE_ORDER.length];
  paletteCursor += 1;
  const palette = PALETTES.find((p) => p.name === paletteName) || PALETTES[0];
  const isDark = document.documentElement.dataset.vbTheme === 'dark';
  g.uniform1f(uDark, isDark ? 1 : 0);
  palette.colors.forEach((c, i) => {
    g.uniform3f(uCs[i], c[0], c[1], c[2]);
  });

  let cssW = 1;
  let cssH = 1;
  const resize = (): void => {
    cssW = Math.max(1, window.innerWidth);
    cssH = Math.max(1, window.innerHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    g.viewport(0, 0, canvas.width, canvas.height);
    g.uniform2f(uRes, cssW, cssH);
    // WebGL 的 y 轴向上：把视口坐标的按钮中心换到 GL 坐标
    g.uniform2f(uOrigin, originX, cssH - originY);
  };
  resize();

  const startedAt = performance.now();
  const frame = (now: number): void => {
    const elapsed = now - startedAt;
    const raw = Math.min(1, Math.max(0, elapsed / SHOCKWAVE_DURATION_MS));
    // 状态机速度统一走参考图的指数缓出曲线：起手迅猛、随后渐近贴近终点
    const progress = shockwaveEase(raw);
    if (canvas.width !== Math.round(cssW * Math.min(2, window.devicePixelRatio || 1))) resize();
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    g.uniform1f(uT, progress);
    g.uniform1f(uClock, raw);
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
    if (raw >= 1) {
      finish();
      return;
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return handle;
}