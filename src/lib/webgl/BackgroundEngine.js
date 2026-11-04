import { fluidShader } from "./shaders/fluid.js";
import { grain, surfaceHash } from "./shaders/grain.js";

const vertexShader = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const heightFunction = `
uniform sampler2D uLogo;
uniform float uLogoAmount;

mat2 rotate(float a) {
  return mat2(cos(a), sin(a), -sin(a), cos(a));
}

// rilievo del logo: estrusione "infinita" — il marchio cola e si riforma
// di continuo (domain warp temporale), deformato anche dal fluido del mouse
float logoRelief(vec2 pixel) {
  float side = 0.74 * min(uResolution.x, uResolution.y);
  vec2 q = (pixel - 0.5 * uResolution) / side;
#ifdef FLUID
  q -= fluidAt(pixel / uResolution) * uDistortion * 0.3;
#endif
  vec2 luv = vec2(q.x + 0.5, 0.5 - q.y);
  if (luv.x < 0.0 || luv.x > 1.0 || luv.y < 0.0 || luv.y > 1.0) return 0.0;
  float m = texture(uLogo, luv).r;
  m = m * m * (3.0 - 2.0 * m); // smoothstep sul fianco dell'estrusione
  // solo un respiro lieve dello spessore, niente deformazione
  return m * (0.95 + 0.05 * sin(uTime * 0.8));
}

float height(vec2 pixel) {
  vec2 U = 1.5 * (pixel - 0.5 * uResolution) / uResolution.y;
#ifdef FLUID
  U -= fluidAt(pixel / uResolution) * uDistortion;
#endif
  vec2 U0 = U;
  float t = uTime;

  U *= rotate(1.0 - 0.5 * t);
  U.x += 0.6 * cos(3.0 * U.x + 0.2) * exp(-2.0 * dot(U, U));
  U *= rotate(1.0 + t);
  for (int i = 0; i < 3; i++) {
    U.y += 0.2 * U.x * cos(3.0 * U.x + 0.2) * exp(-2.0 * dot(U, U));
  }
  U *= rotate(1.0 - t);
  for (int i = 0; i < 4; i++) {
    U.x += 0.2 * cos(3.0 * U.y + 0.2) * exp(-2.0 * dot(U, U));
  }
  U *= rotate(1.0 + t);
  U += 0.6 * cos(3.0 * U.x + 0.2) * exp(-2.0 * dot(U, U));

  float h = exp(-0.5 * dot(U0, U0))
    * (exp(-3.0 * U.x * U.x) * exp(6.0 * U.x) - exp(-3.0 * U.y * U.y) * exp(4.0 * U.y));

  float m = logoRelief(pixel) * uLogoAmount;
  return h * (1.0 - 0.65 * m) + 1.5 * m;
}
`;

const heightShader = (defines) => `#version 300 es
precision highp float;
${defines}

uniform vec2 uResolution;
uniform float uTime;
uniform sampler2D uFluid;
uniform float uDistortion;

out vec4 outColor;

vec2 fluidAt(vec2 uv) {
  vec2 size = vec2(textureSize(uFluid, 0));
  vec2 p = uv * size - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (-f3 + 3.0 * f2 - 3.0 * f + 1.0) / 6.0;
  vec2 w1 = (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0;
  vec2 w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / size;
  vec2 h1 = (i + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * texture(uFluid, h0).xy + g1.x * texture(uFluid, vec2(h1.x, h0.y)).xy)
       + g1.y * (g0.x * texture(uFluid, vec2(h0.x, h1.y)).xy + g1.x * texture(uFluid, h1).xy);
}

${heightFunction}

void main() {
  outColor = vec4(height(gl_FragCoord.xy), 0.0, 0.0, 1.0);
}
`;

