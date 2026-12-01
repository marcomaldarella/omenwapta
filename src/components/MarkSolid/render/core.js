// Nucleo GLSL del marchio raymarched, versione SITO.
//
// Differenze rispetto al laboratorio (~/ow-solid), tutte dovute al fatto che
// qui il marchio sta SOPRA lo shader di sfondo e non su un fondo nero:
//   1. niente fondale e niente pavimento a specchio: fuori dal solido l'alpha
//      e' zero e si vede il fluido dietro;
//   2. il bordo e' ANTIALIASATO davvero — la marcia tiene il minimo
//      avvicinamento e, quando sfiora senza colpire, ombreggia il punto di
//      massimo accostamento con copertura parziale. Senza, la silhouette
//      sarebbe a scalini (il raymarch da' copertura binaria) e su un fondo
//      vivo si vedrebbe subito;
//   3. colore, luci e rilievo arrivano da uniform, perche' il sito li fa
//      morfare dai look (contratto setMark).
//
// Spazio del modello: marchio centrato sull'origine, altezza 1.0.

export const HEADER = /* glsl */ `
precision highp float;

uniform vec2  uRes;
uniform float uTime;
uniform float uMorph;
uniform float uCrust;
uniform float uDepth;
uniform float uContour;
uniform vec2  uMouse;
uniform float uDrag;
uniform vec2  uCam;
uniform vec2  uSkew;       // inclinazione dell'ASSE di rotazione, in radianti

// LA LAMPADA DELLA SCENA: l'entita' di luce che deriva nel fondo. Non e' una
// seconda chiave da bilanciare — e' la stessa sorgente che disegna le lame
// dietro, e quando passa vicino accende il marchio dalla sua parte.
uniform vec3  uLampDir;
uniform vec3  uLampCol;
uniform float uLampI;
uniform vec3  uKeyDir;
uniform vec2  uJitter;     // scostamento sub-pixel del raggio (accumulo temporale)

// --- materia pilotata dai look (setMark) ---
uniform vec3  uStone;      // colore della pietra
uniform vec3  uKeyCol;     // tinta della chiave
uniform float uKeyI;       // intensita' della chiave
uniform vec3  uRimCol;     // tinta del kicker
uniform float uRimI;       // intensita' del kicker
uniform float uEnv;        // quanto ambiente (tetto basso: mai lucido)
uniform float uRelief;     // scala del rilievo della crosta

// IL MARCHIO NON RESPIRA TUTTO INSIEME. Quattro regioni anatomiche — sella,
// apici, fianchi, pupille (owRegion in volume.js) — ciascuna con il SUO morph
// e il SUO guadagno di rilievo. I valori li calcola il JS una volta per
// fotogramma: qui dentro sarebbero quattro seni per ogni passo di marcia,
// cioe' centinaia per pixel, per un'informazione che non dipende da p.
uniform vec4  uRegM;       // morph locale per regione (lastra -> corpo)
uniform vec4  uRegR;       // quanto si innalza la crosta, per regione
uniform float uFat;        // raggio della sezione del tubo (il "cicciotto")
uniform float uRound;      // k dello smooth-min fra corpo e pupille

uniform sampler2D uGlyph;
uniform float uGlyphAspect;
uniform vec2  uGlyphRes;   // dimensioni della texture, per la smussatura dei texel
uniform float uHasGlyph;

#define MAX_SCULPT 12
uniform vec3  uSculptP[MAX_SCULPT];
uniform float uSculptR[MAX_SCULPT];
uniform float uSculptA[MAX_SCULPT];
uniform int   uSculptN;

// IL PIANO. Il marchio POGGIA: non galleggia piu' nel vuoto.
// La quota va presa sul punto piu' basso VERO del solido, che non e' -0.58: la
// sagoma e' alta 1.0 centrata sull'origine, quindi arriva a -0.50, piu' il
// gonfiaggio nel piano (OW_GROW, 0.022) e il morso della crosta. A -0.60 il
// marchio restava sospeso un decimo della propria altezza sopra lo specchio, e
// fra oggetto e riflesso si apriva uno STACCO — che e' peggio del riflesso
// assente, perche' racconta due oggetti invece di uno appoggiato.
const float FLOOR_Y = -0.527;
const float PI = 3.14159265359;

// INQUADRATURA, misurata sulla fotografia di riferimento.
// Nel riferimento il soggetto occupa il 27% dell'altezza del quadro, ha il 27%
// di aria sopra e sotto di se' il proprio riflesso: e' quella ARIA a far
// leggere l'oggetto come fotografato invece che come logo incollato al bordo.
// Qui il quadro e' quadrato (non e' un ritratto) quindi la proporzione si
// adatta invece di copiarsi: il soggetto si tiene il grosso dell'altezza e il
// resto va in cielo sopra e pavimento sotto.
//
// Il semicampo vale d/3.8, quindi l'altezza del quadro in unita' di modello e'
// d/1.9. Col marchio alto 1.16 (mezza altezza 0.58 con tubo grasso e crosta):
//   d = 1.16 / 0.56 * 1.9 = 3.94
// A 2.36 il marchio copriva il 93% del quadro — nessuna aria, nessun pavimento,
// e la silhouette andava a sbattere contro il bordo del canvas.
// 3.94 metteva il soggetto al 56% e 3.6 al 61%: ancora piccoli per il marchio
// di un'apertura. 3.05 lo porta al 67% dell'altezza, con l'8% di cielo sopra e
// il 23% di pavimento sotto — l'aria e il piano restano (sono loro a farlo
// leggere come oggetto fotografato), ma il soggetto comanda il quadro.
#define CAM_DIST 3.05
// Il centro del quadro cade SOTTO il marchio: il soggetto sale nella meta'
// alta e sotto resta il piano. -0.095 mette il marchio fra l'8% e il 75%
// dell'altezza e la linea di contatto al 77%, che e' la stessa architettura
// del riferimento (soggetto in alto, contatto, riflesso che muore nel nero)
// con il soggetto piu' grande di quanto non sia nella fotografia.
#define CAM_TARGET_Y -0.095

// PAVIMENTO A SPECCHIO: e' un SECONDO giro completo di marcia (normali, ombre,
// occlusione) sui pixel sotto l'orizzonte. Sulla fascia bassa si spegne — li'
// il marchio resta appoggiato al buio e la composizione regge lo stesso.
#ifndef REFLECT
  #define REFLECT 1
#endif

#ifndef MARCH_STEPS
  #define MARCH_STEPS 168
#endif
#ifndef SHADOW_STEPS
  #define SHADOW_STEPS 24
#endif
#ifndef AO_STEPS
  #define AO_STEPS 4
#endif
`;

