// MODALITA' VOLUME — il marchio diventa corpo.
// Contratto: deve esporre 'float sdMarkVolume(vec3 p)'.
//
// IMPIANTO (riscritto il 25.11 dopo aver guardato il glifo vero).
// Il marchio NON e' due ciambelle: e' un "8" fatto di due occhielli a LENTE,
// a punta ai lati, con cuspidi affilate dove si incontrano, e dentro ciascuno
// una PUPILLA piena. Modellarlo con ellissi dava una pappa che non era quel
// marchio. Quindi il volume non reinventa la forma: prende la sagoma VERA
// ('sdMarkProfile', la SDF 2D bakeata dal glifo) e la gonfia.
//
// MISURE prese sul glifo (public/ow-glyph.png, bbox 608x791 px, altezza = 1.0):
//   pupilla alta   centro (0.000, +0.2206)   raggio 0.1030
//   pupilla bassa  centro (0.000, -0.3818)   raggio 0.1030
// (sono asimmetriche davvero: la bassa sta molto piu' in basso)
//
// ─────────────────────────────────────────────────────────────────────────────
// 26.11 — LA SEZIONE NON ERA TONDA, ED E' IL MOTIVO PER CUI IL MARCHIO
// SEMBRAVA UN NASTRO.
//
// Misurando la SDF bakeata (minimo del campo lungo scansioni orizzontali) la
// SEMIASTA del marchio risulta VARIABILE:
//     fianchi occhiello alto   0.0614
//     fianchi occhiello basso  0.0379
//     apici (y ~ +-0.46)       0.0210
//     strozzatura (y ~ -0.08)  0.0692
//     pupille                  0.1025
// cioe' il glifo NON e' monolineare: e' un'asta modulata, sottile alle punte e
// grossa ai fianchi. Il gonfiaggio a cuscino pero' usava un raggio COSTANTE
// (uFat, 0.09). Il conto della sezione, al fianco:
//     profondita' = 2*sqrt(r^2 - (r - W)^2) = 0.170   con r=0.09, W=0.0614
//     larghezza   = 2*W                     = 0.123
// cioe' un nastro IN PIEDI, profondo il 40% piu' che largo, con il fianco
// piatto — ed e' esattamente la parete scura che si vedeva sull'interno degli
// anelli. All'apice (W=0.021) il rapporto diventa 2.2 a 1: una PINNA, ed e'
// la cuspide pizzicata che si vedeva in cima.
//
// La sezione e' un cerchio solo quando il raggio del cuscino UGUAGLIA la
// semiasta locale: li' profondita' e larghezza valgono entrambe 2W. Quindi il
// raggio non puo' essere una costante, deve essere un CAMPO — owAstaR qui
// sotto, una legge presa sulle misure invece che una manopola a occhio.

