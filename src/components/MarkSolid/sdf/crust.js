// CROSTA + SCULPT — la superficie erosa/incrostata e la deformazione col mouse.
// Contratto:
//   float crustDisplace(vec3 p, float d)  -> distanza erosa
//   float sculptField(vec3 p, float d)    -> distanza con le impronte del puntatore
// La crosta e' ANIMATA: le impronte decadono e il rilievo respira (uTime).
//
// RIFERIMENTO (ref/reference-ig.mp4, 28-40s): non e' un fbm liscio, e' una
// crosta minerale — calcare/corallo/sale. Quattro cose la definiscono:
//   1. una erosione a larga scala che mangia i bordi e gonfia il masso
//   2. creste (ridged noise) che corrono sulla superficie come colature
//   3. un tappeto fitto di GRUMI affilati (celle di Worley) sui fianchi
//   4. ampie zone LISCE consumate che alternano a quelle grumose, con una
//      transizione netta — e' quella che rende la cosa minerale e non "noise"
//
// VINCOLO DI MARCIA. Il raymarcher avanza di d*0.85 e la normale e' a
// differenze centrali con e=0.0012. Ogni strato aggiunge pendenza al campo
// (Lipschitz = ampiezza * frequenza * pendenza_del_noise): se la somma supera
// ~1.1 la marcia overshoota e compaiono bande/buchi. Il budget e' tarato strato
// per strato qui sotto, e c'e' un moltiplicatore unico (SAFE) per calare tutto
// insieme se serve.

