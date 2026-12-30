// ---------------------------------------------------------------------------
//  LA MATERIA DI A|V DENTRO LA NOSTRA SCENA
//
//  Da A|V (~/Library/Application Support/AV Installer/build/index.html, il
//  programma MIN.src compilato con '#define LAND') prendiamo:
//    - le heightmap VERE da erosione idraulica (materials/g0..g4.js, estratte
//      da scripts/extract-av-terrain.mjs in public/terrain/)
//    - il modello di luce del blocco LAND (index.html:3948-3954)
//    - l'AO di curvatura dai mip, le crepe col pigmento, la nebbia di valle,
//      il fog esponenziale, il grading con shoulder hue-preserving
//    - il dettaglio a due scale decorrelate, la seconda ruotata
//  NON prendiamo la sua camera ne' la sua regia: qui il terreno e' lo SFONDO
//  su cui stanno i dischi, e l'inquadratura resta la nostra.
//
//  Ogni blocco porta il riferimento di riga nel sorgente.
// ---------------------------------------------------------------------------

// ---- i numeri nativi (index.html:4078-4101, valori del preset Sanguis) ----
// amp = .05*(.6+w*.8) con w=.7825  ->  .0613      (index.html:4078)
// mac = amp*4.2                    ->  .2574
// mh  = amp + mac                  ->  .3187
export const AV = {
  AMP: 0.0613,
  MAC: 0.2574,
  MH: 0.3187,
  SC: 0.9, // index.html:4078  const sc=.9     mondo -> uv della heightmap
  HL: 0.35, // index.html:4099  uHL per i suoli veri (era 2.6 per le mappe Atlas)
  TS: 1024,
  DS: 13, // index.html:4100  stDraw(...,13)  il dettaglio fine
  // uTint e' la tinta della pietra E il suo livello: A|V lo tiene quasi a
  // bianco (.976,.92,.907 con la palette Ember) perche' il colore glielo da'
  // la palette viva. Da noi il suolo e' sempre lo stesso: ANTRACITE TERROSO,
  // appena caldo, e piu' basso — la luce x4.1 su una pietra bianca bruciava.
  TINT: [0.4, 0.385, 0.36],
  // uAcc vive SOLO nelle crepe (index.html:4098): in A|V e' il cremisi della
  // palette, qui la terra scura che sta nei solchi
  ACC: [0.26, 0.21, 0.17],
  // la foschia NON e' la pietra: e' luce nell'aria, e il suo livello in A|V
  // vale .025 perche' li' uTint sta quasi a 1. Abbassando la pietra ad
  // antracite l'orizzonte sarebbe andato a nero pieno, quindi la foschia
  // tiene il suo livello e prende dalla pietra solo la tinta.
  HAZE: [0.95, 0.92, 0.87],
  LE: 0.32, // index.html:4096  le = .32 + .15*sin(t*.04)
  LE_W: 0.15,
  LA_OFF: 1.9, // index.html:4096  la = ATL.la + yaw + 1.9  (sole di puro fianco)
  CLEAR: 0x020306,
};

// quante unita' di scena vale UNA unita' di A|V.
// mh * AV_UNIT = 2.2 = l'altezza di rilievo che la scena gia' usava; una
// piastrella di heightmap (uv 0..1) cade cosi' a 0.9/6.9 = 7.67 unita' di
// scena, cioe' i canali di erosione leggono come ghiaia/regolite da vicino e
// lo strato macro (p*.11) come colline a ~70 unita'.
export const AV_UNIT = 6.9;

// --- float -> half (A|V carica l'altezza in R16F, index.html:4043) ---------
const _f32 = new Float32Array(1);
const _i32 = new Int32Array(_f32.buffer);
function toHalf(v) {
  _f32[0] = v;
  const x = _i32[0];
  const s = (x >> 16) & 0x8000;
  let e = ((x >> 23) & 0xff) - 127 + 15;
  const m = x & 0x7fffff;
  if (e <= 0) {
    if (e < -10) return s;
    return s | ((m | 0x800000) >> (1 - e) >> 13);
  }
  if (e >= 31) return s | 0x7c00;
  return s | (e << 10) | (m >> 13);
}

// ---------------------------------------------------------------------------
//  CARICAMENTO DEL SUOLO
//  Il PNG e' RGBA8: R = byte alto, G = byte basso dell'altezza a 16 bit,
//  B = la mappa di tono (l'albedo che A|V lega a uAa). La catena di mip e'
//  costruita A MANO con il box filter 2x2 su 11 livelli, esattamente come
//  index.html:4044 — generateMipmap su un R16F non e' la stessa cosa e
//  soprattutto serve anche sulla CPU (Mc legge il livello 5).
// ---------------------------------------------------------------------------
// La parte CARA (scaricare, decodificare i 16 bit, costruire gli 11 livelli)
// si fa UNA VOLTA per mappa: ~230 ms l'una. Le texture no, quelle vanno
// create per ogni contesto WebGL — il marchio in home e il suolo della lista
// hanno il loro, e una texture non si passa da un contesto all'altro.
const _cpu = new Map();

