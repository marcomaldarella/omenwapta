// ===========================================================================
//  VEINS — il fascio di A|V, col metodo vero.
//
//  Non e' un disegno dentro un fragment fullscreen: e' GEOMETRIA ISTANZIATA.
//  Ogni vena e' una polilinea di 33 campioni in uno spazio 3D centrato
//  sull'entita' (qui: il marchio), e attorno alla sua spina girano K filamenti
//  separati, ognuno col suo raggio e la sua torsione. Si proietta in
//  prospettiva e si disegna un capsule in spazio schermo per ogni
//  (vena x filamento x segmento).
//
//  Le due cose che fanno il look, e che una versione analitica non puo' avere:
//
//  1. I FILAMENTI SONO DISTINTI. Non una corrugazione liscia: capelli veri,
//     a raggio casuale fra 0.3 e 1.0 del fascio, che si attorcigliano.
//
//  2. IL FILAMENT E' UNA RIPARTIZIONE DI ENERGIA, non una sfumatura. Il
//     filamento centrale prende `core = .22 + .5*filament` della luce e gli
//     altri K-1 si dividono il resto: al massimo il centrale e' ~20 volte piu'
//     luminoso della guaina, e sfonda il bianco perche' il bersaglio e' HDR.
//
//  La tabella delle curve sta in una texture RGBA32F letta con texelFetch:
//  campionare float a NEAREST e' WebGL2 di base, non serve nessuna estensione
//  (serve solo per DISEGNARE su float, ed e' un'altra cosa).
//
//  Normalizzazione della luce: quando il nastro piatto largo 2*hw px diventa
//  K capelli larghi `hair` px, la luce totale deve restare quella, se no
//  cambiare Width o risoluzione cambia la luminosita'. Vedi `lightOf()`.
// ===========================================================================

const S = 33; // campioni per curva
const SEG = S - 1;

const VS_STRAND = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec2 aC; // quad unitario

uniform sampler2D uCv;  // tabella curve:  (x, y, z, halfWidth) per campione
uniform sampler2D uCm;  // tabella meta:   4 texel per curva
uniform vec2 uRes;
uniform vec2 uE;        // centro dell'entita', in pixel
uniform float uF;       // distanza focale
uniform float uDz;      // scala del depth cue
uniform float uT;
uniform int uK;         // filamenti per curva
uniform mat3 uRot;

out vec4 vCol;
out vec4 vS;  // (ax, ay, bx, by) il segmento in pixel
out float vW; // mezza larghezza del capello, in pixel
out vec2 vF;  // (e' il primo segmento?, e' l'ultimo?)

vec4 P(int j, int c) { return texelFetch(uCv, ivec2(j, c), 0); }
vec4 M(int i, int c) { return texelFetch(uCm, ivec2(i, c), 0); }

float hh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// il riferimento attorno alla spina: tangente per una verticale di mondo
void frm(int j, int c, out vec3 N1, out vec3 N2) {
  vec3 a = P(max(j - 1, 0), c).xyz;
  vec3 b = P(min(j + 1, ${S} - 1), c).xyz;
  vec3 t = b - a;
  float l = length(t);
  t = l > 1e-5 ? t / l : vec3(1.0, 0.0, 0.0);
  vec3 up = abs(t.z) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
  N1 = normalize(cross(t, up));
  N2 = cross(t, N1);
}

// un filamento: la spina spostata sul riferimento. Il filamento 0 E' la spina.
vec3 strand(int j, int c, int k, int K, vec4 m1) {
  vec4 a = P(j, c);
  if (k == 0) return a.xyz;
  vec3 N1, N2; frm(j, c, N1, N2);
  float q = float(j) / float(${SEG});
  float fk = float(k);
  float th = 6.2831853 * fk / float(K - 1) + m1.y * 6.2831853 + q * m1.z
           + uT * 0.15 * (hh(vec2(fk, m1.y)) - 0.5);
  float rr = a.w * (0.3 + 0.7 * hh(vec2(fk * 1.7, m1.y * 3.1)));
  return a.xyz + (N1 * cos(th) + N2 * sin(th)) * rr;
}

vec3 prj(vec3 p, out float s, out float z) {
  vec3 r = uRot * p;
  // il clamp sul piano vicino: un campione che passa la camera esploderebbe
  s = uF / max(uF * 0.2, uF - r.z);
  z = r.z;
  return vec3(uE + r.xy * s, 0.0);
}

