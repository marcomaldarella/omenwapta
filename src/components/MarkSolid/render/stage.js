// SET del marchio sul SITO: luce, materia, pavimento a specchio.
// Contratto:
//   #define KEY_DIR   direzione della chiave (il nucleo la usa per le ombre)
//   vec3 surfaceColor(vec3 pos, vec3 nor, vec3 rd, float ao, float sha, float dist)
//   float floorMirror(vec3 pos, vec3 rd)   forza dello specchio in quel punto
//
// Qui non c'e' FONDALE — fuori dal solido e dal suo riflesso l'alpha e' zero e
// si vede lo shader di sfondo. C'e' pero' il PAVIMENTO: non come superficie
// dipinta, ma come specchio, cioe' come copertura parziale che porta il
// riflesso. Colore, tinta delle luci, intensita' e ambiente arrivano da
// uniform, perche' i look del sito li fanno morfare a ogni frame (setMark).
//
// VINCOLI DI GUSTO, non negoziabili: mai lucido (roughness piena, speculare
// sostituito da retro-riflessione), toni terrosi/cementici, mai arancio, mai
// iridescenze. Lo sfondo e' cremisi: la pietra resta neutra e si lega alla
// scena con la TINTA DELLE LUCI, non cambiando colore.

export const STAGE = /* glsl */ `
// ───────────────────────────────────────────────────────────────── luce
// LA CHIAVE SI MUOVE. Due derive di periodo incommensurabile (57s e 94s): non
// ripassa mai dove era, quindi la lettura della forma cambia in continuo senza
// che si percepisca un ciclo. Il nucleo la usa anche per le ombre, che si
// muovono con lei. Resta sempre sul lato della camera (z > 0): di la' si
// guarderebbe il soggetto controluce.
#define KEY_DIR uKeyDir


// KICKER che orbita in senso opposto, basso: stacca il profilo dal fondo
// quando passa. Niente ombre, e' un rimbalzo.
vec3 owKickDir(){
  float a = -uTime*0.078 + 2.1;
  return normalize(vec3(cos(a)*0.96, 0.16 + 0.22*sin(a*0.63), sin(a)*0.96));
}

// LAMA RADENTE. Una banda di luce che attraversa il solido avanti e indietro:
// la stessa idea della luce che passava sul monolite del poster UTE, ma qui e'
// un guadagno sulla diffusa e non un fascio disegnato sopra — quindi RIVELA il
// rilievo invece di coprirlo, e non costa nessuna marcia in piu'.
float owSweep(vec3 pos, vec3 nor, vec3 L){
  vec3 n = normalize(vec3(0.42, 0.86, 0.29));
  // piu' lenta e meno ampia: la lama deve RIVELARE il rilievo passando,
  // non spazzare il solido come un faro
  float phase = 0.34*sin(uTime*0.118) + 0.08*sin(uTime*0.047);
  float d = dot(pos, n) - phase;
  float band = exp(-d*d*26.0);
  // accende solo cio' che e' gia' rivolto verso la luce: sulle facce in ombra
  // non deve comparire luce dal nulla
  return band * smoothstep(-0.15, 0.55, dot(nor, L));
}

// ─────────────────────────────────────────── LA MATERIA DEL SUOLO DI A|V
// Il marchio e la terra della vista lista sono fatti della STESSA cosa: le
// cinque heightmap di A|V scolpite da erosione idraulica (public/terrain/).
// Qui non portano la forma — quella e' la SDF — ma la PELLE: il rilievo fine
// sulla normale e le macchie di tono dell'albedo. E cambiano con la stessa
// regia del suolo (avGrounds): ogni mezzo minuto il marchio si incrosta in un
// altro modo, da creste a colata a duna.
//
// Due regole gia' pagate su questo progetto, che valgono anche qui:
//  - il dettaglio sta nella NORMALE, mai nella SDF: nel campo renderebbe la
//    marcia non-Lipschitz e stamperebbe lamelle;
//  - due scale DECORRELATE, la seconda ruotata da mat2(.8,.6,-.6,.8)
//    (index.html:3978): e' la ricetta anti-moire' di A|V. Una scala sola su
//    un tiling da' il tappeto a coste.
uniform sampler2D uGhA, uGhB, uGtA, uGtB;
uniform float uGbl;    // a che punto sta il passaggio fra i due suoli
uniform float uGi;     // quanta materia: 0 = il marchio di prima
uniform float uGs;     // quante volte la mappa gira sul marchio
uniform float uGlod;   // il livello di mip: il marchio sta sempre alla stessa
                       // taglia sullo schermo, quindi e' una costante
uniform vec3  uGdrift; // IL VOLO: il terreno scorre sotto la pelle
uniform float uGdk;    // quanta crosta porta il suolo di adesso (A|V: GRD.dk)

// una lettura triplanare della COPPIA di suoli. M porta scala e rotazione.
float owGh(vec3 p, vec3 w, mat2 M, sampler2D T){
  vec2 ux = M * p.yz, uy = M * p.zx, uz = M * p.xy;
  return textureLod(T, ux, uGlod).r * w.x
       + textureLod(T, uy, uGlod).r * w.y
       + textureLod(T, uz, uGlod).r * w.z;
}
// i due suoli vanno passati per nome: un sampler non si sceglie con un
// ternario, e' un tipo opaco (lo shader non compila)
float owGpair(vec3 p, vec3 w, mat2 M, sampler2D TA, sampler2D TB){
  float a = owGh(p, w, M, TA);
  if (uGbl <= 0.0) return a;
  return mix(a, owGh(p, w, M, TB), uGbl);
}
// A ZONE, MAI TUTTO INSIEME (27.11). Una pelle uguale su tutto il marchio
// legge come una texture avvolta attorno: e' il difetto che si vede subito.
// Su una pietra vera la materia cambia a CHIAZZE LARGHE — qui si consuma
// liscia, la' si incrosta — e quello che le separa e' una transizione
// abbastanza netta da sembrare un confine, non una dissolvenza.
// Due pesi, scritti una volta sola per pixel (non dentro il gradiente, o si
// pagherebbero tre volte):
//   gFine  quale delle due scale comanda in questa zona
//   gAmp   quanto la pelle morde: in certe zone quasi niente
float gFine = 0.5;
float gAmp = 1.0;

// le due scale sommate. Derivano a VELOCITA' DIVERSE: e' il parallasse che
// fa leggere il volo — se scorressero insieme sarebbe una texture che slitta.
float owGrain(vec3 p, vec3 w){
  mat2 A = mat2(uGs, 0.0, 0.0, uGs);
  mat2 B = mat2(0.8, 0.6, -0.6, 0.8) * (uGs * 0.31);
  return (owGpair(p + uGdrift, w, A, uGhA, uGhB) * gFine
        + owGpair(p + uGdrift * 0.42, w, B, uGhA, uGhB) * (1.0 - gFine)) * gAmp;
}

// Tarata sulla tabella in testa: con albedo 0.905 e kd 1 le creste escono a
// ~1.27 lineare, cioe' sRGB 238, che e' il tetto misurato sul riferimento.


// Grigio cementizio: canali identici, nessuna dominante. Il riferimento e'
// R=G=B esatto sui pixel chiari (misurato 183/183/183).


vec3 surfaceColor(vec3 pos, vec3 nor, vec3 rd, float ao, float sha, float dist){
  vec3 L = normalize(KEY_DIR);
  vec3 V = -rd;

  // --- LA PELLE DEL SUOLO -------------------------------------------------
  // Piega la normale col rilievo vero del terreno e tiene da parte il tono,
  // che piu' sotto macchia l'albedo. I pesi triplanari sono quelli di A|V
  // (pow(abs(n),4) normalizzato): cosi' stretti che le pareti ripide non si
  // spalmano a strisce.
  float gTono = 1.0;
  if (uGi > 0.001){
    vec3 w = pow(abs(nor), vec3(4.0)); w /= w.x + w.y + w.z;
    // due tangenti qualsiasi: serve solo la PENDENZA, non un frame coerente
    vec3 T = normalize(cross(nor, abs(nor.y) < 0.9 ? vec3(0.0,1.0,0.0) : vec3(1.0,0.0,0.0)));
    vec3 Bt = cross(nor, T);
    // IL PASSO E' DI POCHI TEXEL, non di un giro di mappa: serve la pendenza
    // locale. Con e grande i tre campioni sono scorrelati e quello che esce
    // non e' un rilievo, e' rumore bianco sulla normale.
    // LE ZONE. Due campi molto larghi letti UNA volta: uno decide chi
    // comanda fra le due scale, l'altro quanto la pelle morde. Le soglie
    // sono strette apposta — il confine fra due materie e' un bordo, non
    // una sfumatura.
    {
      mat2 L1 = mat2(uGs * 0.085, 0.0, 0.0, uGs * 0.085);
      mat2 L2 = mat2(0.8, 0.6, -0.6, 0.8) * (uGs * 0.052);
      float z1 = owGpair(pos + uGdrift * 0.25, w, L1, uGhA, uGhB);
      float z2 = owGpair(pos * 1.37 + 11.0 + uGdrift * 0.18, w, L2, uGhA, uGhB);
      // FINESTRE LARGHE. Con soglie strette le zone diventavano PEZZE: un
      // lobo liscio accanto a uno incrostato, con un confine duro in mezzo,
      // e il marchio non sembrava piu' un oggetto solo. La materia deve
      // cambiare, ma appartenendosi: il passaggio e' lungo quanto la zona.
      gFine = smoothstep(0.28, 0.62, z1);
      // e la banda si stringe: 0.18 era pietra NUDA accanto a pietra
      // incrostata, cioe' due materiali diversi sullo stesso corpo
      gAmp = mix(0.52, 1.12, smoothstep(0.26, 0.66, z2));
    }
    float e = 0.008 / max(uGs, 1.0);
    float h0 = owGrain(pos, w);
    float hu = owGrain(pos + T*e,  w);
    float hv = owGrain(pos + Bt*e, w);
    // la CROSTA segue il suolo di adesso (A|V: GRD.dk). E' questo a far
    // vedere il cambio: la lava e' incrostata (1.15), le dune quasi lisce
    // (.4), e fra i due il marchio passa da pomice scabra a sasso levigato.
    float dk = 0.35 + 0.85 * uGdk;
    nor = normalize(nor - (T*(hu - h0) + Bt*(hv - h0)) * (uGi * dk * 0.024 / e));
    // il tono normalizzato sulla media della mappa (A|V: 'aM', index:3984):
    // senza, un suolo scuro spegnerebbe il marchio invece di macchiarlo
    mat2 A = mat2(uGs, 0.0, 0.0, uGs);
    float t0 = owGpair(pos + uGdrift, w, A, uGtA, uGtB);
    float m = max(0.06, mix(textureLod(uGtA, A*(pos.xy + uGdrift.xy), 9.0).r,
                            textureLod(uGtB, A*(pos.xy + uGdrift.xy), 9.0).r, uGbl));
    // STRETTO. A banda larga il tono del suolo non macchia la pietra: la
    // dipinge a chiazze bianche e nere, e il marchio legge come marmo
    // pezzato. Qui e' una variazione di materia, non un disegno.
    gTono = mix(1.0, clamp(t0/m, 0.84, 1.16), 0.5 * uGi * dk * clamp(gAmp, 0.0, 1.0));
  }

  float ndl = dot(nor, L);
  float ndv = max(dot(nor, V), 0.0);

  // --- CHIAVE -------------------------------------------------------------
  // Diffusa CON AVVOLGIMENTO: il taglio va oltre i 90 gradi e la luce gira sul
  // fianco, che e' cio' che fa una sorgente larga (il riferimento non e'
  // illuminato da un puntiforme). L'esponente resta vicino a 1: schiacciare
  // qui i mezzitoni e' il modo sbagliato di cercare il contrasto.
  // L'avvolgimento serve a non avere un terminatore secco, ma se e' largo
  // appiattisce tutto: con WRAP 0.32 la copertura tornava (46%) e il contrasto
  // spariva (p25 a 160 invece di 42). Stretto + esponente medio e' il punto.
  // Avvolgimento STRETTO + esponente alto. L'esponente aggressivo non era
  // l'errore della prima taratura: l'errore era la chiave dietro al soggetto.
  // Con la chiave frontale, l'esponente e' esattamente cio' che riproduce la
  // mediana cupa del riferimento (p50 sRGB 46) accanto a creste a 238.
  // 26.11: esponente 2.55 -> 1.95. A 2.55 il terminatore cadeva in due
  // pixel e, dove si sommava all'occlusione della crosta, stampava MACCHIE
  // NERE a bordo netto. Il contrasto ora viene dal cielo direzionale qui
  // sotto, non dallo schiacciamento dei mezzitoni.
  // 26.11 (seconda taratura) — ESPONENTE 1.95 -> 2.6, AVVOLGIMENTO 0.06 -> 0.10.
  // Il problema misurato non era la quantita' di luce, era la sua DISTRIBUZIONE:
  // su un tubo liscio preso quasi di faccia, ndl e' simile su tutta la parte
  // illuminata, quindi fra la cresta e il mezzotono non c'era nessun salto — e
  // alzando il guadagno saliva tutto insieme (mediana a 130 contro i 91 del
  // riferimento, e comunque nessuna cresta sopra 224).
  // Un lobo piu' STRETTO non tocca la cresta (a ndl=1 vale 1 comunque) e abbassa
  // i mezzitoni del 25-35%: e' l'unica manopola che apre la gamma invece di
  // traslarla. L'avvolgimento sale insieme, cosi' il terminatore resta morbido e
  // non tornano le macchie nere che avevano fatto scendere l'esponente.
  // 26.11 (terza taratura) — IL LOBO TORNA QUASI LINEARE, COME IN A|V.
  // Misurato: con l'esponente 2.6 una faccia rivolta FUORI dalla chiave (ndl=0,
  // senza nessuna ombra portata) valeva kd = 0.002, cioe' due millesimi della
  // cresta; passata nel post usciva a sRGB 0.0. In A|V la stessa faccia sta a
  // circa sRGB 74, perche' li' la diffusa e' 'nl*.8 + .2*nl*nl' — praticamente
  // una lambertiana, senza nessuno schiacciamento dei mezzitoni.
  //
  // L'esponente alto non apre la gamma: la SPACCA. Toglie i mezzitoni e lascia
  // due popolazioni, creste e nero, ed e' esattamente la lettura "oggetto a
  // contrasto spezzato su fondo nero" invece di gesso sotto una chiave morbida.
  // Il contrasto adesso viene da dove viene in A|V: la direzione della luce, il
  // fill freddo che apre le ombre, l'occlusione, e la spalla in coda.
  // avvolgimento STRETTO: serve solo a non avere un terminatore a coltello
  // (le macchie nere della seconda taratura), non a illuminare il lato in
  // ombra — quello e' mestiere del fill. A 0.14 teneva kd a 0.10 anche a
  // ndl=0 e il tubo non aveva piu' un fianco buio.
  const float WRAP = 0.07;
  float nl = max((ndl + WRAP) / (1.0 + WRAP), 0.0);
  float kd = nl*0.80 + 0.20*nl*nl;

  // L'ombra portata entra dura ma NON a zero: su un marchio concavo come
  // questo coprirebbe l'80% della superficie e spegnerebbe il soggetto.
  // Il pavimento dell'ombra era 0.06: con la pre-esposizione del post, tutto
  // cio' che sta in ombra portata finiva a sRGB 7, cioe' BUCHI NERI con il
  // bordo frastagliato dalla crosta che si auto-ombreggia. Nel riferimento
  // ombre cosi' dure non esistono: la pietra in ombra resta pietra.
  // Pavimento sceso da 0.26: con la pietra piu' chiara del regime nuovo, a
  // 0.26 l'ombra portata restava un grigio medio e il solido non aveva peso.
  // A|V: '(.12 + .88*smoothstep(0.,1.,sh))'. Il pavimento e' simile a quello
  // che c'era, ma il contatto dell'ombra passa per uno smoothstep — il bordo
  // dell'ombra portata si ammorbidisce invece di tagliare — e soprattutto il
  // FILL qui sotto NON e' moltiplicato per l'ombra: e' lui a tenere la pietra
  // in ombra ancora pietra, come nel riferimento.
  // 0.18 -> 0.22: la coda scura che restava (l'8% del marchio fra sRGB 8 e 32)
  // sta dentro gli anelli, dove l'ombra portata si somma all'occlusione.
  float shadow = mix(0.22, 1.0, smoothstep(0.0, 1.0, sha));

  // LA PIETRA NON E' UNA COSTANTE. In A|V l'albedo porta due modulazioni di
  // forma prima di vedere una luce: le facce rivolte in SU sono un filo piu'
  // chiare delle pareti ripide ('mix(.72,1.08, smoothstep(.45,.97,n.y))') e
  // l'occlusione la tocca appena ('.78+.22*ao'). E' quello che fa leggere una
  // scultura sotto un cielo invece di un oggetto tinto di grigio uniforme.
  // Banda piu' stretta della sua perche' qui il corpo e' un tubo che si vede
  // da ogni lato, e 0.72 sui fianchi spegnerebbe meta' marchio.
  vec3 stone = uStone * mix(0.88, 1.06, smoothstep(0.25, 0.95, nor.y))
                      * (0.80 + 0.20*ao) * gTono;

  // SFUMATURE GRIGIE. La pietra e' un gesso appena caldo (il bianco puro non
  // esiste su un minerale), ma non e' uniforme: dove la superficie si e'
  // CONSUMATA liscia il calore se n'e' andato e resta un grigio cenere, un
  // filo piu' scuro. Non e' un colore nuovo — e' la stessa pietra
  // desaturata, quindi il marchio non vira mai e le zone si appartengono.
  if (uGi > 0.001) {
    float grigio = clamp(1.0 - (gAmp - 0.52) / 0.6, 0.0, 1.0) * 0.5 * uGi;
    stone = mix(stone, vec3(dot(stone, vec3(0.3333))) * 0.93, grigio);
  }

  vec3 col = stone * uKeyCol * kd * shadow * uKeyI;

  // Retro-riflessione alla Oren-Nayar (pietra scabra): la superficie rugosa
  // rimanda luce verso chi guarda invece di concentrarla in un lobo. E' il
  // sostituto corretto dello speculare su un materiale a roughness piena e non
  // produce nessun punto luce.
  float backScatter = pow(max(dot(V, L), 0.0), 1.2) * max(ndl, 0.0);
  col += stone * backScatter * shadow * 0.030;

  // --- LUCCICHII MINERALI --------------------------------------------------
  // Non e' "lucido", ed e' il motivo per cui la regola "mai lucido" non viene
  // infranta: nel riferimento le creste della crosta rimandano punti di luce
  // PICCOLISSIMI, perche' sono facce di cristallo — calcare, sale, pomice — e
  // non polvere. Senza di loro la pietra legge come FELTRO, ed e' il residuo di
  // "materiale cheap" che restava dopo aver sistemato forma, luce e fondo.
  //
  // Due cose lo tengono dalla parte del minerale e non del plasticoso: il lobo
  // e' strettissimo (esponente 96: un punto, non un alone) e vive SOLO dove c'e'
  // incrostazione — sul truogolo levigato attorno alla pupilla non compare
  // nessun punto luce, esattamente come nella fotografia.
  {
    vec3 H = normalize(L + V);
    float glint = pow(max(dot(nor, H), 0.0), 96.0);
    // 26.11 — 0.15 -> 0.26. Misurato: dopo la nuova taratura il marchio non
    // aveva piu' un solo pixel vicino al bianco (p99 a 195, l'1.8% sopra 192).
    // Su una pomice il bianco non viene dall'esposizione — alzarla alzerebbe
    // anche la mediana, che e' giusta — viene dalle FACCE DI CRISTALLO delle
    // creste: un lobo strettissimo che vive solo dove c'e' incrostazione.
    col += uKeyCol * glint * crustMask(pos) * shadow * max(ndl, 0.0) * 0.26 * uKeyI;
  }

  // --- SPECULARE: quasi nulla ---------------------------------------------
  // Gesso crudo, mai lucido. Lobo larghissimo e peso minimo: nessun highlight
  // leggibile, solo un velo perche' il filo delle creste non sembri di carta.
  // SPECULARE RIMOSSO (brief 26.11): gesso/pomice, roughness piena. Nel
  // riferimento non c'e' un solo highlight: tutto il volume viene da chiave,
  // ombre e occlusione. Restava un velo all'11 per mille — via anche quello.

  // --- GIOCHI DI LUCE ------------------------------------------------------
  col += stone * owSweep(pos, nor, L) * shadow * 0.055;

  vec3 K = owKickDir();
  // Il kicker e' il punto in cui il marchio si lega alla SCENA: prende la
  // tinta dai look (uRimCol), che sulla home e' un rosato appena sporco preso
  // dalle fermate del pigmento. La pietra resta neutra — e' la luce a portare
  // il cremisi, non l'albedo, altrimenti il marchio vira all'arancio.
  col += uRimCol * uRimI * max(dot(nor, K), 0.0) * pow(1.0 - ndv, 2.2);

  // --- LA LAMPADA DELLA SCENA ---------------------------------------------
  // Arriva dal fondo (vedi BackgroundEngine.getLamp): quando l'entita' passa
  // vicino al marchio, questa e' la luce che lo prende. Meta' diffusa di
  // striscio e meta' bordo: una sorgente lontana dentro la nebbia accende i
  // profili, non le facce.
  if (uLampI > 0.001){
    vec3 Lp = normalize(uLampDir);
    float nlp = max(dot(nor, Lp), 0.0);
    float edge = pow(1.0 - ndv, 2.0) * nlp;
    col += stone * uLampCol * uLampI * (pow(nlp, 1.7)*0.45 + edge*0.55) * shadow;
  }

  // --- AMBIENTE ------------------------------------------------------------
  // Non e' luce di studio: e' il minimo perche' le zone in ombra portata
  // mostrino ancora la forma invece di essere una macchia nera.
  // IL RIEMPIMENTO E' QUELLO CHE SPIANA. Misurato sul fotogramma congelato:
  // il riferimento ha un rapporto cresta/mediana di ~13 a 1, questa scena era
  // scesa a 3 a 1 — ed e' esattamente la sensazione di "luci che bruciano il
  // 3d": non troppa luce, ma troppo POCO buio, perche' i termini di ambiente
  // alzavano il pavimento e comprimevano tutto in una fascia pallida.
  // Qui stanno al minimo che serve a non perdere la forma; a tenere leggibile
  // il marchio quando la chiave gira via ci pensa il kicker, che e' una luce
  // DIREZIONALE e quindi modella invece di spalmare.
  // CIELO EMISFERICO, non uno scalare: freddo dall'alto, rimbalzo caldo da
  // sotto (la stessa struttura del blocco LAND di A|V, dove il riempimento e'
  // una sky light fredda che le valli si tengono fuori). E' questo che toglie
  // il "cheap": l'ombra non e' piu' un grigio piatto moltiplicato, e' luce che
  // ha una DIREZIONE e un colore, quindi modella anche dove la chiave non
  // arriva. Il livello resta basso: a spianare era l'ampiezza, non il colore.
  // AMBIENTE QUASI ZERO (brief 26.11): nel riferimento il fondo e' nero pieno
  // e il nero del soggetto e' nero davvero. Resta un filo emisferico perche'
  // la forma non si perda del tutto in ombra portata — un ordine di grandezza
  // sotto a prima. Il volume lo fanno chiave + ombre + occlusione.
  //
  // ───────────────────────────────────────────────────────────────────────
  // 26.11 (terza taratura) — QUI STAVA IL GUASTO. "Ambiente quasi zero" e'
  // esattamente il contrario di come illumina A|V, ed e' il motivo per cui il
  // marchio non legge come gesso.
  //
  // Misurato sul blocco LAND di A|V ('filL = (.11+.2*max(0.,n.y))*ao', peso
  // 2.6 contro il 4.1 della chiave): li' il riempimento vale fra il 7% e il
  // 20% della chiave, SEMPRE, e non e' mai moltiplicato per l'ombra portata.
  // Qui valeva '0.010 + 0.022*uEnv' = 0.0129 su una chiave di 1.26, cioe'
  // l'UNO per cento: un ordine di grandezza sotto. Con un fill cosi' una
  // faccia rivolta fuori dalla chiave non ha niente che la tenga in vita, e
  // infatti usciva a sRGB 0.
  //
  // Niente luce di studio e niente appiattimento: il fill e' DIREZIONALE
  // (cresce con n.y, cioe' viene dal cielo) e porta l'occlusione piena, quindi
  // le concavita' se lo tengono fuori e la forma continua a leggersi. E' la
  // stessa struttura di A|V, con lo stesso rapporto.
  //
  // La tinta e' il FREDDO di A|V (.78,.9,1.15) contro la chiave calda: e' il
  // contrasto di temperatura a far sembrare aperte le ombre senza alzarle,
  // ed e' anche cio' che lega la pietra neutra al cremisi del fondo.
  // IL FONDO COSTANTE DEL FILL VA RIDOTTO, non il fill.
  // A|V usa (.11 + .20*n.y): su un TERRENO quasi tutto rivolto in su quel .11
  // e' un dettaglio. Qui il soggetto e' un tubo che si vede da ogni lato, e un
  // fondo costante al 11% e' luce che arriva UGUALE da tutte le parti: alza il
  // fianco esattamente come la cresta e cancella la direzione della chiave.
  // Misurato: col fondo alto il marchio usciva illuminato in modo uniforme,
  // senza un lato in luce e uno in ombra. Stessa energia totale, ma spostata
  // sul termine DIREZIONALE: il cielo resta sopra, i fianchi tornano a essere
  // modellati dalla chiave.
  float fil = (0.07 + 0.30*max(nor.y, 0.0)) * ao;
  vec3 skyC = vec3(0.78, 0.90, 1.15);
  // agganciato a uKeyI: chiave e fill devono salire e scendere INSIEME,
  // altrimenti a ogni ritocco dei look il rapporto si sposta e si ricomincia
  col += stone * skyC * fil * uKeyI * (0.42 + 1.05*uEnv);

  // rimbalzo CALDO dal basso: sotto c'e' lo specchio, e il ventre dei tubi
  // altrimenti e' l'unica zona che nessuna sorgente raggiunge
  vec3 bounceC = vec3(1.06, 0.98, 0.90);
  col += stone * bounceC * (0.085 * max(-nor.y, 0.0) * ao) * uKeyI * (0.42 + 1.05*uEnv);

  // --- SUBSURFACE ----------------------------------------------------------
  // I lembi sottili si accendono quando la chiave li prende da dietro: luce che
  // attraversa invece di rimbalzare. Monocroma: nessun caldo, nessuna
  // iridescenza.
  float thin = smoothstep(0.58, 1.0, ao);
  float backLit = pow(clamp(dot(V, -L)*0.5 + 0.5, 0.0, 1.0), 4.0);
  float wrap = max(clamp((ndl + 0.55)/1.55, 0.0, 1.0) - max(ndl, 0.0), 0.0);
  float rim = pow(1.0 - ndv, 2.5);
  col += stone * thin * shadow * (backLit*0.6 + rim*0.4) * wrap * 0.095;

  // Occlusione anche sulla chiave: le fessure della crosta devono chiudersi,
  // altrimenti la pietra diventa gomma. E' qui — non nello speculare — che si
  // guadagna la lettura del volume.
  // 0.34 su ao^2 era troppo: dove la crosta e' fitta l'occlusione da sola
  // portava la pietra a un terzo, e sommata all'ombra portata faceva il buco
  // nero. La curva lineare chiude le fessure senza annerire le chiazze.
  // L'OCCLUSIONE E' IL PUNTINATO SCURO del riferimento: e' lei a disegnare le
  // scaglie, non una texture. Curva piu' aggressiva ora che l'albedo e' chiaro.
  // 26.11 (terza taratura) — L'OCCLUSIONE AGISCE SU TRE LIVELLI, NON SU UNO.
  // 'mix(0.30, 1.0, ao*ao)' su TUTTO era la terza moltiplicazione che portava
  // il marchio al nero: nelle fessure il colore scendeva al 30%, e si sommava
  // all'ombra portata e al lobo stretto. In A|V l'occlusione non ha mai un
  // colpo solo cosi' pesante — tocca l'albedo per un quinto ('.78+.22*ao') e
  // si prende tutto il riempimento ('filL*ao'), che e' una cosa diversa:
  // le concavita' perdono il CIELO, non la luce.
  // Qui ora e' lo stesso: l'albedo porta gia' '0.80+0.20*ao', il fill porta
  // '*ao' pieno, e questo colpo finale resta per chiudere il puntinato della
  // crosta — ma su una curva lineare e con un pavimento molto piu' alto.
  // 0.62 -> 0.70: insieme al pavimento dell'ombra qui sopra, e' la coppia che
  // chiude le concavita' senza mandarle al nero.
  col *= mix(0.70, 1.0, ao);

  // FALLOFF VERTICALE: il basso del simbolo scende verso il nero, come nel
  // render di riferimento (dove il soggetto nasce dal buio).
  // (finestra riportata sulla quota vera del piano, -0.527, e caduta piu'
  // profonda: nel riferimento il soggetto NASCE dal buio, non ci si appoggia)
  // 26.11 (terza taratura): la caduta era 0.58+0.42, cioe' il piede del
  // marchio perdeva il 58% PRIMA di passare per il pow del post, dove veniva
  // elevato — in tutto un fattore 4. Il basso del simbolo non nasceva dal
  // buio: era spento. Resta una caduta vera (un terzo), che fa il peso senza
  // cancellare l'anello inferiore.
  col *= smoothstep(-0.527, 0.02, pos.y) * 0.34 + 0.66;

  // Caduta in profondita': il retro del solido sprofonda nel fondo. La soglia
  // va presa DALLA CAMERA, non da un 1.9 fisso: quello era la faccia davanti
  // quando la camera stava a 2.36, e portandola a 3.6 per aprire l'inquadratura
  // l'intero marchio e' finito oltre la soglia — cioe' tutto il soggetto
  // prendeva un 25% di buio in piu' di quanto chiunque avesse chiesto, ed e'
  // meta' del motivo per cui non arrivava piu' una sola cresta al bianco.
  col *= exp(-0.17 * max(dist - (CAM_DIST - 0.46), 0.0));

  return col;   // niente clamp: le creste devono sforare, ci pensa il tone map
}

// ─────────────────────────────────────────────────────────── lo specchio nero
// Quanto specchia il piano nel punto dove il raggio lo tocca. Non ritorna un
// colore: ritorna la COPERTURA dello strato riflesso, che il nucleo compone
// sopra la pagina. E' per questo che il riflesso resta trasparente — uno
// specchio nero non ha una superficie propria da mostrare, ha solo quello che
// ci si vede dentro.
//
// Misurato sulla fotografia di riferimento: vicino al contatto il riflesso vale
// 0.6-0.9 dell'originale IN LINEARE e si spegne nell'arco di circa mezza
// altezza della scultura (riga 80% del quadro: nero pieno). Non e' sfocato —
// e' uno specchio, non un pavimento satinato.
float floorMirror(vec3 pos, vec3 rd){
  // Fresnel, ma con un PAVIMENTO alto. Un Fresnel puro (0.03 in perpendicolare)
  // e' giusto per il vetro, non per quello che c'e' nel riferimento: li' il
  // riflesso accanto al contatto vale il 60-90% del soggetto, cioe' e' acrilico
  // nero lucidato, non una pozza. Col solo Fresnel — e con la camera che guarda
  // il piano da 10 gradi — lo specchio usciva al 19% e poi veniva spento dalla
  // dissolvenza: cioe' non si vedeva affatto.
  float ct   = clamp(-rd.y, 0.0, 1.0);
  float fres = pow(1.0 - ct, 5.0);
  float mirror = mix(0.62, 1.0, fres);

  // La dissolvenza si misura dal CONTATTO, e la scala e' quella del soggetto:
  // nel riferimento il riflesso e' morto entro circa mezza altezza della
  // scultura (riga 80% del quadro, nero pieno). 0.34 e' il raggio
  // dell'impronta del marchio sul piano: dentro quello si e' ancora "sotto"
  // l'oggetto e lo specchio rende pieno.
  float fade = exp(-0.85 * max(length(pos.xz) - 0.34, 0.0));

  return clamp(mirror * fade, 0.0, 1.0);
}
`;