export const VOLUME = /* glsl */ `
// ─────────────────────────────────────────────────────────────────────────────
// MANOPOLE (candidate a diventare uniform)
// ─────────────────────────────────────────────────────────────────────────────
#define OW_FAT   uFat    // raggio della sezione del tubo (uniform: i look lo morfano)
#define OW_ROUND uRound  // k dello smooth-min fra corpo e pupille (uniform)
const float OW_GROW  = 0.022;  // di quanto la sagoma si gonfia ANCHE nel piano

// Pupille, misurate sul glifo
const vec2  OW_EYE_HI = vec2(0.0,  0.2206);
const vec2  OW_EYE_LO = vec2(0.0, -0.3818);
const float OW_EYE_R  = 0.1030;

// GONFIAGGIO A CUSCINO.
// Data la distanza 2D della sagoma, questa e' la sua versione 3D con sezione
// semicircolare di raggio r: nel pieno lo spessore e' r, verso il bordo la
// sezione si chiude a quarto di cerchio e il profilo in pianta resta ESATTO.
// E' l'operazione che trasforma una lastra tagliata in un tubo monolinea
// cicciotto senza inventare una geometria diversa.
float owPillow(float d2, float z, float r){
  return opExtrude(d2 + r, z, 0.0) - r;
}

// ─────────────────────────────────────────────────────────────────────────────
// LA SEMIASTA, PUNTO PER PUNTO.
// Attorno a ciascun occhiello la larghezza dell'asta dipende da DOVE si sta
// sulla circonferenza, e il parametro naturale e' il seno dell'angolo rispetto
// al centro della pupilla:
//     s = +1  apice  (la punta, asta sottilissima)
//     s =  0  fianco (il ventre dell'occhiello, asta piena)
//     s = -1  verso la strozzatura (dove i due occhielli si saldano: massa)
// Per l'occhiello basso il verso si ribalta. Non serve nessuna atan: s e'
// semplicemente la componente verticale normalizzata.
//
// Il valore e' una SCALA, non un'assoluta: uFat resta la manopola dei look e
// qui dentro vale "semiasta al fianco", cosi' il respiro della materia continua
// a funzionare senza riaprire il nastro in piedi.
// semiasta relativa attorno a UN occhiello, dato il seno dell'angolo
float owAstaLobe(float s){
  // apice: 0.0210 / 0.0614 = 0.342 del fianco — ma non si scende fino in fondo,
  // perche' sotto ~0.5 il tubo diventa un filo e la crosta non ci sta piu'
  // dentro (il rilievo sarebbe piu' alto del raggio e mangerebbe la punta).
  float w = mix(1.0, 0.52, smoothstep(0.22, 0.92, s));
  // strozzatura: 0.0692 / 0.0614 = 1.127. E' li' che il marchio ha la sua
  // massa, e serve che si legga come saldatura piena e non come due anelli
  // appoggiati.
  return mix(w, 1.127, smoothstep(0.10, 0.78, -s));
}

float owAstaR(vec2 q){
  // NIENTE RAMO SULLA SELLA. Scegliere l'occhiello con un if faceva saltare il
  // raggio proprio sulla strozzatura — da 1.127 (saldatura dell'occhiello alto)
  // a 0.695 (fianco magro di quello basso): uno SCALINO di materia dove il
  // marchio ha la sua massa maggiore. I due lobi si calcolano entrambi e si
  // mescolano su una banda larga attorno alla sella.
  vec2  vh = q - OW_EYE_HI;
  vec2  vl = q - OW_EYE_LO;
  float rh = max(length(vh), 1e-4);
  float rl = max(length(vl), 1e-4);

  float wh = owAstaLobe( vh.y / rh);    // +1 apice in alto, -1 verso la sella
  float wl = owAstaLobe(-vl.y / rl);    // speculare per l'occhiello basso

  // il fianco dell'occhiello basso e' misurato piu' magro: 0.0379 contro
  // 0.0614. Il rapporto (0.617) si tiene come proporzione del look.
  float k = smoothstep(-0.20, 0.04, q.y);   // 0 = basso, 1 = alto
  float w = mix(wl * 0.617, wh, k);

  return OW_FAT * w;
}

float sdMarkVolume(vec3 p){
  float m = clamp(uMorph, 0.0, 1.0);

  // La sagoma si gonfia anche nel piano: le cuspidi si arrotondano e i fori si
  // stringono. E' questo che fa leggere il passaggio come una TRASFORMAZIONE e
  // non come un semplice ispessimento.
  float d2 = sdMarkProfile(p.xy) - OW_GROW*m;

  // SEZIONE TONDA: il raggio del cuscino segue la semiasta locale, quindi in
  // ogni punto profondita' e larghezza coincidono. E' l'unica configurazione in
  // cui il marchio legge come un corpo ROTOLATO invece che come un nastro
  // ritagliato e messo in piedi.
  float rAsta = owAstaR(p.xy);
  float r = mix(max(uDepth, 0.004), rAsta, m);
  float body = owPillow(d2, p.z, r);

  // LE PUPILLE. Nel marchio piatto sono due dischi; salendo il morph escono
  // dal piano e diventano sfere che SPORGONO oltre lo spessore del corpo.
  // Il raggio nel piano resta quello vero (sono gia' nella sagoma): cresce solo
  // la quota fuori piano, cosi' non si gonfiano, emergono.
  //
  // Nel riferimento la pallina interna e' NETTAMENTE piu' grossa della sezione
  // dell'anello e sporge da tutte e due le parti: e' lei il cuore dell'oggetto.
  // Con l'asta a 0.061 di semiasta e la pupilla a 0.103 il rapporto e' gia'
  // quello giusto — bastava che l'asta smettesse di essere gonfia.
  float eyeR = OW_EYE_R + 0.012*m;
  float eyeZ = mix(max(uDepth, 0.004), eyeR, m);
  float eyeHi = owPillow(length(p.xy - OW_EYE_HI) - eyeR, p.z, eyeZ);
  float eyeLo = owPillow(length(p.xy - OW_EYE_LO) - eyeR, p.z, eyeZ);
  float eyes = min(eyeHi, eyeLo);

  // raccordo stretto: nel riferimento fra pupilla e corpo si vede un filetto
  // netto, non una fusione molle
  return smin(body, eyes, OW_ROUND);
}
`;