export const UTILS = /* glsl */ `
mat2 rot2(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }

float hash11(float p){ p = fract(p*0.1031); p *= p+33.33; p *= p+p; return fract(p); }
float hash13(vec3 p3){
  p3 = fract(p3*0.1031); p3 += dot(p3, p3.zyx+31.32);
  return fract((p3.x+p3.y)*p3.z);
}
vec3 hash33(vec3 p3){
  p3 = fract(p3*vec3(0.1031,0.1030,0.0973));
  p3 += dot(p3, p3.yxz+33.33);
  return fract((p3.xxy+p3.yxx)*p3.zyx);
}

float vnoise(vec3 x){
  vec3 i = floor(x), f = fract(x);
  f = f*f*(3.0-2.0*f);
  float n000 = hash13(i+vec3(0,0,0)), n100 = hash13(i+vec3(1,0,0));
  float n010 = hash13(i+vec3(0,1,0)), n110 = hash13(i+vec3(1,1,0));
  float n001 = hash13(i+vec3(0,0,1)), n101 = hash13(i+vec3(1,0,1));
  float n011 = hash13(i+vec3(0,1,1)), n111 = hash13(i+vec3(1,1,1));
  return mix(mix(mix(n000,n100,f.x), mix(n010,n110,f.x), f.y),
             mix(mix(n001,n101,f.x), mix(n011,n111,f.x), f.y), f.z);
}

float fbm(vec3 p, int oct, float lac, float gain){
  float a = 0.5, s = 0.0, n = 0.0;
  for (int i = 0; i < 8; i++){
    if (i >= oct) break;
    s += a; n += a * vnoise(p); p *= lac; a *= gain;
  }
  return n / max(s, 1e-5);
}

float smin(float a, float b, float k){
  float h = clamp(0.5 + 0.5*(b-a)/k, 0.0, 1.0);
  return mix(b, a, h) - k*h*(1.0-h);
}
float smax(float a, float b, float k){ return -smin(-a, -b, k); }

float sdSphere(vec3 p, float r){ return length(p) - r; }
float sdTorus(vec3 p, vec2 t){
  vec2 q = vec2(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}
float sdBox(vec3 p, vec3 b){
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}
float opExtrude(float d2, float z, float h){
  vec2 w = vec2(d2, abs(z) - h);
  return min(max(w.x, w.y), 0.0) + length(max(w, 0.0));
}
`;

