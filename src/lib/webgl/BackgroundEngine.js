import { fluidShader } from "./shaders/fluid.js";
import { liquidShader } from "./shaders/liquid.js";
import { grain, surfaceHash } from "./shaders/grain.js";
import { createVeins } from "./veins.js";
import { createPaint } from "./paint.js";
import { pigmentChunk, pigmentStops } from "./shaders/pigment.js";

const vertexShader = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const heightFunction = `
uniform sampler2D uLogo;
uniform float uLogoAmount;
// promontorio occasionale: centro (xy, nelle unita' del campo), ampiezza,
// raggio — la regia JS lo fa montare e calare ogni tanto
uniform vec4 uProm;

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
  // il respiro dello spessore NON e' piu' uniforme (03.12): fase e
  // ampiezza variano lungo la sagoma su tre onde incommensurabili, cosi'
  // il campo si adatta al solido con irregolarita' — da un lato preme,
  // dall'altro molla, mai tutto insieme
  float wob = 0.93
    + 0.10 * sin(uTime * 0.8 + luv.y * 3.0)
    + 0.14 * sin(luv.x * 9.3 + uTime * 0.21) * sin(luv.y * 7.1 - uTime * 0.17)
    + 0.09 * sin(luv.x * 13.7 - luv.y * 11.3 + uTime * 0.13);
  return m * clamp(wob, 0.55, 1.3);
}

#ifdef LIQUID
uniform sampler2D uLiquid;
uniform float uLiquidAmount;

// il film liquido entra nel campo come rilievo. Il profilo e' schiacciato
// (smoothstep) perche' il menisco di un film e' ripido: e' quello che lo fa
// leggere come materia bagnata e non come una macchia sfumata.
float liquidRelief(vec2 pixel) {
  float h = texture(uLiquid, pixel / uResolution).r;
  return h * h * (3.0 - 2.0 * h);
}
#endif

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
  float field = h * (1.0 - 0.65 * m) + 1.5 * m;

  // il promontorio: una gobba larga che monta dal campo e si riassorbe.
  // Non e' simmetrica (l'onda interna la storce) e sta SOTTO il marchio
  // nel mix, e' terreno che si alza, non un oggetto nuovo
  if (uProm.z > 0.001) {
    vec2 dp = U0 - uProm.xy;
    float pr = exp(-dot(dp, dp) / max(uProm.w * uProm.w, 1e-4));
    field += uProm.z * pr * (0.72 + 0.28 * sin(uTime * 0.6 + dp.x * 4.3 - dp.y * 3.1)) * (1.0 - 0.8 * m);
  }

#ifdef LIQUID
  // il film sta SOPRA il campo: lo schiaccia dove e' spesso e ci mette il
  // proprio spessore. Niente additivo puro, se no il fondo gli traspare
  // dentro e il film sembra una velatura.
  float q = liquidRelief(pixel) * uLiquidAmount;
  field = field * (1.0 - 0.6 * q) + 1.35 * q;
#endif

  return field;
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

${pigmentChunk}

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

  // il pigmento entra PRIMA dell'accumulo temporale: la rampa e' una
  // trasformazione per pixel, quindi accumularla e' corretto e il campo
  // resta uno solo
  col = pigment(col, normal, U);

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
uniform vec2 uDotMouse;
uniform float uDotReveal;
uniform float uDotScale;
uniform sampler2D uImage;

// dream mode
uniform float uFocus;          // 0 campo molle .. 1 campo a fuoco
uniform float uBreath;         // -1 esalato .. +1 inspirato (solo densita')
uniform float uBreathPress;    // ampiezza della pressione; 0 = barrel spento
uniform float uDisplaceAmount; // 0 = il blocco del displacement non viene eseguito
uniform float uDisplaceTime;   // accumulatore in secondi del flusso
// L'ENTITA' DI LUCE (il metodo A|V): xy = dove sta, in pixel; z = quanto
// accende. E' l'unica sorgente vera della scena: da lei nascono il nucleo,
// l'alone e le lame, ed e' la stessa che il marchio riceve come lampada.
uniform vec3 uLamp;
uniform vec3 uLampCol;

// il fascio di vene: disegnato come geometria istanziata nel suo target HDR
// (src/lib/webgl/veins.js, il motore di A|V), qui viene solo composto
uniform sampler2D uVeins;

// la pittura di Sanguis: wet + dry della simulazione (src/lib/webgl/paint.js)
uniform sampler2D uPaint;
uniform sampler2D uPaintDry;
uniform vec4 uPaintA; // (amount, memory, impasto, glow)

out vec4 outColor;

${grain}

// ===========================================================================
//  DISPLACEMENT A FEEDBACK (il feedback+displace di TouchDesigner)
//  uImage si rilegge a coordinate spostate da un flusso solenoidale (curl di
//  un potenziale fbm) integrato A RITROSO nel tempo: ogni passo valuta il
//  flusso nella posizione gia' spostata dai passi precedenti. Nessun render
//  target, nessuna texture nuova: il ricircolo sta dentro un solo fragment.
// ===========================================================================

#define OW_STEPS 3        // passi del ricircolo (lunghezza della scia)
#define OW_DECAY 0.68     // decay del feedback: 1 / .68 / .46
#define OW_WSUM 2.1424    // somma dei pesi
#define OW_STEP_SEC 0.45  // ritardo temporale fra un passo e il successivo
#define OW_SELF 7.0       // auto-riferimento: oltre ~10 nascono filamenti
#define OW_AMP 0.034      // ampiezza max in altezze-schermo (~37 px a 1080p)

// tap dell'anello della lente (piu' il centro). 4 bastano: il campo e' a
// bassissima frequenza e la grana copre la struttura del disco. A 6 il
// display pass costa un terzo in piu' e a schermo non cambia niente.
#define OW_LENS_TAPS 4

float owHash(vec2 p) {
  p = 50.0 * fract(p * 0.3183099 + vec2(0.71, 0.113));
  return -1.0 + 2.0 * fract(p.x * p.y * (p.x + p.y));
}

// value noise con derivate analitiche: .x = valore, .yz = gradiente
vec3 owNoiseD(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = owHash(i);
  float b = owHash(i + vec2(1.0, 0.0));
  float c = owHash(i + vec2(0.0, 1.0));
  float d = owHash(i + vec2(1.0, 1.0));
  float k1 = b - a;
  float k2 = c - a;
  float k3 = a - b - c + d;
  return vec3(a + k1 * u.x + k2 * u.y + k3 * u.x * u.y,
              du * (vec2(k1, k2) + k3 * u.yx));
}

// flusso a divergenza nulla (curl del potenziale): piega, non comprime.
// Tre scale: la grande deriva, la piega leggibile, la grana che fa colare.
vec2 owFlow(vec2 p, float t) {
  const mat2 R1 = mat2(0.80, 0.60, -0.60, 0.80);
  const mat2 R2 = mat2(0.36, -0.93, 0.93, 0.36);
  vec3 n0 = owNoiseD((p + vec2(0.022, -0.013) * t) * 0.62);
  vec3 n1 = owNoiseD(R1 * (p + vec2(-0.031, 0.024) * t) * 1.55 + 19.3);
  vec3 n2 = owNoiseD(R2 * (p + vec2(0.047, 0.038) * t) * 3.90 + 57.1);
  vec2 g = n0.yz * (0.62 * 2.00)
         + (n1.yz * R1) * (1.55 * 1.00)
         + (n2.yz * R2) * (3.90 * 0.10);
  return 0.34 * vec2(g.y, -g.x);  // rot 90 deg = curl
}

// non tutto cola allo stesso modo: pozze che si trascinano e zone ferme,
// che migrano lentamente. E' questo che lo fa leggere come materia.
float owPool(vec2 p, float t) {
  float n = owNoiseD((p + vec2(-0.017, 0.011) * t) * 0.85 + 91.0).x;
  return 0.22 + 0.78 * smoothstep(-0.45, 0.45, n);
}

// ===========================================================================
//  LA LENTE: un solo sampler per tutto il dream mode.
//  Disco di defocus a 6 tap su spirale ad angolo d'oro (il respiro) allungato
//  lungo il drag quando il campo sta colando (il displacement). Mettere i tre
//  prelievi della scia DENTRO il disco invece che fuori costa 0 fetch in piu':
//  3 lensSample sarebbero stati 21 fetch per pixel.
//  Sotto 0.15 px di raggio e mezzo pixel di drag esce subito: a fuoco e fuori
//  dai momenti il display shader e' identico a prima, un tap e via.
// ===========================================================================
vec3 lensSample(vec2 px, float radiusPx, vec2 drag) {
  vec3 sum = textureLod(uImage, px / uResolution, 0.0).rgb;
  // sotto mezzo pixel il disco e' sub-pixel e la media vale il tap singolo:
  // esce subito. Con blurPx = soft * (0.35 + 3.1 * edge) questo spegne la
  // lente su tutto il centro dello schermo anche in piena esalazione, ed e'
  // il grosso del risparmio (a soft 1 tappa solo oltre rad ~0.22).
  if (radiusPx < 0.5 && dot(drag, drag) < 0.25) return sum;
  for (int i = 0; i < OW_LENS_TAPS; i++) {
    float a = 2.39996 * float(i) + 0.7 * uBreath; // l'anello ruota: niente esagono
    float r = radiusPx * sqrt((float(i) + 0.5) / float(OW_LENS_TAPS));
    vec2 o = vec2(cos(a), sin(a)) * r + drag * ((float(i) + 1.0) / float(OW_LENS_TAPS));
    sum += textureLod(uImage, (px + o) / uResolution, 0.0).rgb;
  }
  return sum / float(OW_LENS_TAPS + 1);
}

// il campo nudo alla stessa densita come color, per i prelievi del cut-up
vec3 fieldAt(vec2 px) {
  vec3 c = uExposure * textureLod(uImage, px / uResolution, 0.0).rgb;
  return c * (1.0 + 0.045 * uBreath);
}

void main() {
  // --- respiro: pressione sul campo e lente che va e torna a fuoco ---------
  vec2 px = gl_FragCoord.xy;
  vec2 ndc = (px - 0.5 * uResolution) / min(uResolution.x, uResolution.y);
  float rad = length(ndc) * 2.0;   // ~0 al centro, ~1 al bordo corto
  float soft = 1.0 - uFocus;

  // barrel radiale: zero al centro E zero a fuoco. Lo zero a fuoco non e'
  // estetica, e' obbligatorio: con un offset non intero nella tenuta il
  // filtro bilineare del target 16F terrebbe la periferia molle per sempre.
  float press = -soft * uBreathPress;
  px += ndc * min(uResolution.x, uResolution.y) * (rad * rad * press * 0.016);

  // il fuoco si perde dalla periferia verso dentro: al centro, dove sta il
  // marchio 3D, la lente tiene sempre
  float focusEdge = smoothstep(0.16, 0.92, rad);
  float blurPx = soft * (0.35 + 3.1 * focusEdge) * uDotScale;

  // --- displacement: la materia si piega e cola lungo la streamline -------
  vec2 drag = vec2(0.0);
  if (uDisplaceAmount > 0.0) {
    float aspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 uv = px / uResolution;
    vec2 p = vec2(uv.x * aspect, uv.y);   // isotropo: 1 unita' = altezza
    float t = uDisplaceTime;

    // respiro interno: la piega si carica e si scarica (19.4 s), la scia va e
    // viene (27.1 s). Periodi incommensurabili: a occhio non si ripete mai.
    float swell = 0.55 + 0.45 * (0.5 + 0.5 * sin(t * 0.324));
    float smear = 0.35 + 0.65 * (0.5 + 0.5 * sin(t * 0.232 + 1.9));

    // niente letture oltre il bordo: l'ampiezza si spegne sui margini
    vec2 m = min(uv, 1.0 - uv);
    float border = smoothstep(0.0, 0.045, min(m.x, m.y));

    float amp = OW_AMP * uDisplaceAmount * swell * border * owPool(p, t)
              * (1.0 + 0.6 * uFlash);   // al flash la materia sussulta

    // integrazione a ritroso: off entra nel campo del passo successivo
    vec2 off = vec2(0.0);
    vec2 first = vec2(0.0);
    float w = amp / OW_WSUM;
    for (int i = 0; i < OW_STEPS; i++) {
      off += w * owFlow(p + off * OW_SELF, t - float(i) * OW_STEP_SEC);
      if (i == 0) first = off;
      w *= OW_DECAY;
    }

    float k = uResolution.y;            // 1 unita' isotropa = altezza in px
    px += off * k;                      // la piega
    drag = (first - off) * k * smear;   // la scia: il campo resta indietro
  }

  vec3 color = uExposure * lensSample(px, blurPx, drag);

  // densita', non colore: un soffio di esposizione e i neri che si alzano
  // quando il campo e' gonfio. Grigio neutro puro, nessuna tinta.
  color *= 1.0 + 0.045 * uBreath;
  color += vec3(0.0065) * soft * (0.35 + 0.65 * focusEdge);

  // La pittura entra qui: sopra il campo, sotto cut-up, pallini e grana, che
  // la trattano come materia. Lettura alla A|V: il secco mostra solo dove il
  // bagnato e' sottile, il rilievo e' il gradiente di luminanza a due scale
  // (1px le setole, 3px il corpo del tratto) e la luce punta al marchio.
  if (uPaintA.x > 0.001) {
    vec2 puv = gl_FragCoord.xy / uResolution;
    const vec3 PW = vec3(0.2126, 0.7152, 0.0722);
    vec3 wt = texture(uPaint, puv).rgb;
    vec3 dr = texture(uPaintDry, puv).rgb * 0.7;
    // SOLO VALORE: l'avvezione del pennello-mouse + il bleed fanno ringing
    // canale per canale, e sul cremisi il ringing e' l'ARCOBALENO (verde
    // dove R sfonda, viola dove G sfonda). La materia e' scalare; la tinta
    // la mette il campo sotto. Stucco che cola, non pennellate colorate.
    float wv = dot(wt, PW);
    float dv = dot(dr, PW);
    float cov = clamp(wv * 6.0, 0.0, 1.0);
    float pv = wv + dv * (1.0 - cov) * uPaintA.y;
    vec2 ppx = 1.0 / vec2(textureSize(uPaint, 0));
    float pgx = dot(texture(uPaint, puv + vec2(ppx.x, 0.0)).rgb - texture(uPaint, puv - vec2(ppx.x, 0.0)).rgb, PW);
    float pgy = dot(texture(uPaint, puv + vec2(0.0, ppx.y)).rgb - texture(uPaint, puv - vec2(0.0, ppx.y)).rgb, PW);
    float pgx3 = dot(texture(uPaint, puv + vec2(ppx.x * 3.0, 0.0)).rgb - texture(uPaint, puv - vec2(ppx.x * 3.0, 0.0)).rgb, PW);
    float pgy3 = dot(texture(uPaint, puv + vec2(0.0, ppx.y * 3.0)).rgb - texture(uPaint, puv - vec2(0.0, ppx.y * 3.0)).rgb, PW);
    vec2 pld = normalize(vec2(0.5) - puv + 1e-4);
    float rel = (dot(vec2(-pgx, -pgy), pld) * 0.8 + dot(vec2(-pgx3, -pgy3), pld) * 0.35) * uPaintA.z * 3.4;
    // il rilievo NON porta colore suo: ombreggia (moltiplicativo, mai
    // negativo) e il lucido sui colmi e' la pittura stessa piu' accesa —
    // il bianco-azzurro additivo di prima sfrangiava i bordi in ciano
    pv *= clamp(1.0 + rel * 0.9, 0.3, 1.7);
    pv += pv * pow(max(rel, 0.0) * 2.2, 3.0) * 0.6;
    // la tinta e' UNA, quella del campo in quel punto (la rampa del look):
    // nel buio profondo la pittura si spegne con lui invece di sbiancare
    float fl = dot(color, PW);
    vec3 tint = clamp(color / max(fl, 5e-3), 0.0, 2.2);
    vec3 paint = pv * tint;
    float pa = clamp(cov + dv * 2.0 * uPaintA.y, 0.0, 1.0) * uPaintA.x;
    color = mix(color, paint, pa) + paint * uPaintA.w * cov;
  }

  // Le vene entrano qui: dopo la lente e prima di cut-up, flash, pallini e
  // grana, che devono trattarle come materia del campo e non come un
  // sovrimpresso. Il target e' HDR: il filamento centrale sfonda il bianco
  // e il soft clip del flash lo arrotola come una sorgente vera.
  color += texture(uVeins, gl_FragCoord.xy / uResolution).rgb;

  // --- L'ENTITA' DI LUCE: nucleo, alone e LAME -----------------------------
  // Il fondo e il marchio erano due scene separate: un campo che scorre e,
  // sopra, un solido illuminato da una sua luce privata. Qui c'e' UNA sola
  // sorgente — un corpo luminoso che deriva nel campo — e tutto discende da
  // lei: il nucleo, l'alone, le lame che ne escono, e (fuori da questo
  // shader) la lampada che accende il monolite quando le passa vicino.
  //
  // Struttura rubata ad A|V (Entity: core + aloni + Dispersion): gaussiane
  // per canale con sigma diverso, cosi' il bordo scivola sul caldo senza
  // stampare una frangia colorata.
  if (uLamp.z > 0.001) {
    float k = 1.0 / uResolution.y;          // tutto in unita' di ALTEZZA
    vec2 d = (gl_FragCoord.xy - uLamp.xy) * k;
    float r = length(d);

    vec3 sig = vec3(0.055, 0.050, 0.043) * (1.0 + 0.45 * soft);
    vec3 core = exp(-2.0 * (r * r) / (sig * sig));
    vec3 halo = exp(-2.0 * (r * r) / (sig * sig * 90.0)) * 0.42;

    // LE LAME. Non un gradiente radiale: raggi veri, che nascono dal fatto
    // che la luce passa FRA le cose. L'angolo porta un campo a creste (due
    // scale incommensurabili, che derivano lentamente: le lame si aprono e
    // si chiudono senza ciclo percepibile) e il raggio lo smorza.
    float ang = atan(d.y, d.x);
    float la = 1.0 - abs(fract(ang * 1.9 - uTime * 0.012 + 0.5) - 0.5) * 2.0;
    float lb = 1.0 - abs(fract(ang * 4.3 + uTime * 0.021 + 0.5) - 0.5) * 2.0;
    float blades = pow(la, 3.0) * 0.62 + pow(lb, 5.0) * 0.38;

    // sei prelievi verso la sorgente: dove il campo e' denso la lama si
    // interrompe. E' poca roba — il gather a 40 tap dell'originale gira a un
    // quarto di risoluzione, qui siamo a schermo pieno — ma bastano a far
    // leggere la luce come se passasse attraverso la materia.
    float through = 0.0;
    {
      const int TAPS = 6;
      vec2 stepv = (uLamp.xy - gl_FragCoord.xy) / float(TAPS) * 0.9;
      // dither IGN: senza, sei tap stampano sei anelli concentrici
      float jit = fract(52.9829189 * fract(0.06711056 * gl_FragCoord.x
                                         + 0.00583715 * gl_FragCoord.y));
      vec2 p2 = gl_FragCoord.xy + stepv * jit;
      float w = 1.0, wsum = 0.0;
      for (int i = 0; i < TAPS; i++) {
        through += dot(fieldAt(p2), vec3(0.2126, 0.7152, 0.0722)) * w;
        wsum += w; w *= 0.88; p2 += stepv;
      }
      through /= max(wsum, 1e-4);
    }
    // la materia MANGIA la lama (trasmittanza, non somma: il fumo di A|V
    // occlude la luce gia' disegnata invece di aggiungersi)
    float transm = exp(-through * 2.6);

    // caduta col raggio + la nebbia del campo, cosi' le lame non partono
    // tutte dallo stesso punto e non arrivano mai al bordo tutte uguali
    float fall = exp(-r * 1.5) * (1.0 - exp(-r * 7.0));
    float fog = owPool(vec2(gl_FragCoord.x * k, gl_FragCoord.y * k), uTime * 0.04);
    float shaft = blades * fall * transm * fog * 1.25;

    color += uLampCol * (core + halo + shaft) * uLamp.z;
  }

  // flash di luce: esposizione che spara e rientra, contenuta
  color *= 1.0 + uFlash * 1.3;

  // soft clip filmico quando brucia
  float roll = uFlash;
  color = mix(color, 1.0 - exp(-color * 1.7), roll * 0.5);

  // layer halftone: pallini su griglia, soglia bayer = bordo ditherato intorno al mouse
  {
    float cellPx = 5.0 * uDotScale;
    vec2 cell = floor(gl_FragCoord.xy / cellPx);
    vec2 center = (cell + 0.5) * cellPx;

    const float B[16] = float[16](
      0.0, 8.0, 2.0, 10.0,
      12.0, 4.0, 14.0, 6.0,
      3.0, 11.0, 1.0, 9.0,
      15.0, 7.0, 13.0, 5.0
    );
    float bayer = (B[int(mod(cell.y, 4.0)) * 4 + int(mod(cell.x, 4.0))] + 0.5) / 16.0;

    float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);

    float d = distance(gl_FragCoord.xy, uDotMouse) / (260.0 * uDotScale);
    float glow = exp(-d * d * 3.0) * uDotReveal;

    // fondo ambientale: poche celle che affiorano e spariscono lentamente.
    // respirano col fuoco: quando la lente molla, si ritirano.
    float ambient = 0.10 * smoothstep(0.75, 1.0, fract(h * 7.31 + uTime * 0.015))
                  * mix(0.30, 1.0, uFocus);
    float intensity = glow + ambient;

    float on = step(bayer, intensity);
    float boost = 1.0 + 0.6 * step(0.97, h); // pallino grande occasionale
    float radius = cellPx * (0.06 + 0.08 * clamp((intensity - bayer) * 1.8, 0.0, 1.0)) * boost;
    float rr = distance(gl_FragCoord.xy, center);
    float dotMask = on * (1.0 - smoothstep(radius - 0.5 * uDotScale, radius + 0.5 * uDotScale, rr));

    color = mix(color, vec3(0.60, 0.57, 0.51), dotMask * 0.5);
  }

  // la grana si ispessisce appena quando la lente molla. NON alzare 0.12 e non
  // toccare uGrainSize: oltre, la grana aggiunge piu' alta frequenza di quanta
  // ne tolga la sfocatura e il defocus smette di leggersi.
  color = filmGrain(color, uTime, uGrainAmount * (1.0 + roll * 1.5 + 0.12 * soft), uGrainSize, uGrainFps, uGrainShadows, uGrainChroma);
  outColor = vec4(color, 1.0);
}
`;

