// POST del marchio sul SITO: tone map, vignetta che modella la luce, grana e
// la modalita' contour (isolinee di profondita').
//
// Contratto: 'vec3 postProcess(vec3 col, vec2 uv, vec2 frag)' — 'col' arriva
// LINEARE. L'alpha la gestisce il nucleo: qui si lavora solo sul colore della
// pietra, perche' fuori dal solido non si disegna nulla.
//
// Rispetto al laboratorio: via il ramo del pavimento a specchio dal contour
// (sul sito non c'e'), via i quadratini specchiati (appartengono al poster),
// e la vignetta e' piu' profonda perche' qui NON scurisce lo sfondo — agisce
// solo sul marchio e fa il lavoro di una sorgente larga centrata.

export const POST = /* glsl */ `
// ---------------------------------------------------------------- tone map
// ACES fittato (Narkowicz): neri che chiudono davvero e alte luci che bruciano
// pulite senza virare, al contrario del Reinhard che impasta tutto in grigio.
vec3 postAces(vec3 x){
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x*(a*x + b)) / (x*(c*x + d) + e), 0.0, 1.0);
}

// ----------------------------------------------------------------- spalla
// LA SPALLA SUI BIANCHI (la shoulder del Grade di A|V). ACES da solo non
// basta: ha un ginocchio, ma e' un ginocchio che finisce in un CLAMP, e il
// segnale della scena arriva fin oltre 2.7 in lineare. Tutto quello che sta
// sopra ~1.2 usciva allo stesso valore — una placca bianca piatta col bordo
// sfrangiato (il frastaglio e' l'alias della soglia di clamp, non la crosta).
//
// Qui sopra la chiave K la curva si piega verso un punto di bianco W e non ci
// arriva mai: le creste restano DISTINTE fra loro invece di impastarsi, e la
// pietra smette di sembrare carta. Applicata due volte come nel Grade — il
// secondo passaggio arrotonda il ginocchio, altrimenti si vede la riga dove
// la compressione comincia. W e' gia' compensato per la doppia passata:
// l'asintoto vale K + (1-1/e)*(W-K) = 0.9 lineare, cioe' sRGB ~228.
//
// Sulla LUMINANZA, non per canale: per canale le creste si scolorerebbero
// verso il bianco e la pietra perderebbe la tinta della chiave (ed e' la
// tinta delle luci, non l'albedo, a legare il marchio alla scena).
float postShoulder1(float m, float k, float w){
  if (m <= k) return m;
  float r = w - k;
  return k + r * (1.0 - exp(-(m - k) / r));
}
vec3 postShoulder(vec3 c){
  const float K = 0.42;     // sotto questa soglia NON si tocca niente
  const float W = 1.18;     // punto di bianco prima della doppia passata
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (l <= K) return c;
  float s = postShoulder1(postShoulder1(l, K, W), K, W);
  return c * (s / max(l, 1e-5));
}

vec3 postProcess(vec3 col, vec2 uv, vec2 frag){
  // LA CADUTA SEGUE IL SOGGETTO, NON IL CANVAS. Da quando l'inquadratura ha
  // l'aria sopra e il pavimento sotto, il marchio non sta piu' al centro del
  // riquadro: sta in alto (centro attorno al 57% dell'altezza). Una vignetta
  // centrata sul canvas gli avrebbe spento la cima — cioe' proprio la parte
  // che prende la chiave — e avrebbe lasciato in luce il vuoto in basso.
  // Schiacciata in verticale (0.82) perche' sotto ci passa il riflesso, che
  // deve morire per Fresnel e non perche' lo taglia un'ottica.
  vec2 cu = (uv - vec2(0.5, 0.57)) * vec2(1.0, 0.82);
  float r2 = dot(cu, cu);

  // ----------------------------------------------------------- esposizione
  // L'ESPOSIZIONE E' LA COSA CHE BRUCIAVA IL 3D, non il tone map. ACES ha
  // pendenza vera solo fino a ~0.4: sopra, 0.4 e 2.0 escono a 192 e a 245,
  // cioe' tutta la parte illuminata finiva schiacciata in quaranta livelli e
  // la faccia in luce si leggeva come una PLACCA PIATTA — la forma spariva
  // proprio dove la luce avrebbe dovuto raccontarla.
  //
  // Il guadagno era 1.02, tarato quando i look portavano albedo 0.30. Col
  // regime nuovo (albedo ~0.66) la stessa scena arriva doppia e la MEDIANA
  // della pietra era salita a sRGB 90 contro i 46 del riferimento: pietra
  // pallida, luce senza peso. A 0.45 la mediana torna sui 60 e le creste
  // stanno sotto i 200, che e' dove la curva ha ancora pendenza.
  // AGC — l'esposizione si aggancia al LIVELLO del look.
  // Albedo e chiave arrivano dai look, che vengono tarati da un'altra parte:
  // ogni volta che li si muove, un'esposizione fissa qui dentro o brucia o
  // affonda, e si finisce a inseguirsi. Qui il guadagno si divide per il
  // livello di diffusa dell'archetipo corrente, con esponente 0.75: resta un
  // 10% di differenza fra l'archetipo piu' chiaro e il piu' scuro — i look si
  // distinguono ancora, ma per TINTA e materia, non perche' uno brucia.
  float lvl = dot(uStone, vec3(0.2126, 0.7152, 0.0722)) * uKeyI;
  // 0.45 -> 0.33: a 0.45 le creste bruciavano ancora (26.11)
  // con l'albedo portato a gesso uniforme il guadagno sale: le facce in luce
  // devono arrivare al bianco (il riferimento ci arriva), mentre l'ombra resta
  // nera perche' l'ambiente e' quasi zero. L'esponente dell'AGC scende a 0.45:
  // serve solo a non far esplodere i look piu' chiari, non piu' a pareggiarli.
  // 26.11 — LE ALTE LUCI NON ESISTEVANO. Misurato sul fotogramma contro la
  // fotografia di riferimento: mediana e mezzitoni combaciavano (p90 a 92
  // contro 91), ma sopra sRGB 192 il riferimento ha il 2.2% del quadro e il
  // marchio ne aveva ZERO, con il p99 a 159 contro 205. Senza una sola cresta
  // che arrivi al bianco una pietra non e' una pietra: e' stucco grigio, ed era
  // esattamente la lettura che restava dopo aver sistemato forma e fondo.
  //
  // Non si alza il guadagno e basta — alzerebbe anche la mediana, che era
  // giusta. Si apre la parte ALTA della curva: esponente da 1.50 a 1.62 (cioe'
  // piu' contrasto in lineare, i mezzitoni restano dove sono) e guadagno da
  // 0.46 a 0.74 (il lobo diffuso di stage.js e' stato stretto in parallelo:
  // insieme, i mezzitoni restano a 91 e la cresta in piena chiave esce sopra
  // 220, con i luccichii minerali a portarla verso 240).
  // 26.11 (terza taratura) — IL pow SUL LINEARE E' L'ERRORE DI FONDO.
  // Un esponente 1.62 applicato alla RADIANZA non e' un contrasto: e' una
  // moltiplicazione del buio per se stesso. Tutto cio' che valeva un decimo
  // della chiave usciva a un trentesimo, e tutto cio' che valeva un centesimo
  // spariva. Misurato: una faccia rivolta fuori dalla chiave arrivava qui a
  // 0.0077 lineare e usciva a 2.5e-4, che il piede morbido qui sotto portava
  // a 1.6e-10 — sRGB 0.0, cioe' il 46% del marchio era nero pieno.
  //
  // A|V non fa NIENTE del genere: il suo Grade lavora in display space con un
  // contrasto quasi neutro ('(c-.5)*uCon+.5', uCon 0.92-1.12) e tutta la
  // profondita' arriva dalla spalla hue-preserving, dalla vignetta e dalla
  // grana. La scena deve gia' avere la sua gamma PRIMA del grading — ed e'
  // quello che adesso fanno la chiave quasi lineare e il fill freddo.
  //
  // Resta un 1.25: un filo di stacco in lineare, non una leva di contrasto.
  //
  // E IL GUADAGNO SCENDE, non sale. Prima taratura sbagliata: messo a 0.83 per
  // tenere la cresta dov'era, ha portato la MEDIANA a sRGB 163 e il rapporto
  // fra lato in luce e lato in ombra a 1.13:1 — cioe' un marshmallow bianco
  // senza terminatore. Il motivo e' che con il lobo quasi lineare quasi tutto
  // il marchio sale insieme e finisce nel ginocchio di ACES, dove la curva non
  // ha piu' pendenza e due valori diversi escono uguali: la direzione della
  // luce smette di contare. Con 0.37 la pietra torna a vivere nella parte
  // DRITTA della curva, dove il chiaroscuro si legge, e sono i luccichii e le
  // creste in piena chiave a salire da soli verso il bianco.
  float gain = 0.46 * pow(0.96 / max(lvl, 1e-3), 0.45);
  col = pow(max(col, 0.0), vec3(1.25)) * gain;

  // sporco ottico: densita' della pellicola che respira pianissimo (+-1.5%)
  col *= 1.0 + 0.015 * (vnoise(vec3(uv*2.3, uTime*0.06)) - 0.5) * 2.0;

  // ----------------------------------------------------------- tone map
  // prima la spalla, poi ACES: cosi' nel tone map non entra piu' niente che
  // il suo ginocchio non sappia risolvere
  vec3 tm = postAces(postShoulder(max(col, 0.0)));  // SPALLA

  // piede morbido: sotto la soglia il segnale si spegne invece di restare
  // grigio, cosi' il bordo antialiasato non lascia un alone.
  // 26.11: ginocchio 0.055 -> 0.022. Serve a pulire il bordo, non a schiacciare
  // la pietra: a 0.055 un valore a 0.02 veniva moltiplicato per 0.19, cioe' il
  // piede stava ancora mangiando il lato in ombra del soggetto, non solo il
  // contorno.
  tm *= smoothstep(0.0, 0.010, tm);

  vec3 base = pow(tm, vec3(0.4545));

  // un filo di contrasto in display space, non di piu': le alte luci devono
  // bruciare pulite, non impastarsi
  base = mix(base, base*base*(3.0 - 2.0*base), 0.10);

  // ----------------------------------------------------------- ottica
  // LA VIGNETTA QUI MODELLA LA LUCE, non filtra l'immagine: l'alpha e' gia'
  // zero fuori dal solido, quindi questa caduta agisce SOLO sulla pietra e si
  // legge come una sorgente larga centrata, che spegne le estremita' del
  // marchio invece di scurire un rettangolo. E' il motivo per cui qui e' piu'
  // profonda che nel laboratorio.
  //
  // Due cadute invece di una: una LARGA e profonda che fa il volume (le punte
  // del marchio sprofondano, il centro resta in luce) e una STRETTA al centro,
  // appena accennata, che impedisce al cuore di appiattirsi in un disco chiaro.
  // E' la caduta, non il contrasto, a far leggere la profondita'.
  // 0.76 -> 0.55 -> 0.42. In A|V la vignetta chiude agli ANGOLI DEL QUADRO,
  // dove non c'e' soggetto; qui cade tutta addosso al marchio, e a 0.76 le
  // punte dell'8 perdevano il 36% in display space (cioe' piu' della meta' in
  // lineare) solo per via della loro posizione nel riquadro. La modellazione
  // adesso la fa la luce: all'ottica resta il suo mestiere, non il contrasto.
  float vig = 1.0 - 0.42 * pow(clamp(r2 * 2.75, 0.0, 1.0), 1.05);
  vig *= 1.0 - 0.10 * pow(clamp(r2 * 9.0, 0.0, 1.0), 0.8);
  base *= clamp(vig, 0.0, 1.0);

  // accenno di aberrazione: i bordi scivolano appena sul freddo. Il raymarcher
  // non espone i vicini, quindi non e' un vero fringing — e' un filo di tinta
  // radiale, volutamente sotto la soglia dell'effetto vistoso.
  float r4 = pow(clamp(r2*3.4, 0.0, 1.0), 1.4);
  base *= vec3(1.0 - 0.022*r4, 1.0 - 0.010*r4, 1.0 + 0.008*r4);

  // ----------------------------------------------------------- grana
  // mezza risoluzione, agganciata a 24 fps: deterministica, mai sfarfallio.
  // Si spegne nei neri assoluti, altrimenti il fondo frigge di grigio.
  float g = hash13(vec3(floor(frag*0.5), floor(uTime*24.0)));
  float lum = dot(base, vec3(0.299, 0.587, 0.114));
  float amt = 0.021 * (0.18 + 0.82*smoothstep(0.0, 0.30, lum)) * (1.0 - 0.55*smoothstep(0.75, 1.0, lum));
  base += (g - 0.5) * amt;

  return clamp(base, 0.0, 1.0);
}
`;
