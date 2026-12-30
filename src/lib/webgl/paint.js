// ===========================================================================
//  PAINT — il Canvas di Ichor di A|V: la pittura che si muove.
//
//  E' una simulazione vera in ping-pong, non un effetto: pigmento avvettato
//  da una corrente, che sbava (bleed), svanisce (decay) e si ASCIUGA in un
//  secondo strato che accumula i massimi e resta per minuti sotto il bagnato.
//  Le pennellate sono capsule con setole, deposte da un sistema di colpi su
//  CPU (20 slot, vita 10-26 frame, il carico d'inchiostro che si esaurisce).
//
//  Dal sorgente di A|V, tali e quali:
//  - la corrente: DUE ottave di curl noise analitico (.0045 e .0014) — e'
//    il ramo che A|V usa quando il solver non c'e', e a scala di sfondo e'
//    indistinguibile dal solver da 25 passate;
//  - la miscela: sqrt(c*P)*1.08, la media geometrica. E' LA riga della lava:
//    un mix lineare attraversa la corda dell'RGB e fa plastica, la media ci
//    passa sotto e un rosso su un arancio da' sangue, non fango;
//  - l'asciugatura: dry = mix(dry*fade, max(dry*fade, wet*.85), dt*.25*mem),
//    il max accumula, la pittura nuova non puo' scurire quella asciutta;
//  - il dry-brush: la soglia delle setole sale quando il colpo finisce
//    l'inchiostro, e il tratto si sfrangia in righe invece di sfumare;
//  - fin3(): l'igiene NaN su ogni scrittura in feedback. Senza, un solo NaN
//    in un half-float diventa una macchia nera permanente.
//
//  Qui niente audio: il kick e' un impulso ogni ~2.1 s con jitter, le bande
//  sono oscillatori lenti incommensurabili. La dream mode e' il mouse: il suo
//  tratto trascina la corrente e deposita una sbavatura (vedi draw()).
// ===========================================================================

const MAXS = 20; // slot di pennellate vivi

const VS = `#version 300 es
void main() {
  vec2 p = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 4.0 - 1.0;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const SIM = `#version 300 es
precision highp float;

uniform sampler2D uWet;
uniform sampler2D uDry;
uniform vec2 uRes;
uniform float uT;
uniform float uDt;
uniform vec2 uE;        // il marchio, in uv
uniform float uCur;     // corrente
uniform float uBleed;
uniform float uDecay;
uniform float uPulse;   // la spinta radiale (il "bass" sintetico)
uniform float uDrift;   // la deriva rotante (il "mid")
uniform float uRate;    // asciugatura: quanto il dry insegue il wet
uniform float uFade;    // asciugatura: quanto il dry svanisce
uniform float uBr;      // setole
uniform float uWet2;    // quanto la miscela e' bagnata (media geometrica)
uniform vec4 uMs;       // il tratto del mouse: xy pos, zw pos precedente (uv)
uniform float uMsAmp;

// pennellate: capsula + AABB + tipo/secchezza
uniform vec4 uS[${MAXS}];   // x,y origine; z,w delta (uv)
uniform vec4 uSC[${MAXS}];  // colore rgb + alpha (0 = slot vuoto)
uniform vec4 uSB[${MAXS}];  // AABB
uniform float uSW[${MAXS}]; // mezza larghezza
uniform vec2 uSK[${MAXS}];  // (tipo, secchezza)

layout(location = 0) out vec4 o;
layout(location = 1) out vec4 o2;

const vec3 W3 = vec3(0.2126, 0.7152, 0.0722);

// esponente tutto a 1 => Inf o NaN => zero. Branch-free: un NaN in un
// ping-pong half-float e' per sempre.
vec3 fin3(vec3 v) {
  uvec3 b = floatBitsToUint(v) & 0x7f800000u;
  return vec3(b.x == 0x7f800000u ? 0.0 : v.x,
              b.y == 0x7f800000u ? 0.0 : v.y,
              b.z == 0x7f800000u ? 0.0 : v.z);
}

float hh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x),
             mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y);
}