export async function loadGround(THREE, url, meta) {
  const vecchio = _cpu.get(url);
  if (vecchio) return { ...vecchio, ...vecchio.tex(THREE) };
  const res = await fetch(url);
  if (!res.ok) throw new Error(`terrain: ${url} ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const N = bmp.width;
  const cv =
    typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(N, N)
      : Object.assign(document.createElement("canvas"), { width: N, height: N });
  const ctx = cv.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
  ctx.drawImage(bmp, 0, 0);
  const px = ctx.getImageData(0, 0, N, N).data;
  bmp.close?.();

  // le somme di controllo: se il browser ha toccato i byte i 16 bit sono persi
  if (meta?.sum) {
    let sr = 0,
      sg = 0,
      sb = 0;
    for (let k = 0; k < N * N; k++) {
      sr += px[k * 4];
      sg += px[k * 4 + 1];
      sb += px[k * 4 + 2];
    }
    if (sr !== meta.sum[0] || sg !== meta.sum[1] || sb !== meta.sum[2]) {
      console.warn("[avTerrain] i byte della heightmap non tornano", [sr, sg, sb], meta.sum);
    }
  }

  // livello 0: altezza in 0..1 e tono in 0..1
  const L0 = new Float32Array(N * N);
  const T0 = new Float32Array(N * N);
  for (let k = 0; k < N * N; k++) {
    L0[k] = (px[k * 4] * 256 + px[k * 4 + 1]) / 65535;
    T0[k] = px[k * 4 + 2] / 255;
  }

  // index.html:4044 — box filter 2x2, 11 livelli
  const mip = (lv0) => {
    const out = [lv0];
    let cur = lv0,
      w = N;
    while (w > 1) {
      const w2 = w >> 1;
      const nx = new Float32Array(w2 * w2);
      for (let y = 0; y < w2; y++) {
        for (let x = 0; x < w2; x++) {
          const o = y * 2 * w + x * 2;
          nx[y * w2 + x] = (cur[o] + cur[o + 1] + cur[o + w] + cur[o + w + 1]) * 0.25;
        }
      }
      out.push(nx);
      cur = nx;
      w = w2;
    }
    return out;
  };
  const hMip = mip(L0);
  const tMip = mip(T0);

  const dataTex = (mips, { half }, THREE) => {
    const lv = mips.map((a, i) => {
      const w = N >> i;
      if (half) {
        const d = new Uint16Array(a.length);
        for (let k = 0; k < a.length; k++) d[k] = toHalf(a[k]);
        return { data: d, width: w, height: w };
      }
      const d = new Uint8Array(a.length);
      for (let k = 0; k < a.length; k++) d[k] = Math.round(a[k] * 255);
      return { data: d, width: w, height: w };
    });
    const t = new THREE.DataTexture(
      lv[0].data,
      N,
      N,
      THREE.RedFormat,
      half ? THREE.HalfFloatType : THREE.UnsignedByteType,
    );
    t.mipmaps = lv;
    t.generateMipmaps = false;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    // le DataTexture nascono NEAREST: senza LinearFilter il dettaglio esce a
    // blocchi quadrati (gotcha gia' pagato su questo progetto)
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = 8; // index.html:4043 par(): TEXTURE_MAX_ANISOTROPY_EXT 8
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };

  // --- le stesse letture, sulla CPU (per posare dischi e sassi) ------------
  const sample = (mips, u, v, lv) => {
    const l = Math.max(0, Math.min(mips.length - 1, lv | 0));
    const w = N >> l;
    const a = mips[l];
    const x = (((u % 1) + 1) % 1) * w;
    const y = (((v % 1) + 1) % 1) * w;
    const x0 = Math.floor(x),
      y0 = Math.floor(y);
    const fx = x - x0,
      fy = y - y0;
    const x1 = (x0 + 1) % w,
      y1 = (y0 + 1) % w;
    const r0 = y0 * w,
      r1 = y1 * w;
    return (
      (a[r0 + x0] * (1 - fx) + a[r0 + x1] * fx) * (1 - fy) +
      (a[r1 + x0] * (1 - fx) + a[r1 + x1] * fx) * fy
    );
  };

  // Mc() verbatim, index.html:3923:
  //   vec2 m=p*.11; h=textureLod(uHa,m,5.).r;
  //   return pow(clamp((h-.22)/.78,0.,1.),1.7)*uMac;
  const Mc = (ux, uz) => {
    const h = sample(hMip, ux * 0.11, uz * 0.11, 5);
    const c = Math.max(0, Math.min(1, (h - 0.22) / 0.78));
    return Math.pow(c, 1.7) * AV.MAC;
  };
  // Ha() verbatim, index.html:3917: textureLod(uHa,p,l+uHL).r*uAmp
  const Ha = (ux, uz, lod) => sample(hMip, ux, uz, Math.round(lod + AV.HL)) * AV.AMP;

  // la quota media del suolo: serve a centrare il rilievo sullo zero della
  // scena (A|V non centra, la sua camera insegue il terreno; qui i dischi
  // stanno a quota fissa)
  let h0 = 0;
  {
    const S = 96;
    for (let j = 0; j < S; j++)
      for (let i = 0; i < S; i++) {
        const u = i / S,
          v = j / S;
        h0 += sample(hMip, u, v, 3) * AV.AMP + Mc(u, v);
      }
    h0 /= S * S;
  }

  const base = {
    size: N,
    name: meta?.name,
    dk: meta?.dk ?? 1,
    // il TONO MEDIO del suolo (l'ultimo livello di mip e' la media di tutto):
    // i cinque non si somigliano affatto — Lava sta a .21, Dune a .48. Senza
    // compensarlo, al cambio di suolo il quadro si spegne e si riaccende.
    tone: tMip[tMip.length - 1][0],
    hMip,
    tMip,
    sample,
    Ha,
    Mc,
    h0,
    tex: (T) => ({ hTex: dataTex(hMip, { half: true }, T), aTex: dataTex(tMip, { half: false }, T) }),
  };
  _cpu.set(url, base);
  return { ...base, ...base.tex(THREE) };
}

// ---------------------------------------------------------------------------
//  IL GLSL CONDIVISO: le letture dell'altezza, la maschera della nostra
//  scena, e il modello di luce del blocco LAND.
// ---------------------------------------------------------------------------

// la maschera e' NOSTRA (non c'e' in A|V): tiene piatta la mensola anulare su
// cui gira l'arco dei dischi e lascia crescere il rilievo dietro, verso
// l'orizzonte. Stessa identica formula sulla CPU, piu' sotto.
export const OW_RELIEF_GLSL = /* glsl */ `
uniform float uArcR, uShelfIn, uShelfOut, uRidge;

// IL PROMONTORIO. L'arco dei dischi e' un anello: la camera guarda la parte
// vicina e in fondo, oltre, si intravedeva la CODA dell'anello — i dischi
// visti da dietro, piccoli, che non c'entravano niente. Qui dentro
// l'anello si alza una collina che li nasconde: sta al centro del cerchio,
// cioe' esattamente fra la fila davanti e quella dietro, e si spegne prima
// di toccare la mensola, quindi i pezzi restano in piano.
// E' un'altezza AGGIUNTA, non un moltiplicatore: deve esserci sempre,
// qualunque suolo stia girando.
// MESA, non duna: cima PIATTA e larga, fianchi corti. Una cupola e' alta
// solo nel suo punto centrale, e le linee di vista verso la coda passano
// sopra le sue spalle — infatti i dischi di dietro si vedevano lo stesso.
// Un tavolato copre a QUALUNQUE azimut.
float owRidgeH(vec2 w){
  float r = length(vec2(w.x, w.y + uArcR));
  float k = 1. - smoothstep(uArcR - 5.2, uArcR - 2.6, r);
  return k * k * (3. - 2. * k) * uRidge;
}
float owRelief(vec2 w){            // w = xz in unita' di SCENA
  float r = length(vec2(w.x, w.y + uArcR));
  float inner = 1. - clamp((r - (uArcR - 5.5)) / 3.9, 0., 1.);
  // mai smoothstep(hi,lo,x): edge0>edge1 e' UNDEFINED in GLSL
  float shelf = smoothstep(uShelfIn, uShelfOut, abs(r - uArcR));
  float far   = clamp((-w.y - 2.) / 16., 0., 1.);
  // il pavimento della mensola era al 10%: sotto i dischi il terreno
  // diventava una tavola e tutta la meta' bassa del quadro leggeva piatta.
  // A 0.26 il rilievo si sente anche li' — i pezzi continuano a stare in
  // piano perche' la quota la prendono da qui, non da uno zero per decreto.
  // (niente orlo dal 30.12: col suolo raymarchato non c'e' piu' il bordo
  // del piano da nascondere. La montagna di fondale NON sta qui: stirare
  // solo in verticale il campo fine faceva caramello — sta in Mega(), in
  // scala, col suo cancello qui sotto.)
  return (0.42 + 0.58 * inner) * (0.26 + 0.74 * shelf) * (1. + far * 0.9);
}
// IL CANCELLO DEL FONDALE. La montagna grande (Mega in AV_HEIGHT_GLSL)
// esiste solo oltre l'anello: sale dopo la coda e si azzera ESATTAMENTE
// sulla banda della mensola, cosi' nessun disco — nemmeno quelli della
// coda, gia' nascosti dalla mesa — si ritrova sepolto o in pendenza, e il
// landHeight CPU che piazza i pezzi non deve saperne niente.
float owMegaGate(vec2 w){
  float r = length(vec2(w.x, w.y + uArcR));
  return smoothstep(uArcR + 4., uArcR + 20., -w.y)
       * smoothstep(uShelfIn, uShelfOut, abs(r - uArcR));
}`;

export const AV_HEIGHT_GLSL = /* glsl */ `
uniform sampler2D uHa, uAa, uHb, uAb;
uniform float uAmp, uAmpB, uMac, uSc, uHL, uH0, uAV, uTS, uBl;
uniform vec2 uPan;   // il volo: di quanto e' scorsa la terra sotto la scena

// index.html:3890 — IL MORPH DEL SUOLO. A|V tiene SEMPRE DUE suoli in
// macchina e li dissolve uno nell'altro: non e' la camera che si sposta su
// un altro terreno, e' il terreno che si TRASFORMA sotto di lei (valli che
// si chiudono, creste che nascono). Nella build LAND il fronte e' un mix
// piano — 'wb(p) = clamp(uBl)' — perche' il fronte a rumore costava una
// valutazione di noise a ogni campione di altezza (e di campioni ce ne sono
// 110 per pixel). La regia sta in grNow(), portata in avGrounds() qui sotto.
float wb(vec2 p){ return clamp(uBl, 0., 1.); }

// index.html:3917  Ha() / Hb()
float Ha(vec2 p, float l){ return textureLod(uHa, p, l + uHL).r * uAmp; }
float Hb(vec2 p, float l){ return textureLod(uHb, p, l + uHL).r * uAmpB; }
// index.html:3918  Hd() — lo strato fine dei due suoli, dissolto
float Hd(vec2 p, float l){
  float b = wb(p);
  if (b <= 0.) return Ha(p, l);
  if (b >= 1.) return Hb(p, l);
  return mix(Ha(p, l), Hb(p, l), b);
}
// index.html:3923  Mc() — la stessa mappa 9x piu' grande, LOD fisso 5:
// anche le pareti lontane si dissolvono, altrimenti l'orizzonte resterebbe
// fermo mentre il terreno vicino cambia
float Mc(vec2 p){
  vec2 m = p * .11;
  float b = wb(p);
  float ha = textureLod(uHa, m, 5.).r;
  float hb = b > 0. ? textureLod(uHb, m, 5.).r : ha;
  float h = mix(ha, hb, b);
  return pow(clamp((h - .22) / .78, 0., 1.), 1.7) * uMac;
}
// LA MONTAGNA DI FONDALE (30.12): il livello sopra Mc, stessa costruzione
// auto-simile (la mappa campionata ~4x piu' larga, ampiezza ~4x: i pendii
// restano quelli VERI dell'erosione — stirare solo l'altezza faceva
// plastilina). Il fine Hd continua a cavalcarci sopra, come il fine di
// A|V cavalca Mc: e' da li' che viene l'iper-definizione. Scorre con uPan
// a passo .028: il lontano deriva piano — parallasse, gratis.
float Mega(vec2 p){
  // .045 e non meno: a .028 nel quadro entrava un quarto di tile e il
  // fondale dipendeva da che angolo della mappa capitava — spesso basso.
  vec2 m = p * .045;
  float b = wb(p);
  float ha = textureLod(uHa, m, 5.).r;
  float hb = b > 0. ? textureLod(uHb, m, 5.).r : ha;
  float h = mix(ha, hb, b);
  // RIDGED: il campo piegato sul suo mediano (1-|2h-1|). Le creste corrono
  // sul contorno h=.5 della mappa — linee continue, da catena montuosa,
  // e c'e' sempre massa: il mediano sta dappertutto, i massimi no (con la
  // soglia sui massimi lo skyline dipendeva dall'angolo su cui capitavi).
  float hr = 1. - abs(2. * h - 1.);
  return pow(hr, 1.5) * uMac * 5.2;
}
// index.html:3925  H() + la nostra maschera e il centraggio sullo zero.
// uPan e' il VOLO: la terra scorre sotto la scena. Scorre la MATERIA, non la
// maschera — la mensola su cui stanno i dischi deve restare dov'e', o la
// fila si ritroverebbe su un pendio.
float H(vec2 p, float l){
  vec2 q = p + uPan;
  vec2 w = p * (uAV / uSc);
  return (Hd(q, l) + Mc(q) - uH0) * owRelief(w) + owRidgeH(w) / uAV
       + Mega(q) * owMegaGate(w);
}
// solo lo strato macro, mascherato: e' quello che porta la GEOMETRIA
float Hgeo(vec2 p){ return (Mc(p + uPan) - uH0) * owRelief(p * (uAV / uSc)); }
// il MACRO COMPLETO senza lo strato fine: per l'ombra LUNGA delle montagne
// (iquilezles.org/articles/rmshadows) il fine e' sotto il pixel, inutile
// pagarlo — contano le masse
float Hmac(vec2 p){
  vec2 q = p + uPan;
  vec2 w = p * (uAV / uSc);
  return (Mc(q) - uH0) * owRelief(w) + owRidgeH(w) / uAV
       + Mega(q) * owMegaGate(w);
}
`;

// il modello di luce: tutto quello che in A|V sta fra index.html:3968 e 3963
export const AV_LAND_GLSL = /* glsl */ `
uniform vec3 uTint, uAcc, uL, uHaze;
uniform float uPx, uFoc, uDk, uDs, uT, uA;
// la superficie fine: una pietra a se', non il terreno (vedi detailTexture)
uniform sampler2D uDh, uDa;
uniform float uTD;
uniform vec2 uWd;
uniform sampler2D uNz;

// index.html:3909 — il rumore legge un reticolo 64x64 da una texture
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return texture2D(uNz,(i+f+.5)/64.).r; }
float fbm(vec2 p){ return n2(p)*.55 + n2(p*2.1+3.)*.3 + n2(p*4.3+7.)*.15; }

struct AvLand { vec3 col; float t; };

// P = punto in unita' A|V (scena/uAV), rd = direzione dello sguardo,
// t = distanza in unita' A|V, shDisc = l'ombra dei dischi (shadow map di three)
AvLand avLand(vec3 P, vec3 rd, float t, float shDisc){
  vec2 uv = P.xz * uSc;

  // index.html:3972 — fuoco corto: il dettaglio si ammorbidisce lontano dal
  // piano a fuoco (qui: il disco centrale)
  float lo = log2(max(1., t * uPx * uTS));
  float df = abs(t - uFoc) / max(.05, uFoc);
  float lb = lo + clamp(df * 1.6 - .25, 0., 3.2);
  float e  = max(1. / uTS, t * uPx * 1.5) * exp2(clamp(df * 1.6 - .25, 0., 3.2) * .5);

  // index.html:3974 — normali per-pixel dalla heightmap
  float hx  = H(uv + vec2(e, 0.), lb) - H(uv - vec2(e, 0.), lb);
  float hz2 = H(uv + vec2(0., e), lb) - H(uv - vec2(0., e), lb);
  vec3 n = normalize(vec3(-hx, 2. * e / uSc, -hz2));

  // index.html:3977-3983 — il dettaglio a DUE scale decorrelate, la seconda
  // ruotata da mat2(.8,.6,-.6,.8): due reticoli che non vanno mai in fase,
  // quindi niente moire' a coste
  float alD = 1., roD = .627;   // index.html:4040 MIN.zr = 160/255
  {
    float TD = uTD;
    // DI STRISCIO IL DETTAGLIO VA SPENTO. Con lo sguardo quasi parallelo al
    // suolo l'impronta di un texel diventa lunghissima in una direzione e
    // cortissima nell'altra; il livello di mip qui si calcola ISOTROPO e
    // l'anisotropo dell'hardware arriva solo fino a 8, quindi quello che
    // resta sono bande orizzontali — le "righe" sul terreno. Qui si sfoca
    // in proporzione all'angolo e si toglie peso: dove non si puo'
    // campionare bene, meglio niente dettaglio che un motivo.
    float graze = 1. - clamp(dot(n, -rd), 0., 1.);
    float gb = graze * graze;
    float lod_g = gb * 3.4;
    float dkG = uDk * (1. - .72 * gb);
    vec2 d1 = uv * uDs;
    vec2 d2 = mat2(.8,.6,-.6,.8) * uv * uDs * .31 + .37;
    float l1 = log2(max(1., t * uPx * uDs * TD)) + lod_g;
    float l2 = log2(max(1., t * uPx * uDs * .31 * TD)) + lod_g;
    float e1 = max(1. / TD, t * uPx * uDs * 1.2);
    float gx = textureLod(uDh, d1 + vec2(e1,0.), l1).r - textureLod(uDh, d1 - vec2(e1,0.), l1).r;
    float gz = textureLod(uDh, d1 + vec2(0.,e1), l1).r - textureLod(uDh, d1 - vec2(0.,e1), l1).r;
    float e2 = max(1. / TD, t * uPx * uDs * .31 * 1.2);
    vec2 g2 = vec2(
      textureLod(uDh, d2 + vec2(e2,0.), l2).r - textureLod(uDh, d2 - vec2(e2,0.), l2).r,
      textureLod(uDh, d2 + vec2(0.,e2), l2).r - textureLod(uDh, d2 - vec2(0.,e2), l2).r);
    g2 = mat2(.8,-.6,.6,.8) * g2;
    n = normalize(n + vec3(-(gx/e1*.0011 + g2.x/e2*.0026), 0., -(gz/e1*.0011 + g2.y/e2*.0026)) * dkG);
    float aM = max(.06, textureLod(uDa, d1, 9.).r);
    float a1 = textureLod(uDa, d1, l1).r / aM;
    float a2 = textureLod(uDa, d2, l2).r / aM;
    alD = mix(1., clamp(a1*.6 + a2*.4, .35, 1.9), .75 * dkG);
  }
  float bl = wb(uv);   // a che punto sta il passaggio fra i due suoli

  // index.html:3985-3988 — il tono steso anche di fianco (triplanare), cosi'
  // le pareti ripide non si spalmano a strisce
  vec3 tw = pow(abs(n), vec3(4.)); tw /= tw.x + tw.y + tw.z;
  float alA = tw.y * textureLod(uAa, uv, lb).r
            + tw.x * textureLod(uAa, vec2(uv.y, P.y*uSc*2.2), lb).r
            + tw.z * textureLod(uAa, vec2(uv.x, P.y*uSc*2.2), lb).r;
  float alB = bl > 0.
            ? tw.y * textureLod(uAb, uv, lb).r
            + tw.x * textureLod(uAb, vec2(uv.y, P.y*uSc*2.2), lb).r
            + tw.z * textureLod(uAb, vec2(uv.x, P.y*uSc*2.2), lb).r
            : alA;
  float alb = mix(alA, alB, bl) * alD;

  float ro2 = roD;
  // index.html:3990 — la cavita' VERA: altezza sfocata meno altezza nitida
  float hc  = Hd(uv, lb);
  float cav = max(0., Hd(uv, lb + 4.5) - hc) / max(1e-4, uAmp);

  // index.html:3991 — ombra morbida verso la luce radente, 12 passi sul
  // campo di altezza; qui ci entra anche l'ombra dei dischi (shadow map)
  // (i 12 passi arrivano a st = .6; oltre le 2 unita' A|V l'ombra fine e'
  // sotto il pixel e sotto il fog, quindi li' ne bastano 5: e' l'unico
  // taglio di costo sul modello di A|V, e non si vede)
  int SST = t > 2. ? 5 : 12;
  float sh = 1., st = .006;
  for (int i = 0; i < 12; i++) {
    if (i >= SST) break;
    vec3 sp = P + uL * st;
    float h = H(sp.xz * uSc, lb + 1.);
    sh = min(sh, clamp((sp.y - h) * 12. / st, 0., 1.));
    if (sh <= 0.) break;
    st += .006 + st * .35;
    if (st > .6) break;
  }
  // L'OMBRA LUNGA (30.12, iquilezles.org/articles/rmshadows): il march qui
  // sopra muore a .6 unita' — una parete Mega alta 1 e lontana 3 non
  // proiettava MAI, e senza ombre radenti la montagna non legge. Qui si
  // marcia il SOLO macro (Hmac: Mc+Mega+mesa, niente strato fine) con la
  // penombra k*h/t di iq: 10 passi geometrici fino a 5 unita'.
  {
#ifndef OW_SHL_N
#define OW_SHL_N 10
#endif
    float stl = .07;
    for (int i = 0; i < OW_SHL_N; i++) {
      vec3 sp = P + uL * stl;
      float d = sp.y - Hmac(sp.xz * uSc);
      sh = min(sh, clamp(9. * d / stl, 0., 1.));
      if (sh <= 0. || stl > 5.) break;
      stl *= 1.55 + float(10 - OW_SHL_N) * .06;
    }
  }
  sh = min(sh, shDisc);

  // index.html:3993-3995
  float dif = max(0., dot(n, uL)) * (.28 + .72 * sh);
  float fil = .13 + .1 * max(0., n.y);
  vec3  v   = -rd;
  vec3  hv  = normalize(uL + v);
  float gls = mix(110., 10., ro2);
  float spc = pow(max(0., dot(n, hv)), gls) * (1. - ro2 * .85) * sh;
  float rim = pow(1. - max(0., dot(n, v)), 3.) * .12;

  // index.html:3996 — l'albedo ha un PAVIMENTO: non scende mai sotto .14
  vec3 stone = uTint * (.14 + .86 * alb);
  vec3 col = stone * (vec3(1.06,1.,.94) * dif * 4.3 + vec3(.9,.96,1.08) * fil * 2.5)
           + uTint * spc * 1.8 + uTint * rim * sh;

  // index.html:3948-3954 — il blocco LAND (M67): terminatore morbido,
  // pavimento d'ombra al 12%, cielo FREDDO che le valli non ricevono
  // (occlusione), cime piatte un filo piu' chiare dei fianchi ripidi
  {
    float ao   = clamp(1. - cav * 7., .3, 1.);
    float nl   = max(0., dot(n, uL));
    // PENOMBRA COLORATA (iq, outdoorslighting): la mezza ombra non e' grigia,
    // vira calda — pow per canale (1, 1.2, 1.5) sulla sola luce chiave
    vec3  shC  = pow(vec3(smoothstep(0., 1., sh)), vec3(1., 1.2, 1.5));
    vec3  difL = (nl * .8 + .2 * nl * nl) * (.12 + .88 * shC);
    float filL = (.11 + .2 * max(0., n.y)) * ao;
    // IL RIMBALZO (iq): luce orizzontale opposta al sole, calda, con l'AO —
    // le facce in ombra prendono la terra illuminata di fronte, mai nero piatto
    float ind  = max(0., dot(n, normalize(vec3(-uL.x, 0., -uL.z)))) * ao;
    vec3  stL  = stone * mix(.72, 1.08, smoothstep(.45, .97, n.y)) * (.78 + .22 * ao);
    col = stL * (vec3(1.05,1.,.93) * difL * 4.1 + vec3(.78,.9,1.15) * filL * 2.6
               + vec3(1.12,.92,.72) * ind * .9)
        + uTint * spc * 1.8 + uTint * rim * sh;
  }

  // AEVIAN M91 "Colour" (index M91 4494-4495, formule verbatim): la palette
  // stesa sul terreno per QUOTA + PENDENZA + BED — il bed e' la
  // stratificazione ufficiale (sin sulla quota, warp dal noise), solo sulle
  // facce ripide. Normalizzata in LUMINANZA (c/dot(c,W3)): la palette muove
  // il timbro, mai l'esposizione. Fermate nostre, famiglia antracite:
  // valli terra scura calda, medio neutro, cime ossee fredde.
  {
    float mhc = (uAmp + uMac) * (1. + 2.4 * owMegaGate(P.xz * uAV));
    float hn  = clamp(P.y / max(.02, mhc), 0., 1.);
    float wr  = fbm(uv * 2.1 + 5.) - .5;
    float zt  = clamp(hn * 1.1 + wr * .55 + (n.y - .8) * .5 + .05, 0., 1.);
    float stp = 1. - smoothstep(.5, .93, n.y);
    float bed = .5 + .5 * sin(P.y / max(.02, uAmp + uMac) * 58. + wr * 7.);
    vec3 pA = vec3(.36, .345, .315);
    vec3 pB = vec3(.40, .39, .375);
    vec3 pC = vec3(.425, .43, .44);
    vec3 c = zt < .5 ? mix(pA, pB, smoothstep(0., 1., zt * 2.))
                     : mix(pB, pC, smoothstep(0., 1., zt * 2. - 1.));
    c = mix(c, mix(pA, pB, bed), stp * .65);
    c /= max(.05, dot(c, vec3(.3333)));
    float cm = max(c.r, max(c.g, c.b));
    c = mix(c, c * min(1., 2.1 / cm), .8);
    col *= mix(vec3(1.), c, .55);
  }

  // AEVIAN M85 "Raking light" (dlt, index M91 4502, verbatim): la risposta
  // della chiave compressa — k/(k+.35) e' una spalla che tiene le mezze luci
  // e fa cadere presto l'ombra: e' la luce radente che scolpisce la parete.
  {
    float k = max(0., dot(n, uL)) * sh;
    col *= mix(1., .42 + 1.25 * k / (k + .35), .5);
  }

  // index.html:3958 — il pigmento vive SOLO nelle crepe
  float crack = smoothstep(.012, .1, cav);
  col += uAcc * crack * .2;

  // L'ESPOSIZIONE (uA) ENTRA QUI, PRIMA DELL'ATMOSFERA (30.12). A|V scrive
  // col*uA alla fine ma con uA=1: nebbia e fog escono a livello pieno, ed
  // e' DA LI' che viene la profondita' del suo quadro. Il nostro 0.42,
  // applicato a tutto, spegneva anche l'aria (0.42*0.025 = invisibile) e
  // le montagne uscivano una massa nera senza piani. Ora il dimmer e' solo
  // della PIETRA; l'aria resta quella nativa. Le formule sotto non cambiano.
  col *= uA;

  // index.html:3961 — la nebbia sta nelle valli e deriva in banchi.
  // Nella zona Mega il soffitto sale (le valli fra le pareti grandi sono
  // piu' profonde): e' il fog in quota di iq (articles/fog), qui a gradino
  float mh = (uAmp + uMac) * (1. + 2.4 * owMegaGate(P.xz * uAV));
  float vm = (1. - exp(-t * .55)) * exp(-max(0., P.y) / max(.02, mh * .55)) * .6;
  float sc2 = pow(max(0., dot(rd, uL)), 5.);
  if (uDk > 0.) vm *= .5 + 1.1 * fbm(P.xz * 1.3 + vec2(uT * .011, uT * .006) + uWd);
  col = mix(col, uHaze * (.035 + .22 * sc2) + uAcc * .02, clamp(vm, 0., 1.));

  // index.html:3962 — e poi il fog
  float fog = exp(-max(0., t - .1) * .32);
  col = col * fog + uHaze * (1. - fog) * (.025 + .08 * sc2);

  return AvLand(col, t);
}`;

// ---- la banda d'orizzonte, index.html:3929 e 3936 -------------------------
export const AV_SKY_FS = /* glsl */ `
precision highp float;
uniform vec3 uTint, uClear;
uniform float uA;
varying vec3 vDir;
void main(){
  vec3 rd = normalize(vDir);
  float hz = exp(-pow(max(0., rd.y + .02) * 14., 2.)) * .06;
  gl_FragColor = vec4((uClear + uTint * hz) * uA, 1.);
}`;

export const AV_SKY_VS = /* glsl */ `
uniform mat4 uInvProj, uInvView;
varying vec3 vDir;
void main(){
  vec2 p = position.xy;
  vec4 h = uInvProj * vec4(p, 0., 1.);
  vDir = (uInvView * vec4(h.xyz / h.w, 0.)).xyz;
  gl_Position = vec4(p, 1., 1.);
}`;

// ---------------------------------------------------------------------------
//  IL GRADING (index.html:1613-1640): shoulder hue-preserving k = 1-.4*uHl,
//  saturazione, vignetta a tre tratti, grana TEMPORALE che nasce nella luce
//  (piu' fine e piu' forte dove e' chiaro, nuova a ogni fotogramma).
//  NB: qui finisce anche l'encode lineare -> sRGB. Scrivere valori lineari
//  su un canvas sRGB senza encode = terreno NERO: il bug piu' costoso di
//  questo progetto, ed e' l'ultimo passaggio a doverlo evitare.
// ---------------------------------------------------------------------------
export const AV_GRADE_FS = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;
uniform vec2 uRes;
uniform float uHl, uSat, uFr, uGrain, uVop, uVi, uExp, uCon, uSrgb;
uniform vec2 uVc;
uniform vec3 uV1, uV2;
varying vec2 vUv;

float mh(vec2 p){ p=fract(p*vec2(443.897,441.423)); p+=dot(p,p.yx+19.19); return fract((p.x+p.y)*p.x); }
float mvn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mh(i),mh(i+vec2(1.,0.)),f.x), mix(mh(i+vec2(0.,1.)),mh(i+vec2(1.,1.)),f.x), f.y); }
vec3 sat(vec3 c,float s){ return mat3(.213+.787*s,.213-.213*s,.213-.213*s,
  .715-.715*s,.715+.285*s,.715-.715*s, .072-.072*s,.072-.072*s,.072+.928*s)*c; }
float lum(vec3 c){ return dot(c, vec3(.3,.59,.11)); }

void main(){
  // esposizione del passaggio (1 di default: quella del terreno vive nel
  // suo uA, come in A|V che scrive col*uA, index.html:3963)
  vec3 c = texture2D(tDiffuse, vUv).rgb * uExp;
  // L'ENCODE STA IN TESTA (30.12), non dopo il contrasto. Tutta la catena
  // di A|V (grana nella luce, spalla, saturazione, contrasto a perno 0.5)
  // e' tarata su VALORI DA SCHERMO. Con l'encode in coda il contrasto
  // girava sui valori lineari e il perno a 0.5 schiacciava a zero tutto
  // cio' che a schermo vale meno di ~0.2 — il suolo de-codificato del
  // quad raymarchato usciva NERO PIENO. Qui chi lavora in lineare (i
  // materiali three) viene portato a schermo subito, e da li' in poi la
  // catena e' quella nativa; chi e' gia' da schermo (uSrgb 0) non si tocca.
  if (uSrgb > .5)
    c = mix(pow(max(c, 0.), vec3(0.41666)) * 1.055 - vec3(0.055), c * 12.92,
            vec3(lessThanEqual(c, vec3(0.0031308))));
  vec2 px0 = vUv * uRes;

  // index.html:1620 — la grana nasce nella luce, nuova a ogni fotogramma
  {
    float Lg = dot(max(c, 0.), vec3(.2126,.7152,.0722));
    // LE COORDINATE DEL RUMORE VANNO TENUTE PICCOLE. mh() fa
    // 'fract(p*443.897)': con px fino a 2880 e il contatore dei fotogrammi
    // sopra, il prodotto arriva al milione, e a quell'ordine un float32 non
    // ha piu' cifre sotto la virgola — il fract smette di essere casuale e
    // la grana si organizza in TRATTINI regolari, che di striscio sul suolo
    // leggono come righe. Il modulo riporta tutto sotto 256 e il rumore
    // torna rumore (si ripete ogni 256 px: non si vede, e' grana).
    vec2 gp = mod(floor(px0) + vec2(uFr*17.31, uFr*7.13), 256.);
    float gn = mh(gp) + mh(gp+vec2(.37,1.91)) - 1.;
    float cl = mvn(mod(px0*.45 + vec2(uFr*3.1, uFr*1.7), 256.)) - .5;
    c += (gn*.75 + cl*.7) * (.05*sqrt(Lg) + .01) * uGrain
       * (vec3(1.) + vec3(-.12,0.,.14) * (mh(gp + 3.3) - .5));
    c = max(c, 0.);
  }

  // index.html:1623 — spalla morbida che tiene la tinta; k = 1-.4*uHl
  {
    float m = max(max(c.r,c.g), c.b);
    if (uHl > .001 && m > 0.) {
      float k = 1. - .4*uHl;
      if (m > k) {
        vec3 c0 = min(c, vec3(1.));
        float f = k + (1.-k)*(1.-exp(-(m-k)/(1.-k)));
        c *= f/m;
        c = mix(c, vec3(f), smoothstep(1., 4., m) * .45 * uHl);
        c = mix(c0, c, smoothstep(0., .5, uHl));
      }
    }
  }
  c = clamp(sat(c, uSat), 0., 1.);
  // index.html:1628 — contrasto attorno al medio
  c = clamp((c - .5) * uCon + .5, 0., 1.);

  // (l'encode lineare -> sRGB che stava qui e' salito in testa al
  // passaggio: vedi sopra. A|V non ne ha mai avuto uno — la sua LUT finale
  // e' l'identita', index.html:2104 — e l'encode in piu' sul suolo gia' da
  // schermo e' quello che lo slavava.)

  // index.html:1634 — la vignetta a tre tratti, in spazio di visione
  if (uVop > .002) {
    vec2 pxv = vec2(vUv.x, 1.-vUv.y) * uRes;
    vec2 cc = uVc * uRes, d = pxv - cc;
    float rx = max(cc.x, uRes.x-cc.x), ry = max(cc.y, uRes.y-cc.y);
    float r = length(vec2(d.x/rx, d.y/ry)) / 1.41421 * 100.;
    float i0 = uVi, i1 = uVi + 38.;
    vec4 g;
    if (r <= i0) g = vec4(uV1, 0.);
    else if (r < i1) g = vec4(uV1, .55*(r-i0)/38.);
    else if (r < 100.) { float f=(r-i1)/max(1.,100.-i1); float a1=.55,a2=.94,aa=mix(a1,a2,f);
      g = vec4((uV1*a1*(1.-f) + uV2*a2*f)/max(1e-4,aa), aa); }
    else g = vec4(uV2, .94);
    c = mix(c, g.rgb, g.a * uVop);
  }

  // index.html:1639 — un soffio di rumore sotto il passo a 8 bit: niente
  // banding nei gradienti scuri
  c += (fract(52.9829189*fract(.06711056*px0.x + .00583715*px0.y)) - .5)/255.;
  gl_FragColor = vec4(c, 1.);
}`;

// Le uniform di AV_GRADE_FS, tutte: una uniform dichiarata nel GLSL ma
// assente dalla mappa vale ZERO, e con uExp/uCon/uSat a zero l'immagine
// esce grigia piatta (o nera). Usare sempre questo costruttore.
export function avGradeUniforms(THREE, over = {}) {
  return {
    tDiffuse: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uHl: { value: 0.5 }, // spalla: k = 1 - .4*uHl = 0.8
    uExp: { value: 1 }, // esposizione del passaggio
    uCon: { value: 1.08 },
    uSat: { value: 1 },
    uFr: { value: 0 }, // il fotogramma: fa camminare la grana
    uGrain: { value: 1 },
    uSrgb: { value: 1 }, // 0 = catena di A|V, che e' gia' in valori da schermo
    // la vignetta di A|V a piena forza mangiava i pezzi ai bordi del
    // quadro (le cover laterali diventavano pannelli neri): qui tiene solo
    // il fondo, e comincia molto piu' fuori
    uVop: { value: 0.34 },
    uVi: { value: 62 },
    uVc: { value: new THREE.Vector2(0.5, 0.44) },
    uV1: { value: new THREE.Vector3(0.004, 0.012, 0.047) },
    uV2: { value: new THREE.Vector3(0, 0.004, 0.02) },
    ...over,
  };
}

// ---------------------------------------------------------------------------
//  LA SUCCESSIONE DEI SUOLI (index.html:4056, grNow)
//
//  Non e' un effetto di transizione: e' il modo in cui il luogo CAMBIA
//  CARATTERE. I cinque suoli di A|V sono cinque paesaggi diversi, scolpiti
//  ognuno da una simulazione di erosione sua —
//    0 Ridges    creste e canali, il piu' inciso
//    1 Outwash   conoidi di sfogo, pendii lunghi
//    2 Lava      colate e croste (e infatti e' quello con piu' crosta, dk 1.15)
//    3 Hummocks  dossi tondi, promontori isolati
//    4 Dunes     dune lisce, quasi senza crosta (dk .4)
//  — e ognuno porta la SUA quota di superficie scansionata (GRD.dk): non
//  cambia solo il profilo, cambia quanto la pelle e' incrostata.
//
//  Regia: 30 s su un suolo, poi 8 s per passare al successivo (bl += dt/8),
//  con la curva morbida e = bl*bl*(3-2bl). Mentre il passaggio e' in corso
//  TUTTO si dissolve insieme — altezza fine, pareti lontane, tono, crosta —
//  quindi quello che si vede non e' una sovrapposizione ma un rilievo che si
//  rimodella: promontori che si alzano dove c'era una conca.
// ---------------------------------------------------------------------------
export function avGrounds({ hold = 30, cross = 8 } = {}) {
  const pool = [];
  let cur = 0;
  let nxt = 0;
  let bl = 0;
  let held = 0;
  return {
    get count() {
      return pool.length;
    },
    add(g) {
      pool.push(g);
      if (pool.length === 2) nxt = 1;
    },
    // ritorna {A, B, e, dk}: i due suoli in macchina e a che punto sta il
    // passaggio. dk e' interpolato come fa A|V (index.html:4101).
    step(dt) {
      if (!pool.length) return null;
      if (pool.length > 1) {
        if (bl > 0) {
          bl += dt / cross;
          if (bl >= 1) {
            cur = nxt;
            bl = 0;
            held = 0;
            nxt = cur;
          }
        } else {
          held += dt;
          if (held > hold) {
            // il successivo in fila, ciclico
            nxt = (cur + 1) % pool.length;
            if (nxt !== cur) bl = 1e-4;
          }
        }
      }
      const A = pool[cur];
      const B = pool[nxt] || A;
      const e = bl > 0 ? bl * bl * (3 - 2 * bl) : 0;
      const tone = A.tone + (B.tone - A.tone) * e;
      return {
        A,
        B,
        e,
        dk: A.dk * (1 - e) + B.dk * e,
        // quanto correggere l'esposizione perche' tutti i suoli stiano allo
        // stesso livello. 03.12: MISURATO che col clamp largo [0.72, 1.5]
        // la luminanza media saliva del 22% al passaggio sul suolo chiaro
        // (YAVG 33 -> 40.7 al picco, "le luci bruciano tutto" di Marco) —
        // la correzione resta dentro un quarto di diaframma per parte e il
        // riferimento scende di mezzo punto: il passaggio si sente come
        // MATERIA che cambia, non come un diaframma che apre.
        exp: Math.max(0.84, Math.min(1.22, 0.36 / Math.max(0.05, tone))),
      };
    },
  };
}

// le stesse letture dei due suoli sulla CPU: la camera deve stare sopra il
// terreno CHE C'E' ADESSO, non sopra quello di prima
export function avH(g, ux, uz, lod) {
  const a = g.A.Ha(ux, uz, lod) + g.A.Mc(ux, uz);
  if (!g.e) return a;
  return a + (g.B.Ha(ux, uz, lod) + g.B.Mc(ux, uz) - a) * g.e;
}

// ---------------------------------------------------------------------------
//  LA SUPERFICIE FINE (A|V: uDh/uDa, "the land's fine surface is a scanned
//  stone", index.html:3901).
//
//  A|V per il dettaglio ravvicinato NON usa il terreno: usa la SCANSIONE di
//  una pietra, stesa a due taglie. Noi all'inizio ci avevamo messo la stessa
//  heightmap erosa, e si vedeva: le sue creste hanno una DIREZIONE, e una
//  direzione ripetuta tredici volte e guardata di striscio stampa un
//  tessuto a coste su tutto il suolo — lo stesso moire' che il 26.11 ci
//  aveva fatto spegnere la normal map.
//  Questa invece e' ISOTROPA per costruzione: rumore a valore su quattro
//  ottave con reticolo PERIODICO (si ripete senza giunta) e nessuna
//  direzione privilegiata. Non ha un verso, quindi non puo' fare coste.
// ---------------------------------------------------------------------------
export function detailTexture(THREE, N = 512) {
  const hash = (x, y, p) => {
    // il reticolo si chiude su se stesso: niente giunta nel tiling
    const xi = ((x % p) + p) % p;
    const yi = ((y % p) + p) % p;
    let h = (Math.imul(xi, 374761393) + Math.imul(yi, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const vnoise = (x, y, p) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi, p);
    const b = hash(xi + 1, yi, p);
    const c = hash(xi, yi + 1, p);
    const d = hash(xi + 1, yi + 1, p);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const h = new Uint8Array(N * N);
  const a = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const v = y / N;
      let s = 0;
      let amp = 0.5;
      let f = 8;
      for (let o = 0; o < 4; o++) {
        s += vnoise(u * f, v * f, f) * amp;
        amp *= 0.5;
        f *= 2;
      }
      // un filo di "grumo": la grana non e' gaussiana, ha dei granelli
      const grani = Math.pow(vnoise(u * 96, v * 96, 96), 2.2);
      const val = Math.min(1, s * 0.86 + grani * 0.2);
      h[y * N + x] = Math.round(val * 255);
      // il tono e' un'altra ottava, decorrelata: chiazze di polvere chiara
      a[y * N + x] = Math.round(
        Math.min(1, 0.42 + vnoise(u * 5 + 3.7, v * 5 + 1.3, 5) * 0.55) * 255,
      );
    }
  }
  const mk = (data) => {
    const t = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.UnsignedByteType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { size: N, hTex: mk(h), aTex: mk(a) };
}

// ---------------------------------------------------------------------------
//  il reticolo di rumore 64x64 di A|V (index.html:3907), valori fissi
// ---------------------------------------------------------------------------
export function noiseTexture(THREE) {
  const d = new Uint8Array(4096);
  let a = 20261116;
  for (let i = 0; i < 4096; i++) {
    a = (Math.imul(a, 1664525) + 1013904223) | 0;
    d[i] = (a >>> 16) & 255;
  }
  const t = new THREE.DataTexture(d, 64, 64, THREE.RedFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------------------
//  la direzione del sole, index.html:4096:
//    le = .32 + .15*sin(t*.04)          (fra ~10 e ~26 gradi, respira)
//    la = yaw + 1.9                     (di puro fianco, SEGUE la camera)
//    uL = (cos(le)*sin(la), sin(le), cos(le)*cos(la))
// ---------------------------------------------------------------------------
export function sunDir(t, yaw, out) {
  const le = AV.LE + AV.LE_W * Math.sin(t * 0.04);
  const la = yaw + AV.LA_OFF;
  const cl = Math.cos(le);
  out.set(cl * Math.sin(la), Math.sin(le), cl * Math.cos(la));
  return out;
}