const lightingShader = (defines) => `#version 300 es
precision highp float;
${defines}

#define MAX_SAMPLES 16

uniform vec2 uResolution;
uniform float uTime;
uniform float uFrame;
uniform float uBlend;
uniform float uRoughness;
uniform int uSamples;
uniform sampler2D uPrevious;
uniform vec3 uAmbient;
uniform vec3 uKey;
uniform vec3 uRim;

out vec4 outColor;

${surfaceHash}

#ifdef HEIGHT_TEXTURE
uniform sampler2D uHeight;

float heightAt(vec2 pixel) {
  ivec2 p = clamp(ivec2(pixel), ivec2(0), ivec2(uResolution) - 1);
  return texelFetch(uHeight, p, 0).r;
}
#else
${heightFunction}

float heightAt(vec2 pixel) {
  return height(pixel);
}
#endif

vec3 light(vec3 normal) {
  vec3 col = uAmbient * exp(-max(dot(normal, normalize(vec3(1.0))), 0.0));
  col += uKey * exp(-15.0 * max(1.0 - dot(normal, normalize(vec3(-1.0, 1.0, 1.0))), 0.0));
  col += uRim * exp(-15.0 * max(1.0 - dot(normal, normalize(vec3(1.0, -1.0, 1.0))), 0.0));
  return col;
}

void main() {
  vec2 U = gl_FragCoord.xy;

  vec2 slope = vec2(
    heightAt(U + vec2(1.0, 0.0)) - heightAt(U - vec2(1.0, 0.0)),
    heightAt(U + vec2(0.0, 1.0)) - heightAt(U - vec2(0.0, 1.0))
  );
  slope *= uResolution.y / 720.0;
  vec3 normal = normalize(vec3(slope, 0.1));

  vec3 col = vec3(0.0);
  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (i >= uSamples) break;
    vec3 jitter = hash(vec4(U, uTime, uFrame * float(uSamples) + float(i))).xyz * 2.0 - 1.0;
    col += light(normal + uRoughness * jitter);
  }
  col /= float(uSamples);

  vec3 previous = texelFetch(uPrevious, ivec2(U), 0).rgb;
  outColor = vec4(mix(previous, col, uBlend), 1.0);
}
`;

const displayShader = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform float uExposure;
uniform float uGrainAmount;
uniform float uGrainSize;
uniform float uGrainFps;
uniform float uGrainShadows;
uniform float uGrainChroma;
uniform float uFlash;
uniform float uBurn;
uniform vec2 uBurnSeed;
uniform float uBurnAngle;
uniform sampler2D uImage;

out vec4 outColor;

${grain}