export const MAP = /* glsl */ `
// ------------------------------------------------------------------ strati
// IL CONTOUR, ESTRUSO NELLA MATERIA. Prima le isolinee erano disegnate nel
// post: una seconda marcia, linee bianche in sovrimpressione e la superficie
// sotto abbassata al 12% — cioe' il marchio SPARIVA e restava un grafico.
// Erano anche iso-distanza DALLA CAMERA: giravano sul solido come un velo
// appiccicato allo schermo, ed e' il motivo per cui il 3d sembrava finto.
//
// Qui invece gli strati sono GEOMETRIA: un'onda triangolare sulla quota z del
// modello scava gradini veri nel campo. Girano col solido, si auto-ombreggiano
// e prendono la luce della chiave come il resto della pietra. L'ampiezza la
// detta uContour, quindi la finestra automatica resta quella di prima.
//
// Pendenza aggiunta al campo = 2*AMP/STEP: con 0.0013 e 0.015 vale 0.17, che
// sta nel budget di marcia lasciato libero dalla crosta.
float terraceField(vec3 p){
  if (uContour < 0.001) return 0.0;
  const float STEP = 0.015;
  const float AMP  = 0.0013;
  float tri = abs(fract(p.z / STEP) - 0.5) * 2.0;   // 0 sul gradino, 1 a meta'
  return AMP * tri * clamp(uContour * 2.2, 0.0, 1.0);
}

float mapSolid(vec3 p){
  // L'ASSE DI ROTAZIONE SI CORICA. Non e' un taglio della forma — il marchio
  // non si deforma mai: e' l'asse attorno a cui gira che ogni tanto si
  // inclina, come una trottola che nuta. Due rotazioni RIGIDE di pochi gradi
  // (rollio sul piano dello schermo e beccheggio), quindi il campo di distanza
  // resta esatto e non serve riscalare la marcia.
  {
    float ca = cos(uSkew.x), sa = sin(uSkew.x);
    p.xy = mat2(ca, sa, -sa, ca) * p.xy;
    float cb = cos(uSkew.y), sb = sin(uSkew.y);
    p.yz = mat2(cb, sb, -sb, cb) * p.yz;
  }

  // LE REGIONI, una volta per passo: la crosta e il volume le rileggono dalle
  // globali invece di ricalcolarle (owRegion e' economica — distanze e
  // smoothstep, nessun noise — ma qui si paga per ogni passo di marcia).
  gReg = owRegion(p);
  gMorph = dot(gReg, uRegM);
  float dFlat = sdMarkFlat(p);
  float dVol  = sdMarkVolume(p);
  float d = mix(dFlat, dVol, smoothstep(0.0, 1.0, gMorph));
  d = sculptField(p, d);
  d = crustDisplace(p, d);
  d -= terraceField(p);
  // gli strati aggiungono pendenza al campo: finche' ci sono, la marcia va
  // tenuta piu' corta o overshoota e stampa bande vuote sulla pietra
  float safe = 1.0 - 0.14 * clamp(uContour * 2.2, 0.0, 1.0);
  // il morph ora varia NELLO SPAZIO, e un mix con peso variabile non e' piu'
  // una distanza esatta: fra due regioni il campo e' ottimista della
  // differenza fra lastra e corpo per il gradiente del peso. L'escursione fra
  // regioni la tiene stretta il JS (+-0.085), qui si lascia comunque un 4% di
  // margine sul passo — e' la stessa prudenza del contour, non un caso nuovo.
  safe *= 0.96;
  return d * safe;
}

// Tetraedro a 4 campioni con epsilon SCALATO sulla distanza: con un epsilon
// fisso, da vicino la normale legge sotto il pixel (scintillio) e da lontano
// sopra (normale impastata). Proporzionale a t resta costante in pixel.
vec3 calcNormal(vec3 p, float t){
  const vec2 k = vec2(1.0, -1.0);
  float e = max(0.0008, 0.0011*t);
  return normalize(
    k.xyy * mapSolid(p + k.xyy*e) +
    k.yyx * mapSolid(p + k.yyx*e) +
    k.yxy * mapSolid(p + k.yxy*e) +
    k.xxx * mapSolid(p + k.xxx*e));
}

// Ombra morbida. La soglia di contatto e' proporzionale a t come nella marcia
// primaria: con un epsilon fisso piu' piccolo del margine con cui la marcia
// dichiara il colpo, il primo campione rilegge se stesso come ostacolo e il
// solido diventa nero dappertutto tranne i bordi.
float softShadow(vec3 ro, vec3 rd, float tmin, float tmax, float k){
  float res = 1.0, t = tmin, ph = 1e20;
  for (int i = 0; i < SHADOW_STEPS; i++){
    float h = mapSolid(ro + rd*t);
    if (h < 0.0015*t){ return 0.0; }
    float y = h*h/(2.0*ph);
    float dd = sqrt(max(h*h - y*y, 0.0));
    res = min(res, k*dd/max(0.0001, t - y));
    ph = h; t += clamp(h, 0.02, 0.22);
    if (t > tmax) break;
  }
  return clamp(res, 0.0, 1.0);
}

float calcAO(vec3 p, vec3 n){
  // L'OCCLUSIONE LEGGE LA FORMA LISCIA. Campionata sulla crosta, a ogni passo
  // trovava un granello davanti al naso e restituiva occlusione piena: ne
  // uscivano CHIAZZE NERE a strappo sparse sui tubi e dentro le pupille, che
  // non sono ombra ma campo mal letto. L'occlusione e' un termine di forma —
  // deve chiudere le concavita' del marchio, non contare le scaglie. (E'
  // anche il risparmio piu' grosso del frame: la crosta e' il pezzo caro, e
  // qui veniva valutata AO_STEPS volte per pixel.)
  gNoCrust = true;
  float occ = 0.0, sca = 1.0;
  for (int i = 0; i < AO_STEPS; i++){
    float h = 0.012 + 0.09*float(i)/float(AO_STEPS - 1);
    float d = mapSolid(p + n*h);
    occ += (h - d)*sca;
    sca *= 0.72;
  }
  gNoCrust = false;
  return clamp(1.0 - 2.2*occ, 0.0, 1.0);
}
`;