export const CRUST = /* glsl */ `
// ----------------------------------------------------------------- budget
// Moltiplicatore globale dello spostamento. E' la prima manopola da abbassare
// se compaiono artefatti di marcia: tiene i rapporti fra gli strati.
// Abbassato da 0.92: a quell'ampiezza la marcia bucava e la crosta si vedeva
// come PUNTINATURA dura bianca e nera invece che come incrostazione.
// Era 0.42 per non far bucare la marcia (puntini neri). Due cose hanno tolto
// quel vincolo: la marcia ora distingue "finiti i passi" da "mancato colpo" e
// non stampa piu' faccette, e l'accumulo temporale media il residuo. Quindi la
// crosta puo' tornare a MORDERE: senza, la pietra sembra gomma levigata.
// 0.74 -> 0.64: margine in piu' dopo la quantizzazione delle scaglie
#define CRUST_SAFE 0.64

// Eccitazione locale della crosta, scritta da sculptField e letta da
// crustDisplace (sono chiamate in quest'ordine dentro mapSolid). E' il canale
// che fa "ribollire" la grana attorno alle impronte e sotto il puntatore.
float gExcite = 0.0;

// ------------------------------------------------------------ noise locali
// Cresta: il valore assoluto ribaltato fa uno spigolo netto sulle isolinee del
// noise. E' quello che da' le colature affilate invece delle gobbe del fbm.
float ridgeN(vec3 p){ return 1.0 - abs(vnoise(p)*2.0 - 1.0); }

// Grumi sparsi: Worley F1 su un vicinato 2x2x2 invece del 3x3x3 canonico.
// Scelgo le 8 celle dalla parte dove cade il punto: il seme piu' vicino quasi
// sempre e' li' dentro, e i rari errori di cella si perdono nella grana.
// Costa 8 hash33 — e' il pezzo caro, per questo e' gatato stretto piu' sotto.
float clumpF1(vec3 p){
  vec3 ip = floor(p), fp = fract(p);
  vec3 dir = step(vec3(0.5), fp)*2.0 - 1.0;   // verso del vicinato: -1 o +1
  float f1 = 4.0;
  for (int a = 0; a < 2; a++){
    for (int b = 0; b < 2; b++){
      for (int c = 0; c < 2; c++){
        vec3 g = vec3(float(a), float(b), float(c)) * dir;
        vec3 diff = g + hash33(ip + g) - fp;
        f1 = min(f1, dot(diff, diff));        // tengo il quadrato: niente sqrt nel loop
      }
    }
  }
  return sqrt(f1);
}

// Posizione della camera, ricostruita con la stessa formula di renderScene.
// Serve solo per il LOD: la grana fine si spegne da lontano, dove comunque
// finirebbe sotto il pixel e darebbe solo aliasing (e costo).
// Interruttore: acceso durante la marcia del contour, che deve leggere la
// forma LISCIA. Con la crosta attiva le isolinee si spezzano in granelli
// invece di scorrere, e la fusione sembra sporca.
bool gNoCrust = false;

vec3 camEye(){
  vec3 e = vec3(sin(uCam.x)*cos(uCam.y), sin(uCam.y), cos(uCam.x)*cos(uCam.y)) * CAM_DIST;
  e.y += 0.02;
  return e;
}

// --------------------------------------------------------------- la crosta
float crustDisplace(vec3 p, float d){
  if (gNoCrust || uCrust <= 0.001) return d;

  // Gate largo: lo spostamento massimo e' ~0.05, quindi oltre d=0.30 la crosta
  // e' irrilevante e il campo puo' restare la distanza pura. Taglia il costo di
  // un ordine di grandezza (dei 128 passi solo gli ultimi pagano) e lascia la
  // marcia esatta dove i passi sono lunghi. La banda e' larga apposta: il fade
  // stesso e' un gradiente (0.05/0.24 = 0.2 di Lipschitz) e non va stretto.
  float near = 1.0 - smoothstep(0.06, 0.30, abs(d));
  if (near <= 0.001) return d;

  // La crosta segue il morph: sulla lastra piatta e' sottile e rada, sul corpo
  // gonfio si ispessisce. Cosi' il passaggio non e' solo geometria che cresce,
  // e' anche superficie che si incrosta.
  // uRelief e' la manopola dei look (setMark.normalScale): quanto e' marcato
  // il rilievo, indipendentemente da quanta crosta c'e' (uCrust)
  // MASCHERA DI CONVESSITA' (brief 26.11): le facce INTERNE degli anelli —
  // quelle rivolte alle pupille — restano lisce come nel render di
  // riferimento; l'erosione vive sulle convesse esterne. La maschera e' la
  // distanza dal centro della pupilla piu' vicina, cioe' dall'asse del toro:
  // costa una radice e non serve la normale (che durante la marcia non c'e').
  vec2 ec = (p.y > -0.08) ? vec2(0.0, 0.2206) : vec2(0.0, -0.3818);
  float rr = length(p.xy - ec);
  // La finestra era 0.23-0.39, ma l'ASTA del marchio vive tutta li' dentro
  // (fianchi: dal raggio 0.255 al 0.383): la maschera non stava smussando le
  // facce interne, stava spegnendo la crosta su TUTTA la banda, e la pietra
  // usciva come stucco. Ora la zona liscia e' davvero solo il truogolo attorno
  // alla pupilla, e il pavimento e' alto: anche li' resta materiale, solo piu'
  // consumato — nel riferimento l'interno e' levigato, non finto.
  float outer = smoothstep(0.19, 0.30, rr);

  // IL RILIEVO HA UNA REGIONE. uRegR porta, zona per zona, quanto si innalza
  // la crosta e come quel valore respira nel tempo (vedi owRegion): la sella
  // accumula, le punte restano magre perche' li' l'asta e' un filo e una
  // crosta alta quanto il raggio se la mangia.
  float reg = dot(gReg, uRegR);
  float amt = uCrust * uRelief * CRUST_SAFE * near * (0.45 + 0.55*gMorph)
            * (0.42 + 0.58*outer) * reg;

  // --- 1. erosione larga: il masso. 2 ottave, periodo ~0.4 unita'.
  // Deforma la silhouette e mangia i bordi. ATTENZIONE: fbm a poche ottave sta
  // stretto attorno a 0.5, non copre 0..1 — va riportato in scala (*1.9) o le
  // ampiezze scritte qui sotto sarebbero il triplo di quello che si vede.
  float broad = (fbm(p*2.45, 2, 2.07, 0.52) - 0.5) * 1.9;

  // Domain warp: sposto lo spazio con l'erosione larga prima di campionare il
  // dettaglio. Costa zero (broad e' gia' calcolato) e trasforma le creste da
  // reticolo isotropo a colature che seguono il masso — il flusso del video.
  vec3 pw = p + broad * 0.30;

  // --- 2. creste: 2 ottave di ridged, periodo ~0.09 e ~0.045.
  // La potenza 1.5 stringe i picchi senza spegnerli: cresta, non gobba.
  float r1 = ridgeN(pw*15.0);
  float r2 = ridgeN(pw*34.0 + 19.7);
  // SCAGLIE, non gobbe: il ridged viene TAGLIATO su una soglia stretta, cosi'
  // nascono altopiani con il bordo netto — e' la lettura "a scaglie di pomice"
  // del riferimento. Il residuo liscio (0.18) tiene la pietra pietra.
  float rSoft = (r1*sqrt(r1))*0.62 + (r2*sqrt(r2))*0.38;
  // SCAGLIE, ma il gradino NELLA GEOMETRIA resta largo: una soglia stretta
  // (0.46-0.62) dava pendenza 1.7 — oltre il budget di marcia — e il raggio
  // scavalcava il labbro sulla silhouette: BUCHI nella forma. Il bordo netto
  // delle scaglie lo mette il bump sulle normali, dove la pendenza e' gratis.
  float ridge = mix(rSoft, smoothstep(0.38, 0.70, rSoft), 0.5);

  // --- 3. maschera liscio/grumoso. E' la cosa che rende minerale il risultato:
  // nel riferimento la crosta non copre tutto, lascia larghe zone consumate.
  // La piloto con l'erosione larga (gratis) piu' una marea verticale: gli apici
  // rivolti alla luce sono levigati, i fianchi incrostati. Il fondo non scende
  // mai sotto 0.3, cosi' la pietra resta pietra anche nelle zone consumate.
  // La soglia e' STRETTA apposta: nel riferimento la crosta si stacca con un
  // bordo, non sfuma. E' quel contorno che la fa leggere come incrostazione.
  // COLONIE. Dove si attacca la crosta NON e' una funzione dell'altezza: con
  // una marea verticale l'incrostazione si accumulava sempre in basso e si
  // leggeva come un livello, non come un attacco. Nel riferimento sono CHIAZZE
  // sparse, che stanno in cima come sul fianco come dentro un occhiello.
  //
  // Il campo che decide dove ha un SEME PROPRIO (l'offset grande) e due scale
  // incommensurabili fra loro, cosi' le chiazze non prendono un passo
  // regolare; lo deformo col masso gia' calcolato, che non costa nulla e le
  // fa seguire l'andamento della forma invece di tagliarla a fette.
  // LA CROSTA E' INCOLLATA ALLA MATERIA (26.11). Il dominio delle colonie
  // portava un offset uMorph*0.75 e l'erosione larga un uTime*0.012: col
  // respiro del morph il disegno della crosta SCIVOLAVA sulla forma — nello
  // spazio del noise 0.165 per ciclo, cioe' decine di pixel di pattern che
  // migra — e l'erosione larga derivava per conto suo. E' esattamente la
  // lettura "superficie finta": la pietra ribolliva invece di stare ferma.
  // Peggio, crustFine e crustMask campionavano broad SENZA il termine di
  // tempo, quindi il dettaglio fine e la geometria slittavano pure l'uno
  // rispetto all'altra. Ora il disegno e' una proprieta' del materiale e non
  // del momento: a respirare resta solo l'AMPIEZZA del rilievo (amt qui
  // sopra), cioe' la crosta si fa piu' o meno profonda sul posto.
  vec3 pc = p*2.05 + vec3(17.3, 5.1, 41.7) + broad*0.42;
  float colony = fbm(pc, 3, 2.11, 0.55);
  float colony2 = vnoise(p*4.73 + vec3(63.1, 28.4, 9.6));
  float field = colony*0.70 + colony2*0.30 + 0.16*ridge;

  // Soglia STRETTA: nel riferimento la crosta si stacca con un bordo netto,
  // non sfuma. E' quel contorno che la fa leggere come incrostazione invece
  // che come rumore spalmato. Un filo di bordo piu' alto (bordo) alza il
  // rilievo proprio sul margine della chiazza, come un orlo che si solleva.
  float chiazza = smoothstep(0.492, 0.604, field);
  float bordo = 1.0 - abs(chiazza*2.0 - 1.0);
  float crusty = chiazza * (0.82 + 0.35*bordo);

  // --- 4. i GRUMI NON SONO PIU' GEOMETRIA (26.11).
  // Il tappeto di scaglie stava nella SDF e a quella frequenza rendeva il
  // campo non-Lipschitz: la marcia scavalcava la superficie e stampava
  // LAMELLE/gradini sui fianchi. Ora il dettaglio fine vive in crustFine()
  // e perturba la NORMALE al punto di colpo (bump): stessa grana — anzi, se
  // ne puo' permettere di molto piu' fine — a costo di UN campione per pixel
  // invece che a ogni passo di marcia, e senza artefatti.

  // --- somma. Ampiezze in unita' di modello (il marchio e' alto 1.0).
  // Budget di pendenza, strato per strato (amp * freq * pendenza_noise):
  //   broad 0.030*2.45*1.5 = 0.11 | ridge 0.012*23*1.1 = 0.30
  //   grit  0.0034*72*1.1  = 0.27 | gate largo 0.18    -> ~0.86 < 1.18
  // Oltre queste cifre la marcia a d*0.85 comincia a bucare (puntini neri
  // sulle superfici curve): se serve piu' dettaglio si alza la frequenza e si
  // CALA l'ampiezza, mai il contrario.
  float h = broad * 0.030 * (0.25 + 0.75*crusty)       // il masso, attenuato nelle zone lisce
          + (ridge - 0.42) * 0.0058 * crusty;          // creste, centrate a zero

  // --- 5. USURA: graffi e imprecisioni.
  // Non e' crosta, e' STORIA della pietra: passa SOPRA la maschera delle
  // colonie, anche e soprattutto sulle zone lisce consumate — se i graffi
  // stessero solo dove c'e' gia' incrostazione non si vedrebbero, ed e'
  // esattamente sulla pietra pulita che raccontano qualcosa. Per questo hanno
  // un loro peso, che non si spegne quando il look chiede poca crosta.
  //
  // Tutto in SOTTRAZIONE: un graffio e' materia che manca, non che sporge.
  {
    float wear = near * (0.45 + 0.55*uCrust) * (0.6 + 0.4*uRelief);

    // Solchi lunghi: il dominio e' schiacciato su un asse, cosi' il noise a
    // creste si allunga in filamenti invece di fare gobbe isotrope. Due
    // famiglie incrociate, con soglia alta — pochi solchi netti, non un
    // reticolo. La soglia resta LARGA (0.19) perche' e' la sua pendenza, non
    // la frequenza, a far sbandare la marcia.
    float g1 = ridgeN(pw * vec3(31.0, 2.4, 31.0) + 11.3);
    float g2 = ridgeN(pw * vec3(2.9, 38.0, 24.0) + 71.9);
    float graffi = smoothstep(0.80, 0.99, g1) * 0.62
                 + smoothstep(0.83, 0.995, g2) * 0.38;
    h -= graffi * 0.0011 * wear;

  }

  // Eccitazione: dove il puntatore lavora la grana si ravviva e trema. E' un
  // guadagno sull'ampiezza gia' presente, non un nuovo strato: non sposta la
  // silhouette, fa vibrare la crosta.
  if (gExcite > 0.001){
    float trem = vnoise(pw*31.0 + vec3(0.0, uTime*1.6, 0.0)) - 0.5;
    // 0.009/0.006 -> 0.02/0.013 (03.12): a quelle ampiezze l'eccitazione
    // non si VEDEVA — "il mouse non interagisce". Ora la crosta si solleva
    // davvero sotto il raggio, e il grosso del segno lo fanno le impronte.
    h += (ridge - 0.45) * 0.02 * gExcite;
    h += trem * 0.013 * gExcite;
  }

  return d - h*amt;
}

// ----------------------------------------------------- dettaglio fine (bump)
// Tutto cio' che e' troppo fine per stare nella SDF senza romperne la
// costante di Lipschitz: grumi, micro-creste, sbeccature, puntinatura.
// Ritorna un'ALTEZZA in unita' di modello; la normale la deriva per
// differenze. Non essendo geometria puo' andare a frequenza molto piu' alta
// di prima: e' questo che da' grana di pietra invece di puntinatura.
float crustFine(vec3 p){
  if (uCrust <= 0.001) return 0.0;
  float broad = (fbm(p*2.45, 2, 2.07, 0.52) - 0.5) * 1.9;
  vec3 pw = p + broad * 0.30;

  // le stesse chiazze della crosta, cosi' il bump sta dove sta l'incrostazione
  vec3 pc = p*2.05 + vec3(17.3, 5.1, 41.7) + broad*0.42;
  float crusty = smoothstep(0.492, 0.604,
      fbm(pc, 3, 2.11, 0.55)*0.70 + vnoise(p*4.73 + vec3(63.1, 28.4, 9.6))*0.30);

  // qui la soglia puo' essere STRETTA: e' solo una normale, non muove la
  // superficie — ed e' questo che da' le scaglie col bordo tagliato.
  //
  // FREQUENZE RIVISTE (26.11, dopo aver aperto l'inquadratura): a 210 le celle
  // misuravano poco piu' di due pixel sul marchio nuovo — cioe' stavano sulla
  // soglia di Nyquist e non leggevano come scaglie, leggevano come RUMORE (ed
  // e' l'accumulo temporale a doverlo poi spianare, perdendo il materiale per
  // strada). Nel riferimento i grani si CONTANO: quattro o cinque pixel l'uno.
  // Scese le frequenze, le ampiezze salgono in proporzione, altrimenti con la
  // stessa ampiezza la pendenza — che e' quello che si vede — si dimezzava.
  // EQUILIBRIO FRA GRUMI E CRESTE. Coi grumi al 82% la crosta usciva A POIS:
  // puntini bianchi tondi e isolati, da dalmata, perche' una cella di Worley
  // isolata e' una cupola — e i luccichii poi ne accendevano una per una. Nel
  // riferimento la crosta non e' fatta di punti: e' fatta di SCAGLIE che si
  // toccano e di creste allungate che corrono sulla forma, su un fondo
  // consumato. Quindi: soglia dei grumi molto piu' larga (si saldano fra loro
  // invece di restare isole) e il grosso del peso passa alle creste, che hanno
  // una direzione e quindi raccontano la superficie invece di punteggiarla.
  float clump = smoothstep(0.60, 0.26, clumpF1(pw*86.0));
  float crest = ridgeN(pw*vec3(58.0, 44.0, 58.0) + 23.3);
  float micro = ridgeN(pw*150.0 + 4.1);
  float chip = smoothstep(0.46, 0.30, clumpF1(pw*36.0 + 3.7));
  float pit  = smoothstep(0.30, 0.12, clumpF1(pw*46.0 + 17.1));
  float wear = 0.45 + 0.55*uCrust;
  // anche la PELLE segue la regione: dove la zona si innalza, la grana si
  // alza con lei. Qui owRegion si paga una volta per campione di bump (4 per
  // pixel), non a ogni passo di marcia
  float reg = dot(owRegion(p), uRegR);
  crusty *= reg;

  return (clump*0.42 + crest*crest*0.38 + micro*micro*0.20) * 0.0042 * crusty
       - chip * 0.0022 * wear
       - pit  * 0.0015 * wear;
}

// Dove c'e' incrostazione, per chi deve ILLUMINARLA diversamente (stage.js: i
// luccichii minerali vivono solo sulle scaglie). E' la stessa chiazza di
// crustDisplace e crustFine, cosi' i tre strati non litigano: costa un fbm e
// un vnoise, una volta per pixel e non per passo di marcia.
float crustMask(vec3 p){
  if (uCrust <= 0.001) return 0.0;
  float broad = (fbm(p*2.45, 2, 2.07, 0.52) - 0.5) * 1.9;
  vec3 pc = p*2.05 + vec3(17.3, 5.1, 41.7) + broad*0.42;
  return smoothstep(0.492, 0.604,
      fbm(pc, 3, 2.11, 0.55)*0.70 + vnoise(p*4.73 + vec3(63.1, 28.4, 9.6))*0.30);
}

// Normale perturbata: gradiente del dettaglio fine, tolta la componente lungo
// n (altrimenti sposterebbe la superficie invece di increspparne la pelle).
// Il fattore di distanza spegne il bump da lontano, dove la grana finirebbe sotto il
// pixel e darebbe solo aliasing. L'epsilon scala con t: niente scintillio.
vec3 crustBumpNormal(vec3 p, vec3 n, float t){
  if (uCrust <= 0.001) return n;
  // LOD RELATIVO ALLA CAMERA, non a due numeri fissi. Le soglie erano 3.4 e
  // 5.4, tarate quando la camera stava a 2.36: portandola a 3.94 per aprire
  // l'inquadratura, il solido finiva DENTRO la finestra di dissolvenza e la
  // grana si spegneva da sola — la pietra tornava gomma senza che nessuno
  // avesse toccato la crosta. Ora il margine si misura dalla distanza di
  // camera, quindi l'inquadratura si puo' muovere senza spegnere il materiale.
  float fade = 1.0 - smoothstep(CAM_DIST + 0.9, CAM_DIST + 2.9, length(p - camEye()));
  if (fade <= 0.01) return n;
  float e = max(0.0009, 0.0016*t);
  const vec2 k = vec2(1.0, -1.0);
  vec3 g = k.xyy*crustFine(p + k.xyy*e) + k.yyx*crustFine(p + k.yyx*e)
         + k.yxy*crustFine(p + k.yxy*e) + k.xxx*crustFine(p + k.xxx*e);
  g /= e;
  g -= n * dot(g, n);
  return normalize(n + g * 0.20 * uRelief * fade);
}

// --------------------------------------------------------------- le impronte
float sculptField(vec3 p, float d){
  gExcite = 0.0;
  float dIn = d; // il campo PRIMA delle impronte: e' il limite della materia

  // Eccitazione continua sotto il puntatore, anche senza impronte: ricostruisco
  // il raggio del mouse con la stessa base camera di renderScene e misuro
  // quanto p gli sta vicino. La crosta si ravviva dove passa il cursore.
  {
    vec3 ro = camEye();
    vec3 ww = normalize(vec3(0.0, -0.02, 0.0) - ro);
    vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
    vec3 vv = cross(uu, ww);
    vec2 muv = vec2(uMouse.x * 0.5 * (uRes.x/max(uRes.y,1.0)), uMouse.y * 0.5);
    vec3 rd = normalize(muv.x*uu + muv.y*vv + 1.9*ww);
    vec3 rel = p - ro;
    float t = max(dot(rel, rd), 0.0);
    float off = length(rel - rd*t);              // distanza di p dalla retta del mouse
    // col GESTO l'alone si allarga: la mano che corre lavora una zona,
    // la mano ferma un punto
    float halo = 1.0 - smoothstep(0.03, 0.26 + 0.24*uDrag, off);
    gExcite = halo * (0.22 + 0.78*uDrag);
  }

  if (uSculptN <= 0) return d;

  for (int i = 0; i < MAX_SCULPT; i++){
    if (i >= uSculptN) break;
    float a = uSculptA[i];
    if (abs(a) < 0.0005) continue;
    float r = uSculptR[i];
    float seed = float(i)*7.31;

    vec3 q = p - uSculptP[i];
    float L = length(q);
    // oltre tre raggi l'impronta non puo' influire: salto il resto
    if (L > r*3.2 + 0.08) continue;

    vec3 dir = q / max(L, 1e-5);
    // maturita' dell'impronta: |a| e' l'inviluppo sin(eta*PI) che main.js anima,
    // 0 appena nata o in riassorbimento, 1 al colmo. La uso come parametro di
    // forma, cosi' l'impronta cambia faccia mentre vive e non solo taglia.
    float mat = clamp(abs(a), 0.0, 1.2);

    // Il raggio non e' costante: lo modulo con un noise sulla direzione, cosi'
    // l'impronta e' un accumulo a lobi. La modulazione si spegne verso il
    // centro (w), altrimenti la pendenza angolare esplode dove L tende a zero.
    float w = smoothstep(0.0, r*0.9, L);
    float lobe = vnoise(dir*3.6 + seed + vec3(0.0, uTime*0.22, 0.0)) - 0.5;
    float rim  = ridgeN(dir*13.0 + seed*1.7) - 0.5;
    float rr = r * (1.0 + w*(0.42*lobe + 0.20*rim*mat));

    // Colata: col colmo della maturita' la massa si rilassa verso il basso e si
    // allarga ai piedi. Un filo di gravita', non uno schiacciamento.
    float flow = mat*mat * r * 0.30;
    float Lf = length(q - vec3(0.0, flow*0.55, 0.0)) - flow*0.12;

    float blob = min(L, Lf) - rr;

    // Il bordo frastagliato: solo sulla pelle dell'impronta (band), con
    // ampiezza piccola, cosi' non tocca il nucleo ne' la marcia.
    float band = 1.0 - smoothstep(0.0, r*0.55, abs(blob));
    blob -= (ridgeN(q*34.0 + seed) - 0.5) * r*0.17 * band;

    // Il segno dell'ampiezza decide: fonde massa (>0) o scava (<0, alt+drag).
    float k = 0.05 + 0.04*mat;
    d = a > 0.0 ? smin(d, blob, k) : smax(d, -blob, k);

    // L'impronta eccita la crosta tutto attorno, con un alone piu' largo del
    // corpo: e' il rilievo che "si propaga" fuori dal punto toccato.
    gExcite = max(gExcite, (1.0 - smoothstep(r*0.6, r*3.0, L)) * mat);
  }

  gExcite = clamp(gExcite, 0.0, 1.0);
  // IL LIMITE (03.12, Marco): la materia del gesto e' una PELLE ADERENTE —
  // non puo' alzarsi piu' di 0.03 dalla superficie vera, quindi mai
  // gonfiarsi nel vuoto fuori dalla sagoma del marchio
  return max(d, dIn - 0.03);
}
`;