void main() {
  vec3 color = uExposure * texture(uImage, gl_FragCoord.xy / uResolution).rgb;

  // flash di luce: esposizione che spara e rientra, contenuta
  color *= 1.0 + uFlash * 1.3;

  // film burn: fasci di luce sottili + peletti (filamenti capillari)
  if (uBurn > 0.001) {
    vec2 asp = vec2(uResolution.x / uResolution.y, 1.0);
    vec2 q = (gl_FragCoord.xy / uResolution - uBurnSeed) * asp;
    vec2 dir = vec2(cos(uBurnAngle), sin(uBurnAngle));
    float along = dot(q, dir);
    float perp = dot(q, vec2(-dir.y, dir.x));

    // fascio principale: sottile, lungo, con lieve ondulazione
    float bend = perp + 0.012 * sin(along * 16.0 + uTime * 2.0);
    float beam = exp(-bend * bend * 2600.0) * exp(-along * along * 1.2);
    float flicker = 0.8 + 0.2 * sin(uTime * 31.0 + along * 40.0);
    color += uBurn * flicker * vec3(1.0, 0.74, 0.46) * beam * 2.2;

    // secondo fascio incrociato, più debole e più fine
    vec2 dir2 = vec2(cos(uBurnAngle + 2.3), sin(uBurnAngle + 2.3));
    float along2 = dot(q, dir2);
    float perp2 = dot(q, vec2(-dir2.y, dir2.x)) + 0.01 * sin(along2 * 22.0 - uTime * 1.6);
    float beam2 = exp(-perp2 * perp2 * 5200.0) * exp(-along2 * along2 * 1.6);
    color += uBurn * vec3(0.95, 0.82, 0.62) * beam2 * 1.3;

    // peletti: capelli di luce sottilissimi intorno al fascio
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      float off = (fi - 2.0) * 0.028 + 0.006 * sin(uTime * 0.7 + fi * 5.0);
      float wig = 0.006 * sin(along * (34.0 + fi * 13.0) + fi * 9.0 + uTime * 1.2);
      float dh = perp + off + wig;
      float hair = exp(-dh * dh * 30000.0) * exp(-along * along * (1.8 + fi * 0.8));
      color += uBurn * vec3(1.0, 0.88, 0.68) * hair * (0.85 - fi * 0.12);
    }
  }

  // soft clip filmico quando brucia
  float roll = max(uFlash, uBurn * 0.7);
  color = mix(color, 1.0 - exp(-color * 1.7), roll * 0.5);

  color = filmGrain(color, uTime, uGrainAmount * (1.0 + roll * 1.5), uGrainSize, uGrainFps, uGrainShadows, uGrainChroma);
  outColor = vec4(color, 1.0);
}
`;

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => channel / 255);
}

function createProgram(gl, fragmentSource) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexShader],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn(gl.getShaderInfoLog(shader));
      return null;
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn(gl.getProgramInfoLog(program));
    return null;
  }
  return program;
}

export class BackgroundEngine {
  #engine;

  constructor(canvas, config) {
    this.#engine = mount(canvas, config);
  }

  setLogo(amount) {
    this.#engine.setLogo?.(amount);
  }

  dispose() {
    this.#engine.dispose();
  }
}

const idle = { dispose() {} };

function mount(canvas, config) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "high-performance",
  });
  if (!gl) return idle;

  const floatTargets = gl.getExtension("EXT_color_buffer_float");
  const halfFloatTargets = floatTargets || gl.getExtension("EXT_color_buffer_half_float");
  const defines = floatTargets ? "#define HEIGHT_TEXTURE" : "";

  const heightProgram = floatTargets
    ? createProgram(gl, heightShader(`${defines}\n#define FLUID`))
    : null;
  const fluidProgram = floatTargets ? createProgram(gl, fluidShader) : null;
  const lighting = createProgram(gl, lightingShader(defines));
  const display = createProgram(gl, displayShader);
  if (!lighting || !display || (floatTargets && (!heightProgram || !fluidProgram))) {
    for (const program of [heightProgram, fluidProgram, lighting, display])
      gl.deleteProgram(program);
    return idle;
  }

  const controller = new AbortController();
  const { signal } = controller;
  const observers = [];

  const locate = (program, names) =>
    Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)]));
  const lightingUniforms = locate(lighting, [
    "uResolution",
    "uTime",
    "uFrame",
    "uBlend",
    "uRoughness",
    "uSamples",
    "uPrevious",
    "uHeight",
    "uAmbient",
    "uKey",
    "uRim",
  ]);
  const heightUniforms =
    heightProgram && locate(heightProgram, ["uResolution", "uTime", "uFluid", "uDistortion"]);
  const fluidUniforms =
    fluidProgram &&
    locate(fluidProgram, [
      "uResolution",
      "uPrevious",
      "uMouse",
      "uMouseActive",
      "uScale",
      "uBrushSize",
      "uBrushStrength",
      "uDecay",
      "uPressureDecay",
      "uStopDecay",
    ]);
  const displayUniforms = locate(display, [
    "uResolution",
    "uTime",
    "uExposure",
    "uImage",
    "uGrainAmount",
    "uGrainSize",
    "uGrainFps",
    "uGrainShadows",
    "uGrainChroma",
    "uFlash",
    "uBurn",
    "uBurnSeed",
    "uBurnAngle",
  ]);

  gl.useProgram(lighting);
  gl.uniform1i(lightingUniforms.uPrevious, 0);
  gl.uniform1i(lightingUniforms.uHeight, 1);
  gl.uniform3fv(lightingUniforms.uAmbient, hexToRgb(config.ambient));
  gl.uniform3fv(lightingUniforms.uKey, hexToRgb(config.keyLight));
  gl.uniform3fv(lightingUniforms.uRim, hexToRgb(config.rim));
  gl.useProgram(display);
  gl.uniform1i(displayUniforms.uImage, 0);
  gl.uniform1f(displayUniforms.uExposure, config.exposure);

  function applySurface() {
    const { roughness, samples, blend } = config.surface;
    gl.useProgram(lighting);
    gl.uniform1f(lightingUniforms.uRoughness, roughness);
    gl.uniform1i(lightingUniforms.uSamples, Math.min(Math.max(Math.round(samples), 1), 16));
    gl.uniform1f(lightingUniforms.uBlend, blend);
  }
  applySurface();

  function applyGrain() {
    const { amount, size, fps, shadows, chroma } = config.grain;
    gl.useProgram(display);
    gl.uniform1f(displayUniforms.uGrainAmount, amount);
    gl.uniform1f(displayUniforms.uGrainSize, size);
    gl.uniform1f(displayUniforms.uGrainFps, fps);
    gl.uniform1f(displayUniforms.uGrainShadows, shadows);
    gl.uniform1f(displayUniforms.uGrainChroma, chroma);
  }
  applyGrain();

  if (fluidProgram) {
    gl.useProgram(heightProgram);
    gl.uniform1i(heightUniforms.uFluid, 2);
    gl.useProgram(fluidProgram);
    gl.uniform1i(fluidUniforms.uPrevious, 3);
  }

  // estrusione del logo: texture su unità 4, nel programma che calcola l'altezza
  const logoProgram = heightProgram || lighting;
  const logoUniforms = locate(logoProgram, ["uLogo", "uLogoAmount"]);
  const logoTexture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE4);
  gl.bindTexture(gl.TEXTURE_2D, logoTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
  gl.activeTexture(gl.TEXTURE0); // l'unità 4 resta riservata al logo, mai ribindata altrove
  gl.useProgram(logoProgram);
  gl.uniform1i(logoUniforms.uLogo, 4);
  gl.uniform1f(logoUniforms.uLogoAmount, 0);
  if (config.logoSrc) {
    const logoImage = new Image();
    logoImage.onload = () => {
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, logoTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, logoImage);
      gl.activeTexture(gl.TEXTURE0);
    };
    logoImage.src = config.logoSrc;
  }
  let logoTarget = config.logoAmount ?? 0;
  let logoCurrent = 0;

  // dream mode: flash di luce, film burn e cambio di shade a ogni flash
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const palettes = (
    config.palettes || [{ ambient: config.ambient, keyLight: config.keyLight, rim: config.rim }]
  ).map((p) => [hexToRgb(p.ambient), hexToRgb(p.keyLight), hexToRgb(p.rim)]);
  const [flashMin, flashMax] = config.flashEvery || [6000, 14000];
  let paletteIndex = 0;
  const colorCurrent = palettes[0].map((c) => [...c]);
  let colorTarget = palettes[0];
  let flashAt = -1e9;
  let nextFlash = performance.now() + 3500 + Math.random() * 4000;
  let burnSeed = [0.5, 1.05];
  let burnAngle = -1.1;

  let fluidScale = 1;

  function applyFluid() {
    if (!fluidProgram) return;
    const { brushSize, brushStrength, distortion, decay, trail, stopDecay } = config.fluid;
    gl.useProgram(fluidProgram);
    gl.uniform1f(fluidUniforms.uScale, fluidScale);
    gl.uniform1f(fluidUniforms.uBrushSize, Math.max(brushSize, 0.01));
    gl.uniform1f(fluidUniforms.uBrushStrength, brushStrength);
    gl.uniform1f(fluidUniforms.uDecay, decay);
    gl.uniform1f(fluidUniforms.uPressureDecay, trail);
    gl.uniform1f(fluidUniforms.uStopDecay, stopDecay);
    gl.useProgram(heightProgram);
    gl.uniform1f(heightUniforms.uDistortion, (0.375 * distortion) / fluidScale);
  }

  let targets = [];
  let heightTarget = null;
  const lightingSize = { width: 1, height: 1 };

  let fluidTargets = [];
  const fluidSize = { width: 0, height: 0 };

  const formats = {
    rgba16f: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR],
    rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR],
    r32f: [gl.R32F, gl.RED, gl.FLOAT, gl.NEAREST],
  };

  function createTarget(width, height, format, wrap = gl.CLAMP_TO_EDGE) {
    const [internalFormat, layout, type, filter] = formats[format];
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, layout, type, null);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture, framebuffer, complete };
  }

  function createTargets(width, height, format = halfFloatTargets ? "rgba16f" : "rgba8") {
    for (const { texture, framebuffer } of [...targets, heightTarget].filter(Boolean)) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(framebuffer);
    }
    heightTarget = heightProgram ? createTarget(width, height, "r32f") : null;
    targets = [createTarget(width, height, format), createTarget(width, height, format)];
    if (format !== "rgba8" && !targets.every((target) => target.complete)) {
      createTargets(width, height, "rgba8");
    }
  }

  function createFluidTargets(width, height) {
    for (const { texture, framebuffer } of fluidTargets) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(framebuffer);
    }
    fluidTargets = [
      createTarget(width, height, "rgba16f", gl.REPEAT),
      createTarget(width, height, "rgba16f", gl.REPEAT),
    ];
    gl.useProgram(fluidProgram);
    gl.uniform2f(fluidUniforms.uResolution, width, height);
  }

  const pointer = { x: 0, y: 0, previousX: 0, previousY: 0, lastMove: 0, seen: false };
  window.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType === "touch") return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (!pointer.seen) {
        pointer.previousX = pointer.x;
        pointer.previousY = pointer.y;
        pointer.seen = true;
      }
      pointer.lastMove = performance.now();
    },
    { passive: true, signal },
  );
  document.documentElement.addEventListener(
    "pointerleave",
    () => {
      pointer.lastMove = 0;
      pointer.seen = false;
    },
    { signal },
  );

  let cssHeight = 1;

  function simulate(now) {
    const [read, write] = fluidTargets;
    const active = pointer.seen && now - pointer.lastMove < 100;
    const toFluid = (x, y) => [x * fluidScale, (cssHeight - y) * fluidScale];

    gl.viewport(0, 0, fluidSize.width, fluidSize.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, write.framebuffer);
    gl.useProgram(fluidProgram);
    gl.uniform4f(
      fluidUniforms.uMouse,
      ...toFluid(pointer.x, pointer.y),
      ...toFluid(pointer.previousX, pointer.previousY),
    );
    gl.uniform1f(fluidUniforms.uMouseActive, active ? 1 : 0);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, read.texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    fluidTargets = [write, read];

    pointer.previousX = pointer.x;
    pointer.previousY = pointer.y;
  }

  let devicePixelRatio = 0;
  let sizeDirty = true;
  const markSize = () => (sizeDirty = true);
  observers.push(new ResizeObserver(markSize));
  observers.at(-1).observe(canvas);
  window.addEventListener("resize", markSize, { signal });

  function resize() {
    if (window.devicePixelRatio !== devicePixelRatio) sizeDirty = true;
    if (!sizeDirty) return;
    sizeDirty = false;

    devicePixelRatio = window.devicePixelRatio;
    const pixelRatio = Math.min(devicePixelRatio || 1, config.maxPixelRatio);
    const cssWidth = canvas.clientWidth;
    cssHeight = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(cssWidth * pixelRatio));
    canvas.height = Math.max(1, Math.round(cssHeight * pixelRatio));
    gl.useProgram(display);
    gl.uniform2f(displayUniforms.uResolution, canvas.width, canvas.height);

    if (fluidProgram) {
      const fluidWidth = Math.max(1, Math.round(cssWidth * config.fluid.resolution));
      const fluidHeight = Math.max(1, Math.round(cssHeight * config.fluid.resolution));
      if (fluidWidth !== fluidSize.width || fluidHeight !== fluidSize.height) {
        fluidSize.width = fluidWidth;
        fluidSize.height = fluidHeight;
        createFluidTargets(fluidWidth, fluidHeight);
      }
      fluidScale = fluidHeight / Math.max(cssHeight, 1);
      applyFluid();
    }

    const width = Math.max(1, Math.round(canvas.width * config.surface.resolution));
    const height = Math.max(1, Math.round(canvas.height * config.surface.resolution));
    if (width === lightingSize.width && height === lightingSize.height && targets.length) return;
    lightingSize.width = width;
    lightingSize.height = height;
    createTargets(width, height);
    gl.useProgram(lighting);
    gl.uniform2f(lightingUniforms.uResolution, width, height);
    if (heightProgram) {
      gl.useProgram(heightProgram);
      gl.uniform2f(heightUniforms.uResolution, width, height);
    }
  }

  let frameCount = 0;

  function step(time) {
    const [read, write] = targets;
    gl.viewport(0, 0, lightingSize.width, lightingSize.height);

    if (heightProgram) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, heightTarget.framebuffer);
      gl.useProgram(heightProgram);
      gl.uniform1f(heightUniforms.uTime, time);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, fluidTargets[0].texture);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, heightTarget.texture);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, write.framebuffer);
    gl.useProgram(lighting);
    gl.uniform1f(lightingUniforms.uTime, time);
    gl.uniform1f(lightingUniforms.uFrame, frameCount++ % 100000);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, read.texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    targets = [write, read];
  }

  function present(time) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(display);
    gl.uniform1f(displayUniforms.uTime, time);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, targets[0].texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  const start = performance.now();

  let frame = 0;
  let lastNow = start;
  function loop(now) {
    frame = requestAnimationFrame(loop);
    const seconds = (now - start) / 1000;
    const dt = Math.min((now - lastNow) / 1000, 0.05);
    lastNow = now;
    resize();
    if (fluidProgram) simulate(performance.now());
    if (Math.abs(logoTarget - logoCurrent) > 0.001) {
      logoCurrent += (logoTarget - logoCurrent) * Math.min(dt * 2.4, 1);
      gl.useProgram(logoProgram);
      gl.uniform1f(logoUniforms.uLogoAmount, logoCurrent);
    }

    if (!reduceMotion && now >= nextFlash) {
      flashAt = now;
      nextFlash = now + flashMin + Math.random() * (flashMax - flashMin);
      paletteIndex = (paletteIndex + 1) % palettes.length;
      colorTarget = palettes[paletteIndex];
      const r = Math.random();
      burnSeed =
        r < 0.5
          ? [Math.random(), r < 0.25 ? -0.08 : 1.08]
          : [r < 0.75 ? -0.08 : 1.08, Math.random()];
      burnAngle = Math.random() * Math.PI * 2;
    }
    const sinceFlash = (now - flashAt) / 1000;
    const flashEnv = sinceFlash < 0.09 ? sinceFlash / 0.09 : Math.exp(-(sinceFlash - 0.09) * 4.5);
    const burnEnv = sinceFlash < 0.12 ? sinceFlash / 0.12 : Math.exp(-(sinceFlash - 0.12) * 1.6);
    gl.useProgram(display);
    gl.uniform1f(displayUniforms.uFlash, flashEnv * (config.flashStrength ?? 1));
    gl.uniform1f(displayUniforms.uBurn, burnEnv * (config.burnStrength ?? 1));
    gl.uniform2f(displayUniforms.uBurnSeed, burnSeed[0], burnSeed[1]);
    gl.uniform1f(displayUniforms.uBurnAngle, burnAngle);

    // crossfade della shade verso la palette del flash corrente
    let shadeDirty = false;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const d = colorTarget[i][j] - colorCurrent[i][j];
        if (Math.abs(d) > 0.0005) {
          colorCurrent[i][j] += d * Math.min(dt * 2, 1);
          shadeDirty = true;
        }
      }
    }
    if (shadeDirty) {
      gl.useProgram(lighting);
      gl.uniform3fv(lightingUniforms.uAmbient, colorCurrent[0]);
      gl.uniform3fv(lightingUniforms.uKey, colorCurrent[1]);
      gl.uniform3fv(lightingUniforms.uRim, colorCurrent[2]);
    }

    step(seconds * config.speed);
    present(seconds);
  }

  frame = requestAnimationFrame(loop);

  return {
    setLogo(amount) {
      logoTarget = amount;
    },
    dispose() {
      controller.abort();
      observers.forEach((observer) => observer.disconnect());
      cancelAnimationFrame(frame);
      gl.deleteTexture(logoTexture);
      for (const { texture, framebuffer } of [...targets, ...fluidTargets, heightTarget].filter(
        Boolean,
      )) {
        gl.deleteTexture(texture);
        gl.deleteFramebuffer(framebuffer);
      }
      for (const program of [heightProgram, fluidProgram, lighting, display])
        gl.deleteProgram(program);
    },
  };
}