export const RENDER = /* glsl */ `
struct Hit {
  float t;        // distanza del colpo
  bool  hit;
  float nearT;    // t del massimo accostamento
  float nearR;    // minimo di d/t lungo il raggio: serve per l'antialias
  bool  escaped;  // true = il raggio e' uscito davvero; false = finiti i passi
};

Hit march(vec3 ro, vec3 rd, float tmax, int budget){
  Hit h; h.t = 0.0; h.hit = false; h.nearT = 0.0; h.nearR = 1e9; h.escaped = false;
  float t = 0.02;
  float pt = t;

  // il bound del ciclo resta costante (lo vuole GLSL), il budget lo accorcia
  for (int i = 0; i < MARCH_STEPS; i++){
    if (i >= budget) break;
    float d = mapSolid(ro + rd*t);

    float ratio = d / max(t, 1e-4);
    if (ratio < h.nearR){ h.nearR = ratio; h.nearT = t; }

    if (d < 0.0){
      // bisezione sul segno: riporta il colpo sulla superficie vera. Senza,
      // il punto resta dove capita e sui fianchi curvi si vedono bande a
      // iso-distanza.
      float a = pt, b = t;
      for (int k = 0; k < 6; k++){
        float m = 0.5*(a + b);
        if (mapSolid(ro + rd*m) > 0.0) a = m; else b = m;
      }
      h.t = 0.5*(a + b); h.hit = true; h.nearR = 0.0; h.nearT = h.t; return h;
    }
    // epsilon proporzionale a t: costante in PIXEL, non in unita' di mondo
    if (d < 0.0005*t){ h.t = t; h.hit = true; h.nearR = 0.0; h.nearT = t; return h; }

    pt = t;
    // passo adattivo: si corre dove il campo e' pulito, si rallenta vicino
    // alla superficie, dove la crosta aggiunge pendenza e un passo lungo
    // SALTEREBBE il solido lasciando chiazze vuote. Il tetto era 0.86 e in
    // volata la silhouette usciva a
    // GRADINI sui bordi dove la crosta morde: con la crosta la stima di
    // distanza e' ottimista e il raggio scavalca il bordo invece di sfiorarlo.
    // RILASSAMENTO. Il displacement della crosta rende il campo non-Lipschitz:
    // la distanza stimata e' OTTIMISTA e un passo pieno scavalca la superficie
    // (lamelle/gradini). Ora che il dettaglio fine e' passato al bump sulle
    // normali, nella SDF restano solo basse frequenze e il fattore puo' stare
    // nella banda sana 0.5-0.7 invece di strozzarsi a 0.38 vicino al bordo.
    t += d * mix(0.52, 0.70, smoothstep(0.012, 0.10, d));
    if (t > tmax){ h.escaped = true; break; }
  }
  h.t = t;
  return h;
}

// Colore del solido e sua COPERTURA. Quando il raggio sfiora senza colpire ma
// passa entro un pixel, si ombreggia il punto di massimo accostamento con
// copertura parziale: e' quello che da' il bordo morbido invece dei gradini.
vec3 renderSolid(vec3 ro, vec3 rd, out float cov, int budget){
  Hit h = march(ro, rd, 9.0, budget);

  // mezza larghezza angolare di un pixel: la proiezione usa 1.9*ww e uv
  // copre 1 unita' su uRes.y pixel
  float px = 1.0 / (1.9 * max(uRes.y, 1.0));

  float t;
  if (h.hit){
    cov = 1.0;
    t = h.t;
  } else if (!h.escaped){
    // FINITI I PASSI, non uscito dalla scena: la superficie e' li' davanti,
    // il budget e' bastato solo ad avvicinarsi. Trattarlo come un mancato
    // colpo (copertura parziale su un punto che non sta sulla superficie)
    // stampava FACCETTE piatte dal bordo netto: il "3d che si rompe".
    cov = 1.0;
    t = h.nearT;
  } else {
    cov = 1.0 - smoothstep(0.0, 1.7*px, h.nearR);
    if (cov <= 0.002){ cov = 0.0; return vec3(0.0); }
    t = h.nearT;
  }

  vec3 pos = ro + rd*t;
  vec3 nor = calcNormal(pos, h.t);
  // il dettaglio fine della crosta entra QUI, come increspatura della pelle:
  // nella geometria rompeva la marcia (vedi crustBumpNormal)
  nor = crustBumpNormal(pos, nor, h.t);

  float ao  = calcAO(pos, nor);
  vec3 kdir = normalize(uKeyDir);
  float ndlS = max(dot(nor, kdir), 0.0);
  // bias scalato sulla pendenza: dove la luce arriva di striscio il raggio
  // d'ombra rade la superficie a lungo e con un epsilon piccolo rilegge se
  // stesso (acne: tutto il terminatore si annerisce)
  // il margine tiene conto anche del RILIEVO della crosta: tarato sulla forma
  // liscia, il raggio d'ombra ripartiva dentro una scaglia e si auto-ombreggiava
  // a macchie (le chiazze nere a strappo sui tubi)
  float bias = 0.0015*t + 0.014*(1.0 - ndlS) + 0.009*uCrust*uRelief;
  float sha = softShadow(pos + nor*bias, kdir, bias*2.5, 5.0, 12.0);

  return surfaceColor(pos, nor, rd, ao, sha, t);
}

vec3 renderScene(vec2 uv, out float alpha){
  float yaw = uCam.x, pitch = uCam.y;
  // L'inquadratura e' quella misurata sul riferimento (vedi CAM_DIST): il
  // soggetto occupa poco piu' di meta' quadro, ha aria sopra e il piano sotto.
  float dist = CAM_DIST;
  vec3 ro = vec3(sin(yaw)*cos(pitch), sin(pitch), cos(yaw)*cos(pitch)) * dist;
  ro.y += 0.02;
  // il centro del quadro cade sotto il marchio: il soggetto sta in alto e sotto
  // resta il pavimento, come nella fotografia
  vec3 ta = vec3(0.0, CAM_TARGET_Y, 0.0);
  vec3 ww = normalize(ta - ro);
  vec3 uu = normalize(cross(ww, vec3(0.0,1.0,0.0)));
  vec3 vv = cross(uu, ww);
  vec3 rd = normalize(uv.x*uu + uv.y*vv + 1.9*ww);

  float cov;
  vec3 col = renderSolid(ro, rd, cov, MARCH_STEPS);
  // si lavora PREMOLTIPLICATO finche' non si e' finito di comporre: il solido e
  // il riflesso sono due strati con copertura diversa, e sommarli "dritti"
  // darebbe un alone chiaro sul bordo del marchio
  vec3 pre = col * cov;
  alpha = cov;

#if REFLECT
  // ───────────────────────────────────────────────── IL MARCHIO POGGIA
  // Un solo rimbalzo sul piano y = FLOOR_Y. E' il pezzo che trasforma un logo
  // che galleggia in un OGGETTO FOTOGRAFATO: nel riferimento non c'e' nessuna
  // ombra portata (il piano e' nero), c'e' solo il riflesso — ed e' lui a dare
  // il peso e a dire dove sta il soggetto nello spazio.
  //
  // Lo strato ha una SUA copertura, non piena: il riflesso e' lo specchio nero,
  // quindi trasparente. Dove sopra non c'e' marchio l'alpha resta zero e si
  // vede la pagina, non una lastra grigia.
  if (alpha < 0.999 && rd.y < -0.0005){
    float tf = (FLOOR_Y - ro.y) / rd.y;
    if (tf > 0.0 && tf < 24.0){
      vec3 fp  = ro + rd*tf;
      vec3 rrd = reflect(rd, vec3(0.0, 1.0, 0.0));
      float rcov;
      // si riparte appena sopra il piano: esattamente sul piano il primo
      // campione rileggerebbe il contatto come ostacolo
      // un terzo dei passi: quello che si perde lo nasconde lo specchio,
      // che e' gia' sfocato dal floorMirror
      vec3 refl = renderSolid(fp + vec3(0.0, 0.0015, 0.0), rrd, rcov, MARCH_STEPS / 3);
      if (rcov > 0.002){
        float k = floorMirror(fp, rd) * rcov;
        k = clamp(k, 0.0, 1.0);
        pre   += refl * k * (1.0 - alpha);
        alpha += k * (1.0 - alpha);
      }
    }
  }
#endif

  // si torna al colore "dritto": il MAIN rimoltiplica per l'alpha dopo il post
  return pre / max(alpha, 1e-4);
}
`;

export const MAIN = /* glsl */ `
varying vec2 vUv;

void main(){
  vec2 frag = vUv * uRes;
  // Il raggio parte da un punto leggermente diverso a ogni fotogramma: la
  // media di piu' fotogrammi e' il vero antialias, e insieme leviga la grana
  // della crosta e rende continue le isolinee.
  vec2 uv = (frag + uJitter - 0.5*uRes) / uRes.y;

  float alpha;
  vec3 col = renderScene(uv, alpha);
  if (alpha <= 0.0){ gl_FragColor = vec4(0.0); return; }

  col = postProcess(col, vUv, frag);

  // three compone con premultipliedAlpha: il colore va gia' moltiplicato
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

export const VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