// il profilo lungo la vena: luminosa alla radice, 0.3 a meta', spenta in
// punta, con l'increspatura dello sfrangiamento che corre verso l'interno
float prof(float q, vec4 m2) {
  float f = q < 0.5 ? 1.0 - q / 0.5 * 0.7 : 0.3 * (1.0 - (q - 0.5) / 0.5);
  return f * (1.0 - m2.x * (0.5 + 0.5 * sin(q * 60.0 - uT * 0.6 + m2.y * 3.1)));
}

float dcue(float z) { return mix(0.55, 1.3, smoothstep(-uDz, uDz, z)); }

void main() {
  int K = uK;
  int id = gl_InstanceID;
  int c = id / (K * ${SEG});
  int k = (id / ${SEG}) % K;
  int j = id % ${SEG};

  vec4 m0 = M(0, c); // (r, g, b, alpha)
  vec4 m1 = M(1, c); // (strands, seed, twist, hairWidth px)
  vec4 m2 = M(2, c); // (fray, index, mode, coreShare)

  if (m0.a <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

  vec3 p0 = strand(j, c, k, K, m1);
  vec3 p1 = strand(j + 1, c, k, K, m1);

  float s0, z0, s1, z1;
  vec2 a = prj(p0, s0, z0).xy;
  vec2 b = prj(p1, s1, z1).xy;

  float hw = 0.5 * m1.w * mix(s0, s1, aC.x);

  vec2 d = b - a;
  float L = length(d);
  vec2 tg = L > 1e-4 ? d / L : vec2(1.0, 0.0);
  vec2 n = vec2(-tg.y, tg.x);
  float e = max(hw, 0.5) + 1.0;
  vec2 p = a + tg * (aC.x * (L + 2.0 * e) - e) + n * (aC.y * 2.0 - 1.0) * e;

  // la ripartizione dell'energia: il centrale si prende coreShare, gli altri
  // si dividono il resto. E' QUESTO il Filament.
  float sh = K > 1 ? (k == 0 ? m2.w : (1.0 - m2.w) / float(K - 1)) : 1.0;
  float q = float(j) / float(${SEG});

  vCol = vec4(m0.rgb, m0.a * sh * prof(q, m2) * dcue(mix(z0, z1, aC.x)));
  vS = vec4(a, b);
  vW = hw;
  vF = vec2(j == 0 ? 1.0 : 0.0, j == ${SEG} - 1 ? 1.0 : 0.0);

  gl_Position = vec4(p / uRes * 2.0 - 1.0, 0.0, 1.0);
}
`;

const FS_STRAND = `#version 300 es
precision highp float;

in vec4 vCol;
in vec4 vS;
in float vW;
in vec2 vF;
out vec4 o;

void main() {
  vec2 a = vS.xy, b = vS.zw;
  vec2 pa = gl_FragCoord.xy - a, ba = b - a;
  float hu = dot(pa, ba) / max(1e-4, dot(ba, ba));
  // ogni pixel appartiene a UN solo segmento: senza questo i giunti
  // sommano due volte e la vena si legge a pallini
  if ((hu < 0.0 && vF.x < 0.5) || (hu >= 1.0 && vF.y < 0.5)) discard;
  float h = clamp(hu, 0.0, 1.0);
  float d = length(pa - ba * h);
  float hw = vW;
  // sotto il mezzo pixel il capello non sparisce: tiene un pixel di impronta
  // e abbassa la luce. E' la differenza fra "fine" e "che sfarfalla".
  float m = hw < 0.5 ? clamp(1.0 - d, 0.0, 1.0) * hw * 2.0
                     : clamp(hw + 0.5 - d, 0.0, 1.0);
  o = vec4(vCol.rgb * vCol.a * m, vCol.a * m);
}
`;

const VS_DUST = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uCv;
uniform sampler2D uCm;
uniform vec2 uRes;
uniform vec2 uE;
uniform float uF;
uniform float uDz;
uniform float uT;
uniform int uPn;
uniform mat3 uRot;

out vec4 vCol;
out float vSz;

vec4 P(int j, int c) { return texelFetch(uCv, ivec2(j, c), 0); }
vec4 M(int i, int c) { return texelFetch(uCm, ivec2(i, c), 0); }
float hh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void frm(int j, int c, out vec3 N1, out vec3 N2) {
  vec3 a = P(max(j - 1, 0), c).xyz;
  vec3 b = P(min(j + 1, ${S} - 1), c).xyz;
  vec3 t = b - a;
  float l = length(t);
  t = l > 1e-5 ? t / l : vec3(1.0, 0.0, 0.0);
  vec3 up = abs(t.z) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
  N1 = normalize(cross(t, up));
  N2 = cross(t, N1);
}

void main() {
  int c = gl_VertexID / uPn;
  int m = gl_VertexID % uPn;
  vec4 m0 = M(0, c), m3 = M(3, c);
  if (m0.a <= 0.0 || m3.w <= 0.0) { gl_Position = vec4(2.0); vCol = vec4(0.0); return; }

  float fm = float(m);
  float h1 = hh(vec2(fm, 1.3)), h2 = hh(vec2(fm, 2.7));
  float h3 = hh(vec2(fm, 3.1)), h4 = hh(vec2(fm, 4.9));
  float h5 = hh(vec2(fm, 5.3)), h6 = hh(vec2(fm, 6.1));

  // ogni granello ha la sua velocita' lungo la vena
  float q = fract(h1 + uT * m3.x * (0.35 + 0.65 * h2));
  float x = q * float(${SEG});
  int j = min(${SEG} - 1, int(floor(x)));
  float fr = x - float(j);

  vec4 A = P(j, c), B = P(j + 1, c);
  vec3 p = mix(A.xyz, B.xyz, fr);
  float w = mix(A.w, B.w, fr);

  vec3 N1, N2; frm(j, c, N1, N2);
  float th = 6.2831853 * h5;
  // (h3+h4)-1 e' una distribuzione triangolare: la polvere si addensa vicino
  // alla spina invece di riempire il tubo in modo uniforme
  float rr = w * m3.y * ((h3 + h4) - 1.0) * 1.6;
  p += (N1 * cos(th) + N2 * sin(th)) * rr;

  vec3 r = uRot * p;
  float s = uF / max(uF * 0.2, uF - r.z);
  vec2 sp = uE + r.xy * s;

  float sz = m3.z * (0.45 + 0.9 * h6) * s;
  vSz = sz;
  gl_PointSize = min(64.0, max(2.0, sz * 2.0 + 2.0));

  float life = smoothstep(0.0, 0.08, q) * smoothstep(1.0, 0.85, q);
  float dc = mix(0.55, 1.3, smoothstep(-uDz, uDz, r.z));
  vCol = vec4(m0.rgb, m0.a * m3.w * life * dc);

  gl_Position = vec4(sp / uRes * 2.0 - 1.0, 0.0, 1.0);
}
`;

const FS_DUST = `#version 300 es
precision highp float;
in vec4 vCol;
in float vSz;
out vec4 o;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  float s = max(vSz, 0.35);
  float g = exp(-r2 * 4.0);
  // stessa conservazione dell'energia dei capelli: sotto il pixel si abbassa
  // la luce invece di far sparire il granello
  float a = vCol.a * g * min(1.0, vSz / 0.6);
  o = vec4(vCol.rgb * a, a);
}
`;

function compile(gl, vsSrc, fsSrc, label) {
  const pr = gl.createProgram();
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vsSrc],
    [gl.FRAGMENT_SHADER, fsSrc],
  ]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn("veins/" + label + ": " + gl.getShaderInfoLog(sh));
      return null;
    }
    gl.attachShader(pr, sh);
  }
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) {
    console.warn("veins/" + label + ": " + gl.getProgramInfoLog(pr));
    return null;
  }
  return pr;
}

