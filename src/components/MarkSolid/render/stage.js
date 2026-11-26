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

// Tarata sulla tabella in testa: con albedo 0.905 e kd 1 le creste escono a
// ~1.27 lineare, cioe' sRGB 238, che e' il tetto misurato sul riferimento.


// Grigio cementizio: canali identici, nessuna dominante. Il riferimento e'
// R=G=B esatto sui pixel chiari (misurato 183/183/183).


vec3 surfaceColor(vec3 pos, vec3 nor, vec3 rd, float ao, float sha, float dist){
  vec3 L = normalize(KEY_DIR);
  vec3 V = -rd;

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
  const float WRAP = 0.10;
  float kd = pow(max((ndl + WRAP) / (1.0 + WRAP), 0.0), 2.6);

  // L'ombra portata entra dura ma NON a zero: su un marchio concavo come
  // questo coprirebbe l'80% della superficie e spegnerebbe il soggetto.
  // Il pavimento dell'ombra era 0.06: con la pre-esposizione del post, tutto
  // cio' che sta in ombra portata finiva a sRGB 7, cioe' BUCHI NERI con il
  // bordo frastagliato dalla crosta che si auto-ombreggia. Nel riferimento
  // ombre cosi' dure non esistono: la pietra in ombra resta pietra.
  // Pavimento sceso da 0.26: con la pietra piu' chiara del regime nuovo, a
  // 0.26 l'ombra portata restava un grigio medio e il solido non aveva peso.
  float shadow = mix(0.21, 1.0, sha);
  vec3 col = uStone * uKeyCol * kd * shadow * uKeyI;

  // Retro-riflessione alla Oren-Nayar (pietra scabra): la superficie rugosa
  // rimanda luce verso chi guarda invece di concentrarla in un lobo. E' il
  // sostituto corretto dello speculare su un materiale a roughness piena e non
  // produce nessun punto luce.
  float backScatter = pow(max(dot(V, L), 0.0), 1.2) * max(ndl, 0.0);
  col += uStone * backScatter * shadow * 0.030;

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
    col += uKeyCol * glint * crustMask(pos) * shadow * max(ndl, 0.0) * 0.15 * uKeyI;
  }

  // --- SPECULARE: quasi nulla ---------------------------------------------
  // Gesso crudo, mai lucido. Lobo larghissimo e peso minimo: nessun highlight
  // leggibile, solo un velo perche' il filo delle creste non sembri di carta.
  // SPECULARE RIMOSSO (brief 26.11): gesso/pomice, roughness piena. Nel
  // riferimento non c'e' un solo highlight: tutto il volume viene da chiave,
  // ombre e occlusione. Restava un velo all'11 per mille — via anche quello.

  // --- GIOCHI DI LUCE ------------------------------------------------------
  col += uStone * owSweep(pos, nor, L) * shadow * 0.055;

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
    col += uStone * uLampCol * uLampI * (pow(nlp, 1.7)*0.45 + edge*0.55) * shadow;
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
  float up = nor.y*0.5 + 0.5;
  vec3 skyC = vec3(0.80, 0.88, 1.02);
  vec3 bounceC = vec3(1.04, 0.98, 0.92);
  col += uStone * ao * mix(bounceC, skyC, up) * (0.010 + 0.022*uEnv);
  col += uStone * ndv * ao * (0.010 + 0.018*uEnv);

  // --- SUBSURFACE ----------------------------------------------------------
  // I lembi sottili si accendono quando la chiave li prende da dietro: luce che
  // attraversa invece di rimbalzare. Monocroma: nessun caldo, nessuna
  // iridescenza.
  float thin = smoothstep(0.58, 1.0, ao);
  float backLit = pow(clamp(dot(V, -L)*0.5 + 0.5, 0.0, 1.0), 4.0);
  float wrap = max(clamp((ndl + 0.55)/1.55, 0.0, 1.0) - max(ndl, 0.0), 0.0);
  float rim = pow(1.0 - ndv, 2.5);
  col += uStone * thin * shadow * (backLit*0.6 + rim*0.4) * wrap * 0.095;

  // Occlusione anche sulla chiave: le fessure della crosta devono chiudersi,
  // altrimenti la pietra diventa gomma. E' qui — non nello speculare — che si
  // guadagna la lettura del volume.
  // 0.34 su ao^2 era troppo: dove la crosta e' fitta l'occlusione da sola
  // portava la pietra a un terzo, e sommata all'ombra portata faceva il buco
  // nero. La curva lineare chiude le fessure senza annerire le chiazze.
  // L'OCCLUSIONE E' IL PUNTINATO SCURO del riferimento: e' lei a disegnare le
  // scaglie, non una texture. Curva piu' aggressiva ora che l'albedo e' chiaro.
  col *= mix(0.30, 1.0, ao*ao);

  // FALLOFF VERTICALE: il basso del simbolo scende verso il nero, come nel
  // render di riferimento (dove il soggetto nasce dal buio).
  // (finestra riportata sulla quota vera del piano, -0.527, e caduta piu'
  // profonda: nel riferimento il soggetto NASCE dal buio, non ci si appoggia)
  col *= smoothstep(-0.527, 0.02, pos.y) * 0.58 + 0.42;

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