// solo le prime 6 cifre: un #rrggbbaa letto per intero sfasa i canali di un
// byte e tira fuori una tinta satura dal nulla (era il caso di "#46454180")
function hexToRgb(hex) {
  const value = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => channel / 255);
}

// ---------------------------------------------------------------------------
//  REGIA DEL DREAM MODE
//  Il respiro e' l'orologio e l'unica cosa continua: 21 s con una deriva lenta
//  (ciclo ~203 s) perche' due respiri non cadano mai identici. Tutti gli altri
//  eventi hanno una finestra di fase propria, cosi' non scattano mai insieme:
//
//    fase 0.00-0.30  inspira (6.3 s)      la lente si chiude, il campo rientra
//    fase 0.26       FLASH (finestra A)   la luce arriva mentre arriva il fuoco
//    fase 0.30-0.42  tenuta a fuoco (2.5 s)
//    fase 0.35       CUT-UP               taglia solo quando il campo e' nitido
//    fase 0.42-1.00  esala (12.2 s)
//    fase 0.50       DISPLACEMENT         il campo e' gia' molle: si trascina
//    fase 0.68       FLASH (finestra B)
//    fase 0.90       PALETTE              campo scuro e molle: non si vede il
//                                         momento in cui cambia la temperatura
// ---------------------------------------------------------------------------
const BREATH = {
  period: 21, // s, il ciclo nominale
  drift: 0.11, // deriva lenta: +-2.3 s, ciclo ~203 s
  inhale: 0.3, // fine inspirazione   -> 6.3 s
  hold: 0.42, // fine tenuta a fuoco -> 2.5 s, poi 12.2 s di esalazione
  focusFloor: 0.08, // non va mai perfettamente fuori fuoco
};
// reduced motion: lente spenta. A 1 lensSample esce al primo if e il display
// shader e' bit per bit quello di prima, costo zero.
const REDUCED_FOCUS = 1;

