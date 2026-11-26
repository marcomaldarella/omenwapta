// ===========================================================================
//  IL FILM LIQUIDO ESTRUSO DAL MARCHIO
//
//  Campo di spessore h(x,t) su render target in ping-pong (R16F), integrato
//  in Euleriano esplicito a passo fisso:
//
//    dh/dt = D lap(h) + lam h(1-h)(h-a) + S(x) I(t) - gamma h - u . grad(h)
//
//    D lap(h)          diffusione: il liquido si spande
//    lam h(1-h)(h-a)   reazione bistabile (Allen-Cahn / Nagumo): sopra la
//                      soglia `a` il film si consolida, sotto si ritira da
//                      solo. E' QUESTO il termine che fa "perdere" il
//                      liquido: quando l'alimentazione cala, `a` sale sopra
//                      1/2 e lo stato h=0 invade — le zone sottili
//                      collassano, il marchio si buca e si disfa a
//                      filamenti invece di sbiadire uniforme.
//    S(x) I(t)         sorgente: la sagoma del marchio per l'intensita' di
//                      estrusione (I e' pilotata da CPU, vedi driveAt)
//    gamma h           drenaggio
//    u . grad(h)       avvezione: il campo di velocita' del fluido dello
//                      sfondo (il mouse increspa, e la sagoma gli imprime
//                      turbolenza) piu' la gravita' del film, che cresce
//                      come h^2 — termine di lubrificazione: cola solo
//                      dove c'e' spessore, il velo sottile resta attaccato.
//
//  L'avvezione e' risolta a ritroso sulla caratteristica (semi-lagrangiana):
//  il piede P = x - u dt, e diffusione e reazione si valutano in P. E' la
//  soluzione esatta dell'operatore di trasporto e non ha il limite di
//  Courant della differenza centrata, che a questi gradienti oscillerebbe.
//
//  VINCOLO DI STABILITA': con l'integrazione esplicita il passo e' legato
//  alla diffusione, D dt / dx^2 < 0.25 in 2D. Qui dx = 1 cella e dt = 1, per
//  cui uDiffusion E' quel numero: oltre 0.25 il campo esplode a scacchiera.
//  Per questo la griglia ha un'altezza FISSA (config.liquid.height) e un
//  passo fisso in secondi: i coefficienti non vanno mai ritarati al variare
//  del viewport, e il regime resta sempre quello misurato.
// ===========================================================================

export const liquidShader = `#version 300 es
precision highp float;

uniform vec2 uResolution;   // dimensioni della griglia del campo, in celle
uniform sampler2D uField;   // h al passo precedente
uniform sampler2D uSource;  // S(x): la sagoma del marchio
uniform sampler2D uFlow;    // il fluido dello sfondo: .xy = velocita'
uniform vec2 uSourceCenter; // centro del quadrato della sagoma, in celle
uniform float uSourceSize;  // lato del quadrato della sagoma, in celle
uniform float uIntensity;   // I(t): intensita' di estrusione, 0..1
uniform float uDiffusion;   // D dt
uniform float uReaction;    // lam dt
uniform float uThreshold;   // a (gia' interpolata fra alimentato e affamato)
uniform float uLoss;        // gamma dt
uniform float uFeed;        // ampiezza di S I dt
uniform float uAdvect;      // peso di u, in celle per passo
uniform float uDrip;        // gravita': celle per passo a h = 1
uniform float uWetting;     // disomogeneita' del substrato
uniform float uSeed;        // deriva lenta della disomogeneita'

out vec4 outColor;

// CLAMP_TO_EDGE sul target: fuori dalla griglia il valore e' quello del
// bordo, cioe' flusso nullo attraverso i margini (Neumann). Il film non
// esce dallo schermo e non rientra dall'altra parte.
float hAt(vec2 p) {
  return texture(uField, p / uResolution).r;
}

// la sorgente vive in un quadrato centrato, come la maschera della
// turbolenza nel fluido; la texture ha la y al contrario
float sourceAt(vec2 p) {
  vec2 rel = (p - uSourceCenter) / uSourceSize + 0.5;
  if (rel.x < 0.0 || rel.x > 1.0 || rel.y < 0.0 || rel.y > 1.0) return 0.0;
  return texture(uSource, vec2(rel.x, 1.0 - rel.y)).r;
}

float wHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// value noise a bassa frequenza: NON e' rumore sul risultato, e' la
// bagnabilita' del substrato — il seme che rompe la simmetria quando il
// film si ritira, cosi' i buchi si aprono in punti diversi ogni volta
float wNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x),
             mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  vec2 X = gl_FragCoord.xy;
  float h0 = hAt(X);

  // u = fluido dello sfondo + gravita' del film (h^2: solo dove c'e' spessore)
  vec2 u = texture(uFlow, X / uResolution).xy * uAdvect;
  u.y -= uDrip * h0 * h0;

  // avvezione a ritroso: tutto il resto si valuta nel piede P
  vec2 P = X - u;
  float h = hAt(P);
  float lap = hAt(P + vec2(1.0, 0.0)) + hAt(P - vec2(1.0, 0.0))
            + hAt(P + vec2(0.0, 1.0)) + hAt(P - vec2(0.0, 1.0)) - 4.0 * h;

  float a = uThreshold
          * (1.0 + uWetting * (2.0 * wNoise(X / 26.0 + vec2(uSeed, -0.6 * uSeed)) - 1.0));

  float dh = uDiffusion * lap
           + uReaction * h * (1.0 - h) * (h - a)
           + uFeed * sourceAt(X) * uIntensity
           - uLoss * h;

  // il clamp e' una rete, non il modello: nel regime tarato h resta dentro
  // da solo (h=0 e h=1 sono i due stati stabili della reazione)
  outColor = vec4(clamp(h + dh, 0.0, 1.0), 0.0, 0.0, 1.0);
}
`;
