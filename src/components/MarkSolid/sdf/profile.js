// MODALITA' PIATTA — il marchio OW come estrusione del suo profilo.
// Contratto: deve esporre `float sdMarkFlat(vec3 p)`.
//
// Il profilo vero viene da public/ow-sdf.png, bakeato da scripts/bake-sdf.mjs
// del laboratorio (~/ow-solid). Il PNG contiene la distanza con segno su 16
// BIT spezzati in due byte (R alto, G basso); MarkSolid.jsx lo ricompone in
// una texture a VIRGOLA MOBILE, dove la precisione e' massima vicino allo zero
// — cioe' esattamente sulla superficie. Senza questo, a 8 bit, la normale
// mostrava terrazze concentriche.
//
// Convenzione del riquadro: la texture copre un box centrato sull'origine piu'
// largo del marchio, box = vec2(aspect, 1.0) + 2*GLYPH_PAD con PAD = 0.30, cosi'
// la distanza resta valida anche dove il raymarcher cammina fuori dalla sagoma.
// Il pad (0.30) e' piu' largo della distanza massima rappresentata, quindi fuori
// dal riquadro si puo' prendere il massimo fra campione e distanza al riquadro
// senza mai sovrastimare.
//
// Senza texture (uHasGlyph = 0) resta il fallback analitico a due anelli.

export const PROFILE = /* glsl */ `
// distanza 2D a un anello di centro c, raggio r, spessore w
float sdRing2(vec2 p, vec2 c, float r, float w){
  return abs(length(p - c) - r) - w;
}

// distanza 2D a un rettangolo centrato, semilati b
float sdRect2(vec2 p, vec2 b){
  vec2 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

// fallback analitico: la forma a "8" del marchio
float sdMarkProfileFallback(vec2 p){
  float r = 0.215, w = 0.072;
  float a = sdRing2(p, vec2(0.0,  0.235), r, w);
  float b = sdRing2(p, vec2(0.0, -0.235), r, w);
  return smin(a, b, 0.045);
}

const float GLYPH_PAD = 0.30;   // margine bakeato attorno al marchio

// SMUSSATURA DEI TEXEL. Il filtro bilineare di una texture ha il valore
// continuo ma il GRADIENTE discontinuo al bordo di ogni texel. La normale e'
// una derivata del campo, quindi eredita quelle faccette: sulle superfici
// curve si vedevano striature a ventaglio, larghe quanto un texel proiettato.
// Deformando la coordinata con una quintica (derivata prima E seconda nulle
// agli estremi) il bilineare diventa continuo in derivata e le faccette
// spariscono. Costa un fract e un polinomio: NESSUN tap in piu'.
// SMUSSATURA DEI TEXEL. Il filtro bilineare ha il valore continuo ma il
// GRADIENTE discontinuo al bordo di ogni texel. La normale e' una derivata,
// quindi eredita quelle faccette: sulle superfici curve si vedevano striature
// a ventaglio larghe quanto un texel proiettato. Deformando la coordinata con
// una quintica (derivata prima E seconda nulle agli estremi) il bilineare
// diventa continuo in derivata. Costa un fract e un polinomio, nessun tap.
vec2 owSmoothUV(vec2 uv){
  vec2 q = uv*uGlyphRes - 0.5;
  vec2 i = floor(q), f = fract(q);
  f = f*f*f*(f*(f*6.0 - 15.0) + 10.0);
  return (i + 0.5 + f) / uGlyphRes;
}

// La texture contiene la DISTANZA VERA con segno, in virgola mobile: la
// ricompone main.js dal PNG a 16 bit. Niente decodifica qui, e soprattutto
// niente quantizzazione a 8 bit — era quella a stampare terrazze concentriche
// sulla superficie (le "righe di estrusione"): l'errore sulla normale e' il
// rapporto fra passo di quantizzazione e dimensione del texel, e a 8 bit
// valeva circa il 60%.
float sdMarkProfileTexture(vec2 p){
  vec2 box = vec2(uGlyphAspect, 1.0) + 2.0*GLYPH_PAD;
  vec2 uv  = p / box + 0.5;
  float d = texture2D(uGlyph, owSmoothUV(clamp(uv, 0.0, 1.0))).r;

  // FATTORE DI SICUREZZA: alle cuspidi della strozzatura il gradiente vero e'
  // discontinuo e l'interpolazione lo smussa, SOVRASTIMANDO la distanza. La
  // marcia allora supera la superficie e stampa una faccetta piatta. Un
  // fattore < 1 non sposta lo zero (quindi non cambia la sagoma) ma rende il
  // campo conservativo.
  const float GLYPH_SAFE = 0.72;
  return max(d * GLYPH_SAFE, sdRect2(p, 0.5*box));
}

float sdMarkProfile(vec2 p){
  return uHasGlyph > 0.5 ? sdMarkProfileTexture(p) : sdMarkProfileFallback(p);
}

float sdMarkFlat(vec3 p){
  return opExtrude(sdMarkProfile(p.xy), p.z, uDepth);
}
`;