// 1 = a fuoco, 0 = molle. Inspira svelto, tiene, esala lungo. smoothstep su
// tutti e tre i tratti: derivata nulla agli estremi, nessuno scatto nel giro.
function breathAt(seconds) {
  const raw = seconds / BREATH.period + BREATH.drift * Math.sin(seconds * 0.031);
  const n = Math.floor(raw);
  const phase = raw - n;
  const { inhale, hold, focusFloor } = BREATH;
  let u;
  if (phase < inhale) u = phase / inhale;
  else if (phase < hold) u = 1;
  else u = 1 - (phase - hold) / (1 - hold);
  u = u * u * (3 - u - u);
  return { n, phase, focus: focusFloor + (1 - focusFloor) * u };
}

// ---------------------------------------------------------------------------
//  I(t): L'INTENSITA' DI ESTRUSIONE — la manopola del film liquido
//
//  Non e' un seno: un seno si legge come loop dopo due giri. Qui la fase
//  avanza con due derive incommensurabili (periodi ~86 s e ~214 s), e dentro
//  ogni ciclo la sorgente sta aperta a regime per il tratto lungo e poi si
//  CHIUDE per una finestra la cui larghezza e profondita' cambiano a ogni
//  ciclo: a volte si richiude appena (il film si buca e si ricuce), a volte
//  va a zero (il marchio si perde del tutto e deve riformarsi).
//
//  Il marchio c'e' per la maggior parte del tempo: la perdita e' un evento.
// ---------------------------------------------------------------------------
function cycleHash(n) {
  const v = Math.sin(n * 12.9898) * 43758.5453;
  return v - Math.floor(v);
}

function driveAt(seconds, conf) {
  const raw =
    seconds / conf.period +
    0.075 * Math.sin(seconds * 0.0731) +
    0.045 * Math.sin(seconds * 0.0294 + 1.7);
  const n = Math.floor(raw);
  const u = raw - n;
  // ampiezza di alimentazione: respira appena, il film non e' mai immobile
  const fed = conf.fed * (0.94 + 0.06 * Math.sin(seconds * 0.51 + n));
  // la finestra di magra: 0.55..1.45 volte la nominale
  const width = conf.starve * (0.55 + 0.9 * cycleHash(n * 1.7));
  const start = 1 - width;
  if (u < start) return { intensity: fed, phase: u / Math.max(start, 1e-3), starving: 0 };
  // quanto a fondo va la magra: nel `deep` dei casi la sorgente chiude del
  // tutto, altrimenti resta un filo di alimentazione e il film si buca senza
  // perdersi
  const r = cycleHash(n * 1.7 + 0.37);
  const depth = r < conf.deep ? 0 : 0.18 + 0.34 * ((r - conf.deep) / (1 - conf.deep));
  const w = (u - start) / width;
  let d;
  if (w < 0.32) d = w / 0.32;
  else if (w < 0.72) d = 1;
  else d = 1 - (w - 0.72) / 0.28;
  d = d * d * (3 - 2 * d);
  return { intensity: fed + (depth - fed) * d, phase: u, starving: d };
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

  setLiquid(amount) {
    this.#engine.setLiquid?.(amount);
  }

  // il morph dei look (A|V): chi tiene il riferimento alla config la muta
  // frame per frame e questo riporta alle uniform i valori che l'init aveva
  // fissato una volta sola (pigmento, esposizione, pesi della pittura)
  refreshLook() {
    this.#engine.refreshLook?.();
  }

  // l'entita' di luce del fondo come LAMPADA per chi sta davanti (il marchio
  // 3D, il land): stessa sorgente, cosi' le scene non sono due disegni
  // sovrapposti ma un ambiente solo. Senza questo inoltro la chiamata dal
  // componente cadeva nel vuoto (optional chaining: nessun errore, nessuna
  // luce) e il marchio restava cieco rispetto al fondo.
  getLamp() {
    return this.#engine.getLamp?.() || null;
  }

  dispose() {
    this.#engine.dispose();
  }
}