// curl del value noise: piega, non comprime
vec2 curl(vec2 p) {
  float e = 0.75;
  float n1 = vn(p + vec2(0.0, e)), n2 = vn(p - vec2(0.0, e));
  float n3 = vn(p + vec2(e, 0.0)), n4 = vn(p - vec2(e, 0.0));
  return vec2(n1 - n2, n4 - n3) / (2.0 * e);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 asp = vec2(uRes.x / uRes.y, 1.0);

  // --- la corrente: le due ottave di A|V, piu' la spinta dell'entita' ----
  vec2 v = curl(uv * asp * 2.2 + vec2(uT * 0.021, uT * 0.013) * uCur) * 0.0045 * uCur
         + curl(uv * asp * 6.0 + vec2(-uT * 0.04, uT * 0.03) * uCur) * 0.0014 * uCur;
  vec2 d = (uv - uE) * asp;
  float r = length(d) + 1e-3;
  v += d / r * uPulse * 0.004 / (1.0 + r * 4.0);
  float wa = uT * 0.03;
  v += vec2(cos(wa), sin(wa)) * uDrift * 0.0015;

  // --- la dream mode: il tratto del mouse trascina la corrente ----------
  if (uMsAmp > 0.0001) {
    vec2 a = uMs.zw, b = uMs.xy, ab = (b - a) * asp;
    float L2 = dot(ab, ab);
    float h = L2 > 0.0 ? clamp(dot((uv - a) * asp, ab) / L2, 0.0, 1.0) : 0.0;
    vec2 q = (uv - a) * asp - ab * h;
    // il raggio del tratto era 0.003: un filo, piu' una puntura che un
    // pennello. 0.0055 e' largo quanto una pennellata della simulazione,
    // cosi' la mano muove la corrente invece di pungerla
    v += (b - a) * exp(-dot(q, q) / 0.0055) * uMsAmp;
  }

  // --- avvezione + bleed + decadimento -----------------------------------
  vec2 src = uv - v / asp * uDt * 60.0;
  vec4 c = texture(uWet, src);
  vec2 px = 1.0 / uRes;
  vec4 nb = (texture(uWet, src + vec2(px.x, 0.0)) + texture(uWet, src - vec2(px.x, 0.0))
           + texture(uWet, src + vec2(0.0, px.y)) + texture(uWet, src - vec2(0.0, px.y))) * 0.25;
  c = mix(c, nb, min(0.92, uBleed));
  c.rgb *= uDecay;

  // --- le pennellate ------------------------------------------------------
  for (int i = 0; i < ${MAXS}; i++) {
    if (uSC[i].a <= 0.0 ||
        uv.x < uSB[i].x || uv.y < uSB[i].y || uv.x > uSB[i].z || uv.y > uSB[i].w) continue;
    vec4 s = uS[i];
    float w = uSW[i];
    float L = max(length(s.zw), 1e-4);
    vec2 nd = s.zw / L;
    vec2 q = (uv - s.xy) * asp;
    float al = dot(q, nd), ac = dot(q, vec2(-nd.y, nd.x));
    float dd = abs(ac) / w;
    float ty = uSK[i].x, dry = uSK[i].y;
    float cap = smoothstep(-w * 0.7, 0.0, al) * smoothstep(L + w * 0.7, L, al);
    if (cap <= 0.0 || dd > 4.0) continue;
    if (ty > 1.5) {
      // velatura: mezza copertura, schiarisce senza coprire
      float m = exp(-dd * dd * 1.1) * cap * uSC[i].a * 0.5;
      c.rgb = mix(c.rgb, mix(c.rgb, uSC[i].rgb, 0.5) + uSC[i].rgb * 0.15, m);
      continue;
    }
    float m = exp(-dd * dd * 3.5) * cap;
    if (ty > 0.5) {
      // sbavatura: tira la pittura che sta dietro al colpo
      vec4 pull = texture(uWet, uv - nd / asp * w * 1.3);
      c.rgb = mix(c.rgb, pull.rgb * 1.01 + uSC[i].rgb * 0.04, clamp(m * 0.9, 0.0, 1.0));
      continue;
    }
    // deposito con setole: la soglia sale quando il colpo e' a secco,
    // e il tratto si rompe in righe di pelo invece di sfumare
    float along = dot(uv * asp, nd);
    float b1 = vn(vec2(ac / w * 9.0 + float(i) * 7.3, along * 7.0));
    float b2 = vn(vec2(ac / w * 23.0, along * 19.0 + float(i)));
    float bb = b1 * 0.65 + b2 * 0.35;
    float mask = smoothstep(0.12 + dry * 0.55, 0.4 + dry * 0.5, bb);
    m *= mix(1.0, mask, uBr);
    float e = clamp(dot(c.rgb, W3) * 5.0, 0.0, 1.0);
    vec3 P = uSC[i].rgb;
    // la media geometrica: e' questa riga a fare la lava
    vec3 mixd = mix(P, sqrt(max(c.rgb * P, 0.0)) * 1.08, e * uWet2);
    c.rgb = mix(c.rgb, mixd, clamp(m * uSC[i].a, 0.0, 1.0));
  }

  o = vec4(fin3(c.rgb), 1.0);

  // --- l'asciugatura: il max accumula, il fade dimentica -----------------
  vec3 dr = texture(uDry, uv).rgb * uFade;
  o2 = vec4(fin3(mix(dr, max(dr, c.rgb * 0.85), uRate)), 1.0);
}
`;

function compile(gl, fsSrc) {
  const pr = gl.createProgram();
  for (const [type, src] of [
    [gl.VERTEX_SHADER, VS],
    [gl.FRAGMENT_SHADER, fsSrc],
  ]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn("paint: " + gl.getShaderInfoLog(sh));
      return null;
    }
    gl.attachShader(pr, sh);
  }
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) {
    console.warn("paint: " + gl.getProgramInfoLog(pr));
    return null;
  }
  return pr;
}

export function createPaint(gl, options) {
  const cfg = options.config;
  const half = options.halfFloat;
  const stops = options.stops; // le 4 fermate della palette (da pigmentStops)

  const prog = compile(gl, SIM);
  if (!prog) return null;
  const vao = gl.createVertexArray();

  const U = {};
  for (const n of [
    "uWet", "uDry", "uRes", "uT", "uDt", "uE", "uCur", "uBleed", "uDecay",
    "uPulse", "uDrift", "uRate", "uFade", "uBr", "uWet2", "uMs", "uMsAmp",
  ])
    U[n] = gl.getUniformLocation(prog, n);
  const uS = [], uSC = [], uSB = [], uSW = [], uSK = [];
  for (let i = 0; i < MAXS; i++) {
    uS.push(gl.getUniformLocation(prog, `uS[${i}]`));
    uSC.push(gl.getUniformLocation(prog, `uSC[${i}]`));
    uSB.push(gl.getUniformLocation(prog, `uSB[${i}]`));
    uSW.push(gl.getUniformLocation(prog, `uSW[${i}]`));
    uSK.push(gl.getUniformLocation(prog, `uSK[${i}]`));
  }

  let pair = null; // due set {wet, dry, fb} in ping-pong
  let size = { width: 0, height: 0 };

  const mkTex = (w, h) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // storage FISSO (A|V M72): la GPU prepara un buffer immutabile in circa
    // meta' del tempo di un texImage2D vuoto, e WebGL lo azzera comunque
    gl.texStorage2D(gl.TEXTURE_2D, 1, half ? gl.RGBA16F : gl.RGBA8, w, h);
    return t;
  };

  function makeTargets(w, h) {
    // A|V M72: un resize non butta la tela. Il contenuto vive in pair[0]
    // (wet su ATT0, dry su ATT1) e si TRAVASA nei buffer nuovi col blit,
    // un attachment alla volta; cosi' niente pre-roll da 90 passi e la
    // pittura sopravvive a rotazioni e barre di iOS invece di ripartire
    // da tela nera.
    const old = pair, ow = size.width, oh = size.height;
    pair = [0, 1].map(() => {
      const wet = mkTex(w, h), dry = mkTex(w, h);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, wet, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, dry, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      return { wet, dry, fb };
    });
    if (old) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old[0].fb);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, pair[0].fb);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.NONE]);
      gl.blitFramebuffer(0, 0, ow, oh, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.readBuffer(gl.COLOR_ATTACHMENT1);
      gl.drawBuffers([gl.NONE, gl.COLOR_ATTACHMENT1]);
      gl.blitFramebuffer(0, 0, ow, oh, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      for (const p of old) {
        gl.deleteTexture(p.wet);
        gl.deleteTexture(p.dry);
        gl.deleteFramebuffer(p.fb);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    size = { width: w, height: h };
    // warm resta: la tela travasata E' gia' a regime
    if (!old) warm = false;
  }

  function dispose_targets() {
    if (!pair) return;
    for (const p of pair) {
      gl.deleteTexture(p.wet);
      gl.deleteTexture(p.dry);
      gl.deleteFramebuffer(p.fb);
    }
    pair = null;
  }

  // ---------------------------------------------------------------------
  //  Le pennellate su CPU: 20 slot, il capo del colpo cammina un arco, il
  //  carico d'inchiostro cresce e si esaurisce (e' il carico a fare la
  //  differenza fra un tratto e una striscia). I colori sono le 4 fermate
  //  della palette coi pesi di A|V: 35% la piu' scura, 45% la media, 20% la
  //  chiara, e Accent ruba probabilita' alla fermata satura.
  // ---------------------------------------------------------------------
  const strokes = [];
  let acc = 0;
  let nextKick = 2.0;

  function pickColor() {
    const ac = (cfg.accent ?? 0.35) * 0.5;
    const r = Math.random();
    const s =
      r < ac ? stops[2] : r < ac + 0.35 * (1 - ac) ? stops[0] : r < ac + 0.8 * (1 - ac) ? stops[1] : stops[3];
    const j = 0.85 + Math.random() * 0.3;
    return [Math.min(1, s[0] * j), Math.min(1, s[1] * j), Math.min(1, s[2] * j)];
  }

  // il pennino: l'angolo fisso della penna larga. I tratti che gli corrono
  // paralleli escono sottili, quelli perpendicolari pieni — e' la
  // modulazione che fa leggere un segno come SCRITTURA e non come schizzo
  const NIB = -0.55;

  function spawn(x, y, an, ty, opts = {}) {
    if (strokes.length >= MAXS) return;
    const rr = Math.random();
    const typo = opts.typo ?? false;
    strokes.push({
      x, y, an,
      ty,
      typo,
      turns: opts.turns ?? [],
      serif: opts.serif ?? false,
      cv: opts.cv ?? (Math.random() < 0.5 ? -1 : 1) * (0.8 + Math.random() * 1.2),
      L: opts.L ?? 0.08 + 0.3 * rr * rr,
      w: opts.w ?? 0.012 + 0.04 * Math.random() * Math.random(),
      life: opts.life ?? (10 + Math.random() * 16) / 60,
      age: 0,
      col: opts.col ?? pickColor(),
      hx: x, hy: y, // il capo al frame precedente
    });
  }

  // LE LAMELLE (03.12, secondo giro — il primo faceva BANDIERE): non un
  // colpo largo con gli snodi, ma un PETTINE di 2-4 lame SOTTILI e lunghe,
  // parallele, che condividono curvatura e snodi — e' il pettine intero a
  // voltare, come le aste di un glifo. Lo spessore e' un quarto di prima
  // (3.5-9 millesimi): la complessita' viene dal numero e dalla corsa,
  // mai dalla larghezza.
  function spawnLamelle(x, y) {
    const an = Math.random() * 6.2832;
    const turns = [];
    const nT = Math.random() < 0.55 ? 1 : Math.random() < 0.5 ? 2 : 0;
    for (let k = 0; k < nT; k++)
      turns.push({
        p: 0.3 + Math.random() * 0.42,
        a: (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.7),
      });
    turns.sort((q, z) => q.p - z.p);
    const cv = (Math.random() < 0.5 ? -1 : 1) * (0.1 + Math.random() * 0.35);
    const n = 2 + Math.floor(Math.random() * 3);
    const gap = 0.006 + Math.random() * 0.012;
    const px = Math.cos(an + Math.PI / 2);
    const py = Math.sin(an + Math.PI / 2);
    const L = 0.22 + 0.33 * Math.random();
    const w = 0.0035 + 0.0055 * Math.random();
    const life = (20 + Math.random() * 20) / 60;
    const col = pickColor(); // una tinta sola: il pettine e' UN segno
    for (let k = 0; k < n; k++)
      spawn(x + px * gap * k, y + py * gap * k, an, 0, {
        typo: true,
        turns,
        cv,
        L: L * (0.82 + Math.random() * 0.3),
        w: w * (0.8 + Math.random() * 0.45),
        life,
        col,
      });
  }

  function tick(dt, t) {
    // il ritmo di A|V senza musica: la portata base piu' un "kick" ogni
    // ~2.1 s con jitter, che butta dentro 1-2 colpi
    acc += (0.9 + (cfg.rate ?? 1) * 2.4) * dt;
    if (t > nextKick) {
      nextKick = t + 1.8 + Math.random() * 0.8;
      acc += 1 + Math.random() * 1.5;
    }
    while (acc >= 1) {
      acc -= 1;
      const nearE = Math.random() < 0.6;
      const ex = 0.5, ey = 0.5;
      const x = nearE ? ex + (Math.random() - 0.5) * 0.5 : Math.random();
      const y = nearE ? ey + (Math.random() - 0.5) * 0.5 : Math.random();
      if (Math.random() < 0.5) {
        spawnLamelle(x, y);
      } else {
        const r = Math.random();
        spawn(x, y, Math.random() * 6.2832, r < 0.7 ? 0 : r < 0.9 ? 1 : 2);
      }
    }
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      s.age += dt;
      if (s.age >= s.life) {
        strokes.splice(i, 1);
        // la GRAZIA: al termine di una lamella, un trattino sottile
        // perpendicolare al capo — il piede di un'asta. Mai ricorsiva,
        // e PICCOLA: la prima versione faceva paletti.
        if (s.typo && !s.serif && Math.random() < 0.35) {
          const a = s.an + s.cv * 0.5 + s.turns.reduce((q, z) => q + z.a, 0);
          spawn(s.hx, s.hy, a + (Math.random() < 0.5 ? 1 : -1) * Math.PI * 0.5, 0, {
            typo: false,
            serif: true,
            L: 0.008 + Math.random() * 0.01,
            w: s.w * 0.6,
            life: (6 + Math.random() * 5) / 60,
            col: s.col,
          });
        }
      }
    }
  }

  function uploadStrokes() {
    for (let i = 0; i < MAXS; i++) {
      const s = strokes[i];
      if (!s) {
        gl.uniform4f(uSC[i], 0, 0, 0, 0);
        continue;
      }
      const p = Math.min(1, s.age / s.life);
      const ea = 1 - Math.pow(1 - p, 1.6);
      // la direzione: curvatura continua + gli SNODI superati finora — il
      // capo non torna indietro, volta di scatto come la spalla di un glifo
      let a = s.an + s.cv * ea * 0.5;
      for (const q of s.turns) if (p > q.p) a += q.a;
      const hx = s.hx + Math.cos(a) * s.L * Math.max(ea - s.pea || 0, 0);
      const hy = s.hy + Math.sin(a) * s.L * Math.max(ea - s.pea || 0, 0);
      s.pea = ea;
      // CAPO FERMO = NIENTE DEPOSITO (03.12, il bug delle "bandiere"):
      // a passo zero la capsula degenera — direzione nulla, proiezioni
      // nulle, il test copre TUTTO il bounding box e il colpo stampava il
      // suo rettangolo di AABB come una bandiera. Succede al primo frame
      // e in coda di corsa, quando l'easing satura.
      if (Math.hypot(hx - s.hx, hy - s.hy) < 1e-5) {
        // anche il box a zero: la sbavatura (ty 1) non passa dall'alpha
        gl.uniform4f(uSC[i], 0, 0, 0, 0);
        gl.uniform4f(uSB[i], 0, 0, 0, 0);
        continue;
      }
      const load = Math.pow(1 - p, 0.8) * Math.pow(Math.sin(Math.PI * Math.min(1, p * 1.15)), 0.35);
      let w = s.w * (1 + 0.4 * load);
      // pennino: lo spessore segue l'angolo del tratto rispetto alla penna
      if (s.typo) w *= 0.38 + 0.62 * Math.abs(Math.sin(a - NIB));
      // la capsula: dal capo del frame scorso a quello nuovo, allungata
      // indietro di w/2 perche' i frame si saldino senza perline
      let dx = hx - s.hx, dy = hy - s.hy;
      const dl = Math.hypot(dx, dy) || 1e-4;
      const ox = s.hx - (dx / dl) * w * 0.5;
      const oy = s.hy - (dy / dl) * w * 0.5;
      dx = hx - ox; dy = hy - oy;
      const pad = w * 4.05;
      gl.uniform4f(uS[i], ox, oy, dx, dy);
      gl.uniform4f(uSC[i], s.col[0], s.col[1], s.col[2], Math.min(1, 0.95 * load + 0.12));
      gl.uniform4f(uSB[i],
        Math.min(ox, hx) - pad, Math.min(oy, hy) - pad,
        Math.max(ox, hx) + pad, Math.max(oy, hy) + pad);
      gl.uniform1f(uSW[i], w);
      gl.uniform2f(uSK[i], s.ty, 1 - load);
      s.hx = hx; s.hy = hy;
    }
  }

  let warm = false;

  function stepOnce(dt, t, mouse) {
    const [read, write] = pair;
    tick(dt, t);
    gl.bindFramebuffer(gl.FRAMEBUFFER, write.fb);
    gl.viewport(0, 0, size.width, size.height);
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, read.wet);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, read.dry);
    gl.uniform1i(U.uWet, 0);
    gl.uniform1i(U.uDry, 1);
    gl.uniform2f(U.uRes, size.width, size.height);
    gl.uniform1f(U.uT, t);
    gl.uniform1f(U.uDt, dt);
    gl.uniform2f(U.uE, 0.5, 0.5);
    const vis = cfg.viscosity ?? 0.45;
    gl.uniform1f(U.uCur, (cfg.current ?? 0.4) * 1.6 * (1 - vis * 0.7));
    gl.uniform1f(U.uBleed, (cfg.bleed ?? 0.62) * 0.5 * (1 - vis * 0.5));
    gl.uniform1f(U.uDecay, Math.exp(-dt / (5 + vis * 25)));
    // il "bass" senza musica: una base che respira + l'impulso del kick
    const pulse = 0.35 + 0.3 * Math.sin(t * 0.23) + Math.exp(-5 * Math.max(0, t - (nextKick - 2.6))) * 0.5;
    gl.uniform1f(U.uPulse, pulse * (cfg.push ?? 1));
    gl.uniform1f(U.uDrift, 0.4 * (cfg.push ?? 1));
    const mm = cfg.memory ?? 0.4;
    gl.uniform1f(U.uRate, Math.min(1, dt * 0.25 * mm * 2.5));
    gl.uniform1f(U.uFade, Math.exp(-dt / (15 + mm * 150)));
    gl.uniform1f(U.uBr, cfg.bristle ?? 0.55);
    gl.uniform1f(U.uWet2, 0.55 + 0.45 * (1 - vis));
    if (mouse) {
      gl.uniform4f(U.uMs, mouse.x, mouse.y, mouse.px, mouse.py);
      gl.uniform1f(U.uMsAmp, mouse.amp);
    } else {
      gl.uniform1f(U.uMsAmp, 0);
    }
    uploadStrokes();
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    pair = [write, read];
  }

  return {
    get wet() { return pair && pair[0].wet; },
    get dry() { return pair && pair[0].dry; },
    resize(w, h) {
      const sw = Math.max(1, Math.round(w * (cfg.scale ?? 0.55)));
      const sh = Math.max(1, Math.round(h * (cfg.scale ?? 0.55)));
      if (pair && sw === size.width && sh === size.height) return;
      makeTargets(sw, sh);
    },
    draw(dt, t, mouse) {
      if (!pair || !cfg.enabled) return;
      // il pre-roll: senza, i primi secondi sono tela nera. 90 passi a
      // 1/30 s portano la pittura a regime PRIMA del primo frame visibile.
      if (!warm) {
        warm = true;
        for (let i = 0; i < 90; i++) stepOnce(1 / 30, t - (90 - i) / 30, null);
      }
      // dt chiuso in [0.004, 0.05]: un cambio tab da 10 minuti, con
      // exp(-dt/tau), cancellerebbe la tela in un colpo solo
      stepOnce(Math.min(0.05, Math.max(0.004, dt)), t, mouse);
      // il display legge wet su 4 e dry su 5
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, pair[0].wet);
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, pair[0].dry);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    dispose() {
      dispose_targets();
      gl.deleteProgram(prog);
      gl.deleteVertexArray(vao);
    },
  };
}