const hash = (i, s) => {
  const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

function hexToRgb(hex) {
  const v = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => c / 255);
}

export function createVeins(gl, options) {
  const MAXC = 72; // curve massime: tronchi + biforcazioni
  const cfg = options.config;
  const half = options.halfFloat;

  const strandProg = compile(gl, VS_STRAND, FS_STRAND, "strand");
  const dustProg = compile(gl, VS_DUST, FS_DUST, "dust");
  if (!strandProg || !dustProg) return null;

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);

  const vaoStrand = gl.createVertexArray();
  gl.bindVertexArray(vaoStrand);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const vaoDust = gl.createVertexArray();

  const mkTable = (w, h) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    return t;
  };
  const texCv = mkTable(S, MAXC);
  const texCm = mkTable(4, MAXC);
  const dataCv = new Float32Array(S * MAXC * 4);
  const dataCm = new Float32Array(4 * MAXC * 4);

  let target = null;
  let size = { width: 0, height: 0 };

  function makeTarget(w, h) {
    if (target) {
      gl.deleteTexture(target.texture);
      gl.deleteFramebuffer(target.framebuffer);
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    target = { texture, framebuffer };
    size = { width: w, height: h };
  }

  // ---------------------------------------------------------------------
  //  La generazione delle curve. Qui non c'e' audio: dove A|V legge una
  //  banda dello spettro, ogni vena ha il suo oscillatore lento con periodi
  //  incommensurabili, cosi' le vene restano diverse l'una dall'altra e non
  //  vanno mai in fase.
  // ---------------------------------------------------------------------
  let nCurves = 0;

  function emit(ci, i, ox, oy, oz, a0, el, Ln, cu, sg, v, depth, wsc, alpha, K, hue, t) {
    if (ci >= MAXC) return ci;
    const c = cfg;
    const fr = c.fray;
    const swv = c.sway;
    const tpv = c.taper * 1.2;
    const bw = c.width / 50;
    const u = size.width / 1400;
    let wsum = 0;

    for (let j = 0; j < S; j++) {
      const q = j / SEG;
      const r = Ln * q;
      const an =
        a0 +
        sg * cu * Math.pow(q, 1.5) +
        Math.sin(t * 0.4 + i * 1.3 + q * 5 + depth) * fr * 0.35 * q * swv +
        Math.sin(t * 0.9 + i * 0.7 + q * 9) * fr * 0.12 * q * q * swv +
        sg * cu * 0.22 * Math.sin(q * 6 + t * 0.5 + i) * q +
        // il termine di A|V per il moto dell'entita', qui guidato dal mouse:
        // le vene si piegano VIA dal vento, di piu' verso la punta
        wind.drag * 0.5 * Math.sin(wind.a - a0) * q * q;
      const zc = sg * (0.15 + cu * 0.3) * Math.sin(q * 3.3 + t * 0.37 + i * 1.7 + depth) * r * 0.3;
      const ce = Math.cos(el);
      // il rigonfiamento alla radice (+60%, spento entro il 12% della
      // lunghezza) e' quello che fa nascere la vena dal nucleo invece di
      // farla cominciare a punta
      const hw =
        (u * 0.7 +
          Ln * (0.002 + v * 0.008) * bw * (1 - tpv * Math.pow(q, 0.8)) * (1 + 0.6 * Math.exp(-q * 8))) *
        wsc *
        2.5;
      const o = (ci * S + j) * 4;
      dataCv[o] = ox + Math.cos(an) * r * ce;
      dataCv[o + 1] = oy + Math.sin(an) * r * ce;
      dataCv[o + 2] = oz + r * Math.sin(el) + zc;
      dataCv[o + 3] = hw;
      wsum += hw;
    }

    const rgb = hexToRgb(c.tint);
    // piccola deriva di tinta per curva, come i rami in A|V
    const warm = 1 + (hue % 12) * 0.012;
    const hair = Math.max(0.35, c.hair);
    // normalizzazione: il nastro piatto diventa K capelli, la luce totale
    // deve restare quella
    const meanW = wsum / S / 2.5;
    const boost = 1 + c.filament * 0.6;
    const al = alpha * (2 * meanW + 1) * 1.15 * boost / hair;

    const mo = ci * 4 * 4;
    dataCm[mo] = rgb[0] * warm;
    dataCm[mo + 1] = rgb[1];
    dataCm[mo + 2] = rgb[2] / warm;
    dataCm[mo + 3] = al;
    dataCm[mo + 4] = K;
    dataCm[mo + 5] = hash(i, 23);
    dataCm[mo + 6] = c.twist;
    dataCm[mo + 7] = hair;
    dataCm[mo + 8] = fr;
    dataCm[mo + 9] = i;
    dataCm[mo + 10] = 0;
    dataCm[mo + 11] = 0.22 + 0.5 * c.filament; // coreShare
    dataCm[mo + 12] = c.dust * wind.stir;
    dataCm[mo + 13] = 0.8;
    dataCm[mo + 14] = c.dustSize;
    dataCm[mo + 15] = c.dustAmount;
    return ci + 1;
  }

  // il vento del mouse: direzione e forza del suo moto, usati in build()
  const wind = { a: 0, drag: 0, stir: 1 };

  function build(t) {
    const c = cfg;
    const n = Math.max(1, Math.round(c.count));
    const minDim = Math.min(size.width, size.height);
    const A = ((c.aperture * Math.PI) / 180) * (1 + 0.12 * Math.sin(t * 0.13) * 0.45);
    const heading = (c.heading * Math.PI) / 180 + c.spin * t;
    const Rm = minDim * (0.2 + c.reach * 0.8);
    const cu0 = c.curl * 1.6;
    let ci = 0;

    for (let i = 0; i < n && ci < MAXC; i++) {
      // l'oscillatore che sostituisce la banda di spettro: due periodi
      // incommensurabili per vena, non vanno mai in fase fra loro
      const v = Math.min(
        1,
        Math.max(0.05, 0.45 + 0.4 * Math.sin(t * (0.19 + i * 0.041) + i * 2.4) * Math.cos(t * 0.07 + i))
      );
      const k = A >= 5.93 ? i / n - 0.5 : i / Math.max(n - 1, 1) - 0.5;
      const a0 = heading + k * A;
      const Ln = Rm * (0.3 + v * 0.9) * (1 + 0.16 * Math.sin(t * 0.3 + i * 2.1));
      const cu = cu0 * (0.6 + 0.8 * hash(i, 7));
      // il 18% piega dall'altra parte: e' per questo che il segno di Curl
      // "sceglie il lato" invece di specchiare tutto
      const sg = hash(i, 5) < 0.18 ? -1 : 1;
      const el = (hash(i, 11) - 0.5) * (0.5 + 0.9 * Math.min(1, A / Math.PI)) * (0.6 + 0.4 * v);
      const depth = hash(i, 3) * 6.28;
      const alpha = c.amount * (0.55 + 0.6 * v);

      ci = emit(ci, i, 0, 0, 0, a0, el, Ln, cu, sg, v, depth, 1, alpha, c.strands, i, t);

      // --- biforcazioni ---------------------------------------------------
      const fx = c.fork * 2.2 + hash(i, 9) * 0.99;
      const nf = Math.min(3, Math.floor(fx + 0.35));
      for (let f = 0; f < nf && ci < MAXC; f++) {
        const q = 0.4 + 0.35 * hash(i, 10 + f);
        const jj = Math.min(SEG, Math.round(q * SEG));
        const o0 = ((ci - 1 - f) * S + jj) * 4;
        // il ramo parte dal punto vero della curva madre, con la sua tangente
        const px = dataCv[o0], py = dataCv[o0 + 1], pz = dataCv[o0 + 2];
        const op = ((ci - 1 - f) * S + Math.max(jj - 1, 0)) * 4;
        const ba = Math.atan2(py - dataCv[op + 1], px - dataCv[op]);
        const side = hash(i, 20 + f) < 0.5 ? -1 : 1;
        const ang = ba + side * (0.3 + 0.35 * hash(i, 30 + f));
        const elf = el + (hash(i, 50 + f) - 0.5) * 0.9;
        const lnf = Ln * (1 - q) * (0.55 + 0.3 * hash(i, 40 + f));
        ci = emit(
          ci, i, px, py, pz, ang, elf, lnf, cu * 0.7, sg, v, depth,
          0.55, alpha * 0.75, 5, i + (f + 1) * 4, t
        );
      }
    }
    nCurves = ci;

    gl.bindTexture(gl.TEXTURE_2D, texCv);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, S, nCurves, gl.RGBA, gl.FLOAT, dataCv, 0);
    gl.bindTexture(gl.TEXTURE_2D, texCm);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, nCurves, gl.RGBA, gl.FLOAT, dataCm, 0);
  }

  const uS = {};
  for (const n of ["uCv", "uCm", "uRes", "uE", "uF", "uDz", "uT", "uK", "uRot"])
    uS[n] = gl.getUniformLocation(strandProg, n);
  const uD = {};
  for (const n of ["uCv", "uCm", "uRes", "uE", "uF", "uDz", "uT", "uPn", "uRot"])
    uD[n] = gl.getUniformLocation(dustProg, n);

  const rot = new Float32Array(9);
  function setRot(yaw, pitch) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    // Ry poi Rx
    rot[0] = cy;      rot[1] = sy * sp;  rot[2] = -sy * cp;
    rot[3] = 0;       rot[4] = cp;       rot[5] = sp;
    rot[6] = sy;      rot[7] = -cy * sp; rot[8] = cy * cp;
  }

  return {
    get texture() {
      return target && target.texture;
    },
    resize(w, h) {
      if (w === size.width && h === size.height && target) return;
      makeTarget(w, h);
    },
    draw(t, center, mouse) {
      if (!target || !cfg.enabled || cfg.amount <= 0.0001) return;

      // --- la dream mode del fascio: il mouse e' l'entita' in movimento ---
      let mnx = 0, mny = 0;
      if (mouse) {
        const speed = Math.hypot(mouse.vx, mouse.vy);
        const m = cfg.mouse || {};
        // il vento si carica col moto e si scarica da solo (il build gira a
        // ogni frame, quindi il decadimento sta nel lerp)
        const dragTarget = Math.min(1, speed / 1600) * (m.lean ?? 1);
        wind.drag += (dragTarget - wind.drag) * 0.08;
        if (speed > 1) wind.a = Math.atan2(mouse.vy, mouse.vx);
        wind.stir = 1 + wind.drag * (m.stir ?? 1.5);
        // il centro lo segue appena: parallasse, non inseguimento
        const follow = m.follow ?? 0.05;
        center = [
          center[0] + (mouse.x - center[0]) * follow,
          center[1] + (mouse.y - center[1]) * follow,
        ];
        mnx = (mouse.x / size.width - 0.5) * 2;
        mny = (mouse.y / size.height - 0.5) * 2;
      } else {
        wind.drag = 0;
        wind.stir = 1;
      }

      build(t);
      if (!nCurves) return;

      const minDim = Math.min(size.width, size.height);
      const F = 1.8 * Math.max(size.width, size.height);
      const Dz = minDim * 0.45;
      // la camera: il respiro lento suo, piu' l'inclinazione che segue dove
      // sta il mouse — e' il drag-per-girare di A|V, senza dover trascinare
      const m = cfg.mouse || {};
      setRot(
        Math.sin(t * 0.041) * cfg.turn + mnx * (m.turn ?? 0.16),
        Math.sin(t * 0.027 + 1.3) * cfg.tilt + mny * (m.tilt ?? 0.1)
      );

      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, size.width, size.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      // additivo premoltiplicato: e' quello che lascia sfondare il bianco
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texCv);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texCm);

      const K = Math.max(2, Math.round(cfg.strands));

      gl.useProgram(strandProg);
      gl.uniform1i(uS.uCv, 0);
      gl.uniform1i(uS.uCm, 1);
      gl.uniform2f(uS.uRes, size.width, size.height);
      gl.uniform2f(uS.uE, center[0], center[1]);
      gl.uniform1f(uS.uF, F);
      gl.uniform1f(uS.uDz, Dz);
      gl.uniform1f(uS.uT, t);
      gl.uniform1i(uS.uK, K);
      gl.uniformMatrix3fv(uS.uRot, false, rot);
      gl.bindVertexArray(vaoStrand);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nCurves * K * SEG);

      if (cfg.dustAmount > 0.001) {
        const Pn = Math.max(8, Math.round(cfg.dustCount));
        gl.useProgram(dustProg);
        gl.uniform1i(uD.uCv, 0);
        gl.uniform1i(uD.uCm, 1);
        gl.uniform2f(uD.uRes, size.width, size.height);
        gl.uniform2f(uD.uE, center[0], center[1]);
        gl.uniform1f(uD.uF, F);
        gl.uniform1f(uD.uDz, Dz);
        gl.uniform1f(uD.uT, t);
        gl.uniform1i(uD.uPn, Pn);
        gl.uniformMatrix3fv(uD.uRot, false, rot);
        gl.bindVertexArray(vaoDust);
        gl.drawArrays(gl.POINTS, 0, nCurves * Pn);
      }

      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      // il display pass legge il fascio dall'unita' 3
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, target.texture);
      gl.activeTexture(gl.TEXTURE0);
    },
    dispose() {
      gl.deleteProgram(strandProg);
      gl.deleteProgram(dustProg);
      gl.deleteBuffer(quad);
      gl.deleteVertexArray(vaoStrand);
      gl.deleteVertexArray(vaoDust);
      gl.deleteTexture(texCv);
      gl.deleteTexture(texCm);
      if (target) {
        gl.deleteTexture(target.texture);
        gl.deleteFramebuffer(target.framebuffer);
      }
    },
  };
}