const idle = { dispose() {} };

function mount(canvas, config) {
  // bisezione dal vivo (solo dev): ?nopaint ?nopig ?nofluid spengono un
  // layer alla volta per isolare un artefatto di colore senza toccare file
  try {
    const q = new URLSearchParams(location.search);
    if (q.has("nopaint") && config.paint) config.paint = { ...config.paint, enabled: false };
    if (q.has("nopig") && config.pigment) config.pigment = { ...config.pigment, enabled: false };
    if (q.has("nofluid") && config.fluid)
      config.fluid = { ...config.fluid, brushStrength: 0, distortion: 0 };
    if (q.has("noliquid") && config.liquid)
      config.liquid = { ...config.liquid, enabled: false };
    if (q.has("flatlight")) {
      // tre luci IDENTICHE: se un'iride sopravvive anche cosi', il colore
      // non viene dal lighting ma da una texture che perde (unit leak)
      config.keyLight = config.ambient;
      config.rim = config.ambient;
      if (config.palettes)
        config.palettes = config.palettes.map((p) => ({
          ambient: p.ambient,
          keyLight: p.ambient,
          rim: p.ambient,
        }));
    }
  } catch (e) {}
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

  // il film liquido gira solo sul percorso float: gli serve un render target
  // in virgola mobile in ping-pong e il campo di velocita' del fluido
  const liquid = config.liquid || {};
  const wantLiquid = Boolean(floatTargets && liquid.enabled && liquid.mask);

  const heightProgram = floatTargets
    ? createProgram(gl, heightShader(`${defines}\n#define FLUID${wantLiquid ? "\n#define LIQUID" : ""}`))
    : null;
  const fluidProgram = floatTargets ? createProgram(gl, fluidShader) : null;
  const liquidProgram = wantLiquid ? createProgram(gl, liquidShader) : null;
  const lighting = createProgram(gl, lightingShader(defines));
  const display = createProgram(gl, displayShader);
  if (
    !lighting ||
    !display ||
    (floatTargets && (!heightProgram || !fluidProgram)) ||
    (wantLiquid && !liquidProgram)
  ) {
    for (const program of [heightProgram, fluidProgram, liquidProgram, lighting, display])
      gl.deleteProgram(program);
    return idle;
  }

  const controller = new AbortController();
  const { signal } = controller;
  const observers = [];
  let disposed = false;

  // va letto qui: serve sia agli uniform iniziali del display che a simulate()
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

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
    "uPigA",
    "uPigCenter",
    "uPig0",
    "uPig1",
    "uPig2",
    "uPig3",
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
      "uLogoMask",
      "uLogoFlow",
      "uLogoCenter",
      "uLogoSize",
      "uTime",
    ]);
  const liquidUniforms =
    liquidProgram &&
    locate(liquidProgram, [
      "uResolution",
      "uField",
      "uSource",
      "uFlow",
      "uSourceCenter",
      "uSourceSize",
      "uIntensity",
      "uDiffusion",
      "uReaction",
      "uThreshold",
      "uLoss",
      "uFeed",
      "uAdvect",
      "uDrip",
      "uWetting",
      "uSeed",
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
    "uDotMouse",
    "uDotReveal",
    "uDotScale",
    "uFocus",
    "uBreath",
    "uBreathPress",
    "uDisplaceAmount",
    "uDisplaceTime",
    "uLamp",
    "uLampCol",
    "uVeins",
    "uPaint",
    "uPaintDry",
    "uPaintA",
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
  // con reduced motion la lente resta a fuoco e il barrel e' un no-op esatto:
  // i due uniform non si toccano piu' e il loop non li aggiorna
  gl.uniform1f(displayUniforms.uFocus, 1);
  gl.uniform1f(displayUniforms.uBreath, 0);
  gl.uniform1f(displayUniforms.uBreathPress, reduceMotion ? 0 : (config.dream?.press ?? 1));
  gl.uniform1f(displayUniforms.uDisplaceAmount, 0);
  gl.uniform1f(displayUniforms.uDisplaceTime, 0);
  gl.uniform3f(displayUniforms.uLamp, 0, 0, 0);
  gl.uniform3f(displayUniforms.uLampCol, 1, 0.86, 0.72);
  gl.uniform1i(displayUniforms.uVeins, 3);
  // L'ARCOBALENO AL MOUSE (25.11): l'unita' 3 e' il tap delle vene nel
  // display, ma simulate() ci binda la VELOCITY del fluido (RG16F) a ogni
  // passo. Con le vene accese il loro draw la ricopriva; spente, il display
  // sommava la velocity cruda come colore: verde=+y, rosso=+x, l'iride che
  // seguiva il gesto. Questo nero 1x1 chiude il buco a fine simulate().
  const blackTexture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, blackTexture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
    new Uint8Array([0, 0, 0, 255]));
  gl.uniform1i(displayUniforms.uPaint, 4);
  gl.uniform1i(displayUniforms.uPaintDry, 5);
  {
    const p = config.paint;
    if (p?.enabled)
      gl.uniform4f(displayUniforms.uPaintA, p.amount, p.memory ?? 0.4, p.impasto ?? 0.5, p.glow ?? 0);
    else gl.uniform4f(displayUniforms.uPaintA, 0, 0, 0, 0);
  }

  // il motore delle vene: curve + filamenti + polvere, nel suo target HDR
  const veinsEngine = config.veins?.enabled
    ? createVeins(gl, { config: config.veins, halfFloat: !!halfFloatTargets })
    : null;

  // la pittura di Sanguis: simulazione in ping-pong, colori dalle fermate
  // della stessa palette del pigmento
  const paintEngine = config.paint?.enabled
    ? createPaint(gl, {
        config: config.paint,
        halfFloat: !!halfFloatTargets,
        stops: config.pigment?.stops ?? pigmentStops(config.pigment?.palette ?? 20),
      })
    : null;

  // --- PIGMENTO ----------------------------------------------------------
  // La rampa viene miscelata qui sul processore (il cursore scorre continuo
  // fra le sei palette), cosi' nel fragment restano quattro vec3.
  function applyPigment() {
    const p = config.pigment;
    gl.useProgram(lighting);
    if (!p || !p.enabled) {
      gl.uniform4f(lightingUniforms.uPigA, 0, 0, 0, 1);
      return;
    }
    // fermate su misura in `stops`, altrimenti il cursore sulle sei di A|V
    const stops = p.stops ?? pigmentStops(p.palette);
    gl.uniform4f(lightingUniforms.uPigA, p.amount, p.colour, p.impasto, p.exposure);
    gl.uniform3fv(lightingUniforms.uPig0, stops[0]);
    gl.uniform3fv(lightingUniforms.uPig1, stops[1]);
    gl.uniform3fv(lightingUniforms.uPig2, stops[2]);
    gl.uniform3fv(lightingUniforms.uPig3, stops[3]);
  }
  applyPigment();

  // il centro e' in pixel del buffer di lighting, non del canvas
  function applyPigmentCenter() {
    const p = config.pigment;
    if (!p || !p.enabled) return;
    const v = config.veins || {};
    gl.useProgram(lighting);
    gl.uniform2f(
      lightingUniforms.uPigCenter,
      lightingSize.width * (0.5 + (v.offsetX || 0)),
      lightingSize.height * (0.5 - (v.offsetY || 0))
    );
  }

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
  const logoUniforms = locate(logoProgram, ["uLogo", "uLogoAmount", "uProm"]);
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
  gl.uniform4f(logoUniforms.uProm, 0, 0, 0, 0.3);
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
  let liquidAmountTarget = 0;
  let liquidAmountCurrent = 0;
  // il promontorio: ogni tanto (12-26s) il campo si alza in un punto per
  // qualche secondo e si riassorbe — una campana smootherstep, mai un salto
  const prom = { x: 0, y: 0, r: 0.35, peak: 0, t0: -1, dur: 0, next: 7 + Math.random() * 9 };
  let logoCurrent = 0;

  // maschera del marchio per la turbolenza nel fluido: unità 5, sempre sua
  let fieldReady = false;
  // enabled: false spegne del tutto la sagoma che imprime turbolenza nel
  // fluido (in home non deve esserci estrusione del marchio nello sfondo)
  const field = config.logoField?.enabled === false ? null : config.logoField;
  if (fluidProgram && field?.src) {
    const fieldTexture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, fieldTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0); // il gotcha di sempre: l'unità attiva torna la 0
    gl.useProgram(fluidProgram);
    gl.uniform1i(fluidUniforms.uLogoMask, 5);
    gl.uniform1f(fluidUniforms.uLogoFlow, 0);
    const fieldImage = new Image();
    fieldImage.onload = () => {
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, fieldTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, fieldImage);
      gl.activeTexture(gl.TEXTURE0);
      fieldReady = true;
    };
    fieldImage.src = field.src;
  }

  // ---------------------------------------------------------------------
  //  FILM LIQUIDO: unita' 6 = il campo h (ping-pong), 7 = la sagoma S(x),
  //  8 = il fluido dello sfondo. Le unita' 4 e 5 sono del rilievo e della
  //  turbolenza e non si toccano; alla fine di ogni pass l'unita' attiva
  //  torna la 0, altrimenti i render target si bindano sull'unita' sbagliata
  //  e parte un feedback loop.
  // ---------------------------------------------------------------------
  const drive = liquid.drive || {};
  const liquidConf = {
    gridHeight: Math.max(64, Math.round(liquid.height ?? 320)),
    stepsPerSecond: Math.max(1, liquid.steps ?? 120),
    maxSteps: Math.max(1, Math.round(liquid.maxSteps ?? 4)),
    diffusion: liquid.diffusion ?? 0.17,
    reaction: liquid.reaction ?? 0.06,
    thresholdFed: liquid.threshold?.[0] ?? 0.42,
    thresholdStarve: liquid.threshold?.[1] ?? 0.82,
    loss: liquid.loss ?? 0.005,
    feed: liquid.feed ?? 0.006,
    advect: liquid.advect ?? 1,
    drip: liquid.drip ?? 0.05,
    wetting: liquid.wetting ?? 0.25,
    amount: liquid.amount ?? 1.3,
    heightFraction: liquid.heightFraction ?? 0.96,
    widthFraction: liquid.widthFraction ?? 0.94,
    maskScale: liquid.maskScale ?? 1,
    period: drive.period ?? 20,
    starve: drive.starve ?? 0.28,
    deep: drive.deep ?? 0.45,
    fed: drive.fed ?? 0.9,
  };
  let liquidMaskReady = false;
  let liquidMaskTexture = null;
  if (liquidProgram) {
    liquidMaskTexture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, liquidMaskTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0);

    gl.useProgram(liquidProgram);
    gl.uniform1i(liquidUniforms.uField, 6);
    gl.uniform1i(liquidUniforms.uSource, 7);
    gl.uniform1i(liquidUniforms.uFlow, 8);
    gl.uniform1f(liquidUniforms.uDiffusion, liquidConf.diffusion);
    gl.uniform1f(liquidUniforms.uReaction, liquidConf.reaction);
    gl.uniform1f(liquidUniforms.uLoss, liquidConf.loss);
    gl.uniform1f(liquidUniforms.uFeed, liquidConf.feed);
    gl.uniform1f(liquidUniforms.uDrip, liquidConf.drip);
    gl.uniform1f(liquidUniforms.uWetting, liquidConf.wetting);
    gl.uniform1f(liquidUniforms.uThreshold, liquidConf.thresholdStarve);
    gl.uniform1f(liquidUniforms.uIntensity, 0);

    gl.useProgram(heightProgram);
    gl.uniform1i(gl.getUniformLocation(heightProgram, "uLiquid"), 6);
    gl.uniform1f(gl.getUniformLocation(heightProgram, "uLiquidAmount"), 0);

    const maskImage = new Image();
    maskImage.onload = () => {
      // in dev React monta, smonta e rimonta: senza questa guardia la onload
      // del primo motore arriva dopo dispose() e binda una texture gia'
      // cancellata (INVALID_OPERATION in console)
      if (disposed) return;
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, liquidMaskTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, maskImage);
      gl.activeTexture(gl.TEXTURE0);
      liquidMaskReady = true;
      // sotto reduced-motion il fondo e' gia' stato congelato: senza la
      // sagoma il warm-up aveva integrato un campo vuoto (misurato: mean 0).
      // Si rifa' ora che la sorgente c'e'.
      if (reduceMotion) warmed = false;
    };
    maskImage.src = liquid.mask;
  }

  // dream mode: flash di luce, crossfade delle shade, e i tre momenti
  const palettes = (
    config.palettes || [{ ambient: config.ambient, keyLight: config.keyLight, rim: config.rim }]
  ).map((p) => [hexToRgb(p.ambient), hexToRgb(p.keyLight), hexToRgb(p.rim)]);
  const [flashMin, flashMax] = config.flashEvery || [6000, 14000];
  let paletteIndex = 0;
  const colorCurrent = palettes[0].map((c) => [...c]);
  let colorTarget = palettes[0];
  let flashAt = -1e9;
  let nextFlash = performance.now() + 3500 + Math.random() * 4000;

  const dream = config.dream || {};
  // dream.press non sta qui: e' costante, si scrive una volta sola a monte
  const [blendLo, blendHi] = dream.blendRange || [0.45, 1.6];
  const displaceGain = dream.displaceAmount ?? 1;
  const displaceSpeed = dream.displaceSpeed ?? 1;
  const displaceLen = dream.displaceSeconds ?? 1.45;
  const [dispEveryLo, dispEveryHi] = dream.displaceEvery || [2, 3];
  // quadratini specchiati BOCCIATI (25.11: "sembrano pixel"): gain a 0,
  // l'evento non parte mai. Il blocco shader resta ma e' morto.
  const paletteEvery = dream.paletteEvery ?? 2;

  // il flusso del displacement avanza sempre (e' solo un accumulatore): ogni
  // momento parte da uno stato diverso. Fase iniziale casuale.
  let displaceTime = 60 * Math.random();
  let dispAt = -1e9;
  // i primi respiri restano puliti: la pagina si apre calma
  let nextDispBreath = 1 + Math.floor(Math.random() * 2);
  let nextPalBreath = paletteEvery;
  let firedFlash = -1;

  // ------------------------------------------------------------- l'entita'
  // Deriva di Lissajous su periodi incommensurabili (non ripassa mai dove
  // era) piu' una molla che prende il colpo del flash: e' il Wander/Pulse di
  // A|V. Le coordinate stanno in frazione di viewport, 0..1, cosi' il marchio
  // puo' leggerle senza sapere niente di pixel e di dpr.
  const lamp = { x: 0.5, y: 0.45, vx: 0, vy: 0, i: 0, iT: 0 };
  const lampConf = dream.lamp || {};
  const lampGain = lampConf.strength ?? 1;
  let blendSent = -1;

  const randBreaths = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));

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

  let liquidTargets = [];
  const liquidSize = { width: 0, height: 0 };

  const formats = {
    rgba16f: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR],
    rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR],
    r32f: [gl.R32F, gl.RED, gl.FLOAT, gl.NEAREST],
    // il campo h vuole il filtro lineare: l'avvezione legge a coordinate
    // non intere e con NEAREST il film si muoverebbe a scatti di cella
    r16f: [gl.R16F, gl.RED, gl.HALF_FLOAT, gl.LINEAR],
  };

  function createTarget(width, height, format, wrap = gl.CLAMP_TO_EDGE) {
    const [internalFormat, , , filter] = formats[format];
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    // storage FISSO (A|V M72): immutabile, la GPU lo prepara in circa meta'
    // del tempo di un texImage2D vuoto, e WebGL lo azzera comunque
    gl.texStorage2D(gl.TEXTURE_2D, 1, internalFormat, width, height);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture, framebuffer, complete, width, height };
  }

  // A|V M72: un resize non butta lo stato. Il contenuto del target vecchio
  // si TRAVASA in quello nuovo (stirato, filtro lineare): il fluido, il film
  // liquido e il feedback del lighting sopravvivono invece di ripartire dal
  // nero. Il blit fra float e' permesso; LINEAR e' vietato solo sugli interi.
  function blitTarget(src, dst) {
    if (!src || !dst || !src.complete || !dst.complete) return;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.framebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst.framebuffer);
    gl.blitFramebuffer(
      0, 0, src.width, src.height,
      0, 0, dst.width, dst.height,
      gl.COLOR_BUFFER_BIT, gl.LINEAR,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function deleteTargets(list) {
    for (const { texture, framebuffer } of list.filter(Boolean)) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(framebuffer);
    }
  }

  function createTargets(width, height, format = halfFloatTargets ? "rgba16f" : "rgba8") {
    const oldTargets = targets, oldHeightTarget = heightTarget;
    heightTarget = heightProgram ? createTarget(width, height, "r32f") : null;
    targets = [createTarget(width, height, format), createTarget(width, height, format)];
    if (format !== "rgba8" && !targets.every((target) => target.complete)) {
      deleteTargets([...targets, heightTarget]);
      // i vecchi sono ancora vivi: il tentativo rgba8 li travasa lui
      targets = oldTargets;
      heightTarget = oldHeightTarget;
      return createTargets(width, height, "rgba8");
    }
    // lo stato del ping-pong vive in [0] (l'ultimo letto)
    if (oldTargets.length) blitTarget(oldTargets[0], targets[0]);
    if (oldHeightTarget) blitTarget(oldHeightTarget, heightTarget);
    deleteTargets([...oldTargets, oldHeightTarget]);
  }

  function createFluidTargets(width, height) {
    const old = fluidTargets;
    fluidTargets = [
      createTarget(width, height, "rgba16f", gl.REPEAT),
      createTarget(width, height, "rgba16f", gl.REPEAT),
    ];
    if (old.length) blitTarget(old[0], fluidTargets[0]);
    deleteTargets(old);
    gl.useProgram(fluidProgram);
    gl.uniform2f(fluidUniforms.uResolution, width, height);
  }

  // la griglia del film ha ALTEZZA FISSA: i coefficienti del PDE sono tarati
  // in celle, e se la griglia cambiasse col viewport cambierebbero sia la
  // larghezza del fronte sia il limite di stabilita' della diffusione
  function createLiquidTargets(width, height) {
    const old = liquidTargets;
    liquidTargets = [createTarget(width, height, "r16f"), createTarget(width, height, "r16f")];
    // il film e' STATO vero: travasato (stirato) invece di ripartire da vuoto,
    // cosi' una rotazione del telefono non svuota il marchio liquido
    if (old.length) blitTarget(old[0], liquidTargets[0]);
    deleteTargets(old);
    gl.useProgram(liquidProgram);
    gl.uniform2f(liquidUniforms.uResolution, width, height);
    const side =
      Math.min(height * liquidConf.heightFraction, width * liquidConf.widthFraction) *
      liquidConf.maskScale;
    gl.uniform2f(liquidUniforms.uSourceCenter, width / 2, height / 2);
    gl.uniform1f(liquidUniforms.uSourceSize, Math.max(side, 1));
  }

  const pointer = { x: 0, y: 0, previousX: 0, previousY: 0, lastMove: 0, seen: false };
  const dotMouse = { x: 0, y: 0, reveal: 0, seeded: false };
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

  // `now` e' il tempo di parete (serve solo a capire se il puntatore si sta
  // muovendo), `fieldSeconds` e' l'orologio del campo: durante il warm-up di
  // reduced-motion i due scorrono a velocita' diverse.
  function simulate(now, fieldSeconds) {
    const [read, write] = fluidTargets;
    // sotto reduced-motion il pennello del puntatore e' decorativo quanto il
    // resto: il fondo non si increspa dietro al mouse
    const active = !reduceMotion && pointer.seen && now - pointer.lastMove < 100;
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

    // il quadrato del marchio: stesse frazioni di `.logo-scene .hero-mark`
    // in home.css, applicate al buffer del fluido (che copre il viewport)
    if (field?.src) {
      const side =
        Math.min(
          fluidSize.height * (field.heightFraction ?? 0.86),
          fluidSize.width * (field.widthFraction ?? 0.88),
        ) * (field.markScale ?? 1);
      // la turbolenza del marchio resta accesa anche sotto reduced-motion:
      // con uTime fermo e' una forzante costante, quindi il fluido converge a
      // un punto fisso invece di decadere a zero. Spegnerla lasciava il fondo
      // statico ma spoglio — il campo nudo senza le pieghe.
      gl.uniform1f(fluidUniforms.uLogoFlow, fieldReady ? (field.strength ?? 1) * 0.02 : 0);
      gl.uniform2f(fluidUniforms.uLogoCenter, fluidSize.width / 2, fluidSize.height / 2);
      gl.uniform1f(fluidUniforms.uLogoSize, Math.max(side, 1));
      gl.uniform1f(fluidUniforms.uTime, fieldSeconds);
    }

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, read.texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    fluidTargets = [write, read];
    // l'unita' 3 e' del tap vene nel display: senza vene accese nessuno la
    // ricopre e la velocity verrebbe sommata come colore (l'arcobaleno)
    if (!veinsEngine) gl.bindTexture(gl.TEXTURE_2D, blackTexture);
    gl.activeTexture(gl.TEXTURE0);

    pointer.previousX = pointer.x;
    pointer.previousY = pointer.y;
  }

  // un passo di integrazione del film. `intensity` e' I(t), `seed` la deriva
  // lentissima della bagnabilita' del substrato.
  function liquidStep(intensity, seed) {
    const [read, write] = liquidTargets;
    gl.viewport(0, 0, liquidSize.width, liquidSize.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, write.framebuffer);
    gl.useProgram(liquidProgram);
    gl.uniform1f(liquidUniforms.uIntensity, liquidMaskReady ? intensity : 0);
    // la soglia si interpola fra i due regimi normalizzando su `fed`: a
    // regime (I = drive.fed) vale esattamente threshold[0], non un valore
    // intermedio. Serve: a 0.5 il fronte e' fermo, e pochi centesimi di
    // scarto decidono se il film si gonfia o si mangia da solo.
    const k = Math.min(Math.max(intensity / liquidConf.fed, 0), 1);
    gl.uniform1f(
      liquidUniforms.uThreshold,
      liquidConf.thresholdStarve + (liquidConf.thresholdFed - liquidConf.thresholdStarve) * k,
    );
    gl.uniform1f(liquidUniforms.uSeed, seed);
    // il fluido e' in celle sue e avanza una volta per fotogramma: qui si
    // converte in celle del film e nella frazione di fotogramma del passo
    gl.uniform1f(
      liquidUniforms.uAdvect,
      (liquidConf.advect * liquidSize.height * 60) /
        Math.max(fluidSize.height, 1) /
        liquidConf.stepsPerSecond,
    );
    // il fluido dello sfondo: unita' 8, letto non scritto
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_2D, fluidTargets[0].texture);
    // il campo al passo precedente: unita' 6, la stessa che legge poi il
    // pass dell'altezza. Qui e' il target in LETTURA, il disegno va sull'altro
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, read.texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0); // il gotcha di sempre
    liquidTargets = [write, read];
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
    gl.uniform1f(displayUniforms.uDotScale, pixelRatio);
    if (veinsEngine) veinsEngine.resize(canvas.width, canvas.height);
    if (paintEngine) paintEngine.resize(canvas.width, canvas.height);

    if (liquidProgram) {
      // il marchio sta in un quadrato che su viewport stretti e' limitato
      // dalla LARGHEZZA: a griglia fissa il film perderebbe risoluzione
      // proprio dentro la sagoma (su un 420x900 il lato passa da 307 a 140
      // celle, e il menisco da 1/12 a 1/6 dello spessore dell'asta). La
      // griglia si allunga per compensare, fino a 1.6x: oltre, il costo —
      // che va col quadrato — non vale il guadagno.
      const fit = Math.min(
        1,
        (Math.max(cssWidth, 1) * liquidConf.widthFraction) /
          (Math.max(cssHeight, 1) * liquidConf.heightFraction),
      );
      const liquidHeight = Math.round(liquidConf.gridHeight * Math.min(1.6, 1 / fit));
      // il clamp non e' prudenza astratta: al primo layout il canvas puo'
      // avere altezza 0, e senza tetto la griglia verrebbe larga migliaia di
      // celle (texture che non si alloca, warning e campo morto)
      const liquidWidth = Math.min(
        2048,
        Math.max(64, Math.round((liquidHeight * Math.max(cssWidth, 1)) / Math.max(cssHeight, 1))),
      );
      if (liquidWidth !== liquidSize.width || liquidHeight !== liquidSize.height) {
        liquidSize.width = liquidWidth;
        liquidSize.height = liquidHeight;
        createLiquidTargets(liquidWidth, liquidHeight);
      }
    }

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
    applyPigmentCenter();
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
      if (liquidProgram) {
        // unita' 6: la stessa che legge il pass del film, qui col target che
        // ha appena finito di scrivere. Nessuno sta scrivendo su questo.
        gl.activeTexture(gl.TEXTURE6);
        gl.bindTexture(gl.TEXTURE_2D, liquidTargets[0].texture);
      }
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, fluidTargets[0].texture);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, heightTarget.texture);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, write.framebuffer);
    gl.useProgram(lighting);
    gl.uniform1f(lightingUniforms.uTime, time);
    // il jitter del campionamento cambia a ogni fotogramma: a orologio fermo
    // sarebbe l'ultima cosa rimasta a brillicare
    gl.uniform1f(lightingUniforms.uFrame, reduceMotion ? 0 : frameCount++ % 100000);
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

  // l'istante in cui il campo resta congelato sotto prefers-reduced-motion
  const STILL_SECONDS = 12;
  let stillFrames = 0;

  // Sotto reduced-motion non basta fermare l'orologio: la forzante del
  // marchio dipende da uTime, quindi a tempo fermo il fluido converge a uno
  // stato liscio e il fondo resta spoglio. Qui facciamo correre la
  // simulazione fino a STILL_SECONDS dentro un solo fotogramma — nessun
  // present() in mezzo, quindi a schermo non arriva nessun movimento — e
  // congeliamo su un campo che somiglia a un fotogramma qualunque
  // dell'animazione invece che al suo residuo.
  let warmed = false;
  function warmUpStill() {
    warmed = true;
    const steps = 150;
    for (let i = 1; i <= steps; i++) {
      const t = (STILL_SECONDS * i) / steps;
      if (fluidProgram) simulate(start, t);
      // il film si fa trovare FORMATO: a sorgente aperta e costante il campo
      // converge al suo punto fisso, che e' il marchio pieno. Congelarlo a
      // un istante qualunque di I(t) voleva dire, una volta su tre, un fondo
      // con mezzo marchio sciolto e nessun modo di capire perche'.
      if (liquidProgram) for (let k = 0; k < 8; k++) liquidStep(1, liquidSeed);
      step(t * config.speed);
    }
  }

  let frame = 0;
  let lastNow = start;
  // il passo del film e' fisso in secondi: il numero di integrazioni per
  // fotogramma lo decide il tempo reale, non il refresh dello schermo
  let liquidAccum = 0;
  let liquidSeed = 40 * Math.random();
  function loop(now) {
    frame = requestAnimationFrame(loop);
    // prefers-reduced-motion: l'orologio del campo si ferma. Height, lighting
    // e grana sono TUTTI funzione di uTime, quindi spegnere i soli eventi del
    // dream mode non bastava: il fondo continuava a muoversi da solo (misurato
    // 8/255 di scarto medio al secondo, su una regione senza il marchio).
    // Con uTime fermo il fondo diventa un'immagine. Non 0: a t=0 il campo e'
    // nel suo istante degenere.
    const seconds = reduceMotion ? STILL_SECONDS : (now - start) / 1000;
    const dt = Math.min((now - lastNow) / 1000, 0.05);
    lastNow = now;
    const wasDirty = sizeDirty;
    resize();
    // il resize ora TRAVASA i render target (blitTarget), ma il campo fermo
    // di reduced-motion va comunque ricostruito: il travaso stira, e con un
    // cambio di aspect il fermo-immagine resterebbe deformato per sempre
    if (wasDirty) {
      stillFrames = 0;
      warmed = false;
    }
    if (reduceMotion) {
      if (!warmed) {
        warmUpStill();
        stillFrames = 0;
      }
    } else if (fluidProgram) {
      const wall = performance.now();
      simulate(wall, wall / 1000);
    }

    // ---- il film liquido: l'integrazione del campo di spessore ------------
    // Con la scena di apertura il film sta a peso zero MA la simulazione
    // continuava a integrare a pieno regime: da sola raddoppiava il costo
    // dell'intera home (misurato 47 → 120 fps col ?noliquid). A peso zero
    // il campo si congela e riparte identico quando la scena ∞ lo riaccende.
    const liquidAlive = liquidAmountTarget > 0 || liquidAmountCurrent > 0.003;
    if (liquidProgram && !reduceMotion && liquidAlive) {
      // la bagnabilita' del substrato deriva lentissima (ciclo ~80 s di
      // pattern): i buchi non si aprono due volte negli stessi punti
      liquidSeed += dt * 0.012;
      const { intensity } = driveAt(seconds, liquidConf);
      const stepLen = 1 / liquidConf.stepsPerSecond;
      liquidAccum += dt;
      for (let i = 0; i < liquidConf.maxSteps && liquidAccum >= stepLen; i++) {
        liquidStep(intensity, liquidSeed);
        liquidAccum -= stepLen;
      }
      // tab tornato in primo piano: l'arretrato si butta, non si recupera
      if (liquidAccum > 2 * stepLen) liquidAccum = 2 * stepLen;
    }
    if (Math.abs(logoTarget - logoCurrent) > 0.001) {
      logoCurrent += (logoTarget - logoCurrent) * Math.min(dt * 2.4, 1);
      gl.useProgram(logoProgram);
      gl.uniform1f(logoUniforms.uLogoAmount, logoCurrent);
      // il rilievo del marchio entra nel campo: a immagine ferma va ricostruita
      if (reduceMotion) warmed = false;
    }
    // stesso trattamento per il peso del film liquido: entra ed esce in
    // dissolvenza quando si cambia scena
    if (Math.abs(liquidAmountTarget - liquidAmountCurrent) > 0.001) {
      liquidAmountCurrent +=
        (liquidAmountTarget - liquidAmountCurrent) * Math.min(dt * 1.8, 1);
      gl.useProgram(heightProgram);
      gl.uniform1f(
        gl.getUniformLocation(heightProgram, "uLiquidAmount"),
        liquidAmountCurrent,
      );
      if (reduceMotion) warmed = false;
    }

    // ---- il promontorio occasionale ---------------------------------------
    if (!reduceMotion) {
      if (prom.t0 < 0 && seconds > prom.next) {
        prom.t0 = seconds;
        prom.dur = 7 + Math.random() * 5;
        // mai al centro esatto (li' c'e' il marchio): un anello attorno
        const an = Math.random() * 6.2832;
        const rr = 0.35 + Math.random() * 0.5;
        prom.x = Math.cos(an) * rr * (gl.canvas.width / Math.max(gl.canvas.height, 1));
        prom.y = Math.sin(an) * rr;
        prom.r = 0.26 + Math.random() * 0.3;
        prom.peak = 0.5 + Math.random() * 0.55;
      }
      let pa = 0;
      if (prom.t0 >= 0) {
        const p = (seconds - prom.t0) / prom.dur;
        if (p >= 1) {
          prom.t0 = -1;
          prom.next = seconds + 12 + Math.random() * 14;
        } else {
          const bell = p < 0.5 ? p * 2 : (1 - p) * 2;
          const e = bell * bell * bell * (bell * (bell * 6 - 15) + 10);
          pa = prom.peak * e;
        }
      }
      gl.useProgram(logoProgram);
      gl.uniform4f(logoUniforms.uProm, prom.x, prom.y, pa, prom.r);
    }

    // ---- il respiro: l'unica cosa continua del dream mode -----------------
    const breath = reduceMotion
      ? { n: 0, phase: 0, focus: REDUCED_FOCUS }
      : breathAt(seconds);
    const focus = breath.focus;
    const soft = 1 - focus;
    displaceTime += dt * displaceSpeed;

    // ---- i momenti: ognuno ha la sua finestra di fase, mai due insieme ----
    if (!reduceMotion) {
      // FLASH: resta randomico come prima (6-14 s di attesa), ma aspetta la
      // prossima finestra invece di cadere a caso: a 0.26 arriva mentre la
      // lente arriva a fuoco, a 0.68 a meta' esalazione. Cadenza reale ~9-12 s.
      // i 3 s di anticipo non sono un dettaglio: le due finestre distano 8.8 e
      // 12.2 s, senza slack un sorteggio lungo salta una finestra e il buco
      // diventa 21 s. Con lo slack ogni finestra fa fuoco: 8.8 / 12.2 s.
      if (now >= nextFlash - 3000) {
        const slot =
          breath.phase >= 0.26 && breath.phase < 0.3
            ? 0
            : breath.phase >= 0.68 && breath.phase < 0.72
              ? 1
              : -1;
        if (slot >= 0 && firedFlash !== breath.n * 2 + slot) {
          firedFlash = breath.n * 2 + slot;
          flashAt = now;
          nextFlash = now + flashMin + Math.random() * (flashMax - flashMin);
        }
      }

      // PALETTE: staccata dal flash. A fase 0.90 il campo e' molle, scuro e
      // con blend basso: la temperatura cambia senza che si veda il momento.
      if (breath.phase >= 0.9 && breath.phase < 0.94 && breath.n >= nextPalBreath) {
        nextPalBreath = breath.n + paletteEvery;
        paletteIndex = (paletteIndex + 1) % palettes.length;
        colorTarget = palettes[paletteIndex];
      }

      // DISPLACEMENT: in esalazione, dove il campo e' gia' molle e pigro.
      // Non puo' mai scattare a fuoco: l'ampiezza e' moltiplicata per `soft`.
      if (breath.phase >= 0.5 && breath.phase < 0.54 && breath.n >= nextDispBreath) {
        nextDispBreath = breath.n + randBreaths(dispEveryLo, dispEveryHi);
        dispAt = now;
      }

    }

    // inviluppo del displacement: 0.42 s per caricarsi, 0.68 per mollare
    let dispEnv = 0;
    const dispT = (now - dispAt) / 1000;
    if (dispT >= 0 && dispT < displaceLen) {
      const a = Math.min(dispT / 0.42, 1);
      const b = Math.min((displaceLen - dispT) / 0.68, 1);
      dispEnv = a * a * (3 - 2 * a) * b * b * (3 - 2 * b);
    }
    const displaceAmount = dispEnv * displaceGain * (0.35 + 0.65 * soft);

    const sinceFlash = (now - flashAt) / 1000;
    const flashEnv = sinceFlash < 0.09 ? sinceFlash / 0.09 : Math.exp(-(sinceFlash - 0.09) * 4.5);
    // il blob di pallini insegue il mouse con un filo di inerzia
    if (pointer.seen && !dotMouse.seeded) {
      dotMouse.x = pointer.x;
      dotMouse.y = pointer.y;
      dotMouse.seeded = true;
    }
    // config.dots === false: il layer halftone non si rivela mai (il lab
    // /looks lo vuole spento: i pallini sopra la materia leggono come dither)
    dotMouse.reveal +=
      ((pointer.seen && config.dots !== false ? 1 : 0) - dotMouse.reveal) *
      Math.min(dt * 3, 1);
    dotMouse.x += (pointer.x - dotMouse.x) * Math.min(dt * 7, 1);
    dotMouse.y += (pointer.y - dotMouse.y) * Math.min(dt * 7, 1);
    const dotRatio = canvas.height / Math.max(cssHeight, 1);

    gl.useProgram(display);
    gl.uniform2f(
      displayUniforms.uDotMouse,
      dotMouse.x * dotRatio,
      canvas.height - dotMouse.y * dotRatio,
    );
    gl.uniform1f(displayUniforms.uDotReveal, dotMouse.reveal);
    gl.uniform1f(displayUniforms.uFlash, flashEnv * (config.flashStrength ?? 1));

    // ---- l'entita' di luce: dove sta e quanto accende ---------------------
    // La deriva e' lentissima (periodi 71 e 97 s, e 53 e 61 sull'altro asse:
    // nessun rapporto semplice, quindi il giro non si chiude mai). La molla
    // prende il colpo del flash e lo restituisce oscillando, cosi' nei momenti
    // la luce SI MUOVE invece di limitarsi a cambiare intensita'.
    {
      const s = seconds;
      const tx = 0.5 + 0.30 * Math.sin((s * 2 * Math.PI) / 71.0)
                     + 0.12 * Math.sin((s * 2 * Math.PI) / 97.0 + 2.1);
      const ty = 0.46 + 0.22 * Math.sin((s * 2 * Math.PI) / 53.0 + 0.7)
                      + 0.09 * Math.sin((s * 2 * Math.PI) / 61.0 + 1.3);
      // molla: accelerazione verso il bersaglio, smorzata. Il flash la calcia.
      const kick = flashEnv * 0.9;
      lamp.vx += ((tx - lamp.x) * 1.6 + (tx - 0.5) * kick) * dt;
      lamp.vy += ((ty - lamp.y) * 1.6 + (ty - 0.46) * kick) * dt;
      const damp = Math.exp(-dt / 0.55);
      lamp.vx *= damp;
      lamp.vy *= damp;
      lamp.x += lamp.vx * dt;
      lamp.y += lamp.vy * dt;

      // intensita': respira col fuoco (a fuoco e' un punto, molle e' un alone
      // largo) e spara sul flash. Mai a zero: e' la luce della scena, non un
      // momento che va e viene.
      lamp.iT = (0.26 + 0.34 * focus + 1.5 * flashEnv) * lampGain;
      lamp.i += (lamp.iT - lamp.i) * Math.min(dt / 0.25, 1);

      gl.uniform3f(
        displayUniforms.uLamp,
        lamp.x * canvas.width,
        (1 - lamp.y) * canvas.height,   // GL conta dal basso
        lamp.i,
      );
      // la tinta viene dalla fermata alta del pigmento: la luce della scena e'
      // fatta della stessa materia del campo, non e' un faretto bianco
      const hi = config.pigment?.stops?.[3] || [0.9, 0.78, 0.7];
      gl.uniform3f(displayUniforms.uLampCol, hi[0], hi[1] * 0.92, hi[2] * 0.86);
    }
    if (!reduceMotion) {
      gl.uniform1f(displayUniforms.uFocus, focus);
      gl.uniform1f(displayUniforms.uBreath, focus * 2 - 1);
      gl.uniform1f(displayUniforms.uDisplaceAmount, displaceAmount);
      if (displaceAmount > 0) gl.uniform1f(displayUniforms.uDisplaceTime, displaceTime);
    }

    // LE SCIE: nessun passaggio nuovo, basta modulare l'accumulo temporale che
    // il lighting pass ha gia'. Esalando l'immagine resta indietro (blend
    // ~0.036, coda ~0.9 s), a fuoco si richiude (~0.128). E' questo che rende
    // il displacement una scia invece di un glitch.
    const blend = config.surface.blend * (reduceMotion ? 1 : blendLo + (blendHi - blendLo) * focus);
    if (Math.abs(blend - blendSent) > 0.0004) {
      gl.useProgram(lighting);
      gl.uniform1f(lightingUniforms.uBlend, (blendSent = blend));
    }

    // crossfade della shade verso la palette corrente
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

    // reduced-motion: il campo e' gia' quello definitivo, uscito dal warm-up.
    // Niente altri step(): l'accumulo del lighting, a orologio fermo, si
    // rimangerebbe proprio le scie che il warm-up e' servito a costruire.
    // Due present() (uno basterebbe, il secondo copre il doppio buffer) e poi
    // il rAF resta vivo solo per accorgersi di un resize.
    if (reduceMotion) {
      if (stillFrames > 1) return;
      stillFrames++;
      drawVeins(STILL_SECONDS, dt);
      // la pittura sotto reduced-motion: il pre-roll la porta a regime e
      // quest'unico passo la lascia ferma ma piena, non una tela nera
      if (paintEngine) paintEngine.draw(1 / 60, STILL_SECONDS, null);
      present(seconds);
      return;
    }

    step(seconds * config.speed);
    drawVeins(seconds, dt);
    drawPaint(seconds, dt);
    present(seconds);
  }

  // il tratto del mouse per la pittura, in uv del buffer (y in su)
  const paintMouse = { x: 0.5, y: 0.5, px: 0.5, py: 0.5, amp: 0, lx: 0, ly: 0 };
  function drawPaint(t, dt) {
    if (!paintEngine) return;
    const ratio = canvas.height / Math.max(cssHeight, 1);
    const ux = (dotMouse.x * ratio) / Math.max(canvas.width, 1);
    const uy = 1 - (dotMouse.y * ratio) / Math.max(canvas.height, 1);
    // Il tratto spinge con (b - a), cioe' con lo SPOSTAMENTO del fotogramma:
    // a mano ferma quel vettore e' nullo e la scia qui sotto non avrebbe
    // niente da spingere. Quindi l'ultimo spostamento vero si conserva, e
    // mentre l'ampiezza decade la corrente continua a correre in quella
    // direzione — e' il colore che finisce di scorrere dopo il gesto.
    const dx = ux - paintMouse.x;
    const dy = uy - paintMouse.y;
    if (Math.hypot(dx, dy) > 1e-4) {
      paintMouse.lx = dx;
      paintMouse.ly = dy;
    }
    paintMouse.x = ux;
    paintMouse.y = uy;
    paintMouse.px = ux - paintMouse.lx;
    paintMouse.py = uy - paintMouse.ly;
    // IL GESTO LASCIA UNA SCIA (01.12). L'ampiezza era binaria: piena mentre
    // la mano si muoveva, zero 120 ms dopo che si fermava. Una pennellata
    // vera non si interrompe con la mano — il colore continua a correre
    // ancora un attimo e poi si posa. Qui l'ampiezza sale subito e decade con
    // una costante di ~0.45 s, quindi il tratto finisce invece di sparire.
    const target =
      pointer.seen && performance.now() - pointer.lastMove < 120
        ? (config.paint.mouseBrush ?? 0.5)
        : 0;
    const kBrush = target > paintMouse.amp ? 1 : 1 - Math.exp(-dt / 0.45);
    paintMouse.amp += (target - paintMouse.amp) * kBrush;
    paintEngine.draw(dt, t, paintMouse);
  }

  // ------------------------------------------------------------------------
  //  La dream mode delle vene, mouse-reattiva. In A|V il fascio si piega via
  //  dal movimento dell'entita' (il termine drag*sin(wind-a0)) e la vista si
  //  trascina col drag; qui l'entita' in movimento E' il mouse: il suo moto
  //  fa il vento, la sua posizione inclina la camera del fascio, il centro
  //  lo segue appena. Fermo il mouse, resta il respiro lento dei suoi
  //  oscillatori. Sotto reduced-motion niente vento e niente camera.
  // ------------------------------------------------------------------------
  const veinsMouse = { x: 0, y: 0, vx: 0, vy: 0, seeded: false };
  function drawVeins(t, dt) {
    if (!veinsEngine) return;
    const v = config.veins;
    const mx = dotMouse.x * (canvas.height / Math.max(cssHeight, 1));
    const my = canvas.height - dotMouse.y * (canvas.height / Math.max(cssHeight, 1));
    if (!veinsMouse.seeded) {
      veinsMouse.x = mx;
      veinsMouse.y = my;
      veinsMouse.seeded = true;
    }
    const k = Math.min(dt * 4, 1);
    veinsMouse.vx += ((mx - veinsMouse.x) / Math.max(dt, 1e-3) - veinsMouse.vx) * k;
    veinsMouse.vy += ((my - veinsMouse.y) / Math.max(dt, 1e-3) - veinsMouse.vy) * k;
    veinsMouse.x = mx;
    veinsMouse.y = my;
    veinsEngine.draw(
      t,
      [canvas.width * (0.5 + (v.offsetX || 0)), canvas.height * (0.5 + (v.offsetY || 0))],
      reduceMotion ? null : veinsMouse
    );
  }

  frame = requestAnimationFrame(loop);

  return {
    setLogo(amount) {
      logoTarget = amount;
    },
    // DOVE STA LA LUCE, per chi disegna sopra. Il monolite la legge a ogni
    // fotogramma e se ne serve come lampada: e' l'unico modo perche' fondo e
    // marchio siano la stessa scena e non due disegni sovrapposti.
    // x,y in frazione di viewport con y che cresce verso il BASSO (come il
    // DOM), i = quanto accende, col = la sua tinta.
    getLamp() {
      const hi = config.pigment?.stops?.[3] || [0.9, 0.78, 0.7];
      return { x: lamp.x, y: lamp.y, i: lamp.i, col: hi };
    },
    // il marchio liquido si spegne per scena: nella vista di apertura, dove
    // davanti c'è il marchio 3D in cemento, la sua eco bagnata è di troppo.
    // Il valore va a zero in dissolvenza, non di scatto (vedi il loop).
    setLiquid(amount) {
      liquidAmountTarget = amount * (liquidConf?.amount ?? 1.3);
    },
    // le uniform che l'init fissa una volta sola, rilette dalla config viva.
    // La pittura prende i colori nuovi solo sulle pennellate nuove (pickColor
    // legge le fermate allo spawn): e' il modo giusto, la tela si ricolora
    // da sola mentre quella vecchia asciuga e svanisce.
    refreshLook() {
      applyPigment();
      gl.useProgram(display);
      gl.uniform1f(displayUniforms.uExposure, config.exposure);
      const p = config.paint;
      if (p?.enabled)
        gl.uniform4f(displayUniforms.uPaintA, p.amount, p.memory ?? 0.4, p.impasto ?? 0.5, p.glow ?? 0);
      else gl.uniform4f(displayUniforms.uPaintA, 0, 0, 0, 0);
    },
    dispose() {
      disposed = true;
      controller.abort();
      observers.forEach((observer) => observer.disconnect());
      cancelAnimationFrame(frame);
      gl.deleteTexture(logoTexture);
      gl.deleteTexture(blackTexture);
      if (liquidMaskTexture) gl.deleteTexture(liquidMaskTexture);
      for (const { texture, framebuffer } of [
        ...targets,
        ...fluidTargets,
        ...liquidTargets,
        heightTarget,
      ].filter(Boolean)) {
        gl.deleteTexture(texture);
        gl.deleteFramebuffer(framebuffer);
      }
      for (const program of [heightProgram, fluidProgram, liquidProgram, lighting, display])
        gl.deleteProgram(program);
      if (veinsEngine) veinsEngine.dispose();
      if (paintEngine) paintEngine.dispose();
    },
  };
}
