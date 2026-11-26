// ===========================================================================
//  PIGMENTO — la pittura di A|V ("Sanguis"), portata sul campo che c'e' gia'.
//
//  Il rosso di Sanguis NON e' una tinta messa sopra: e' una rampa di quattro
//  fermate percorsa dal VALORE del pixel. Le ombre cadono su un bordeaux quasi
//  nero, i mezzi su un rosso cupo, le luci su un arancio e poi su una sabbia
//  calda. E' questo che la fa leggere come materia incandescente invece che
//  come un filtro: il colore racconta quanta luce c'e', non dove sei.
//
//  Le sei palette sono quelle dello strumento, prese tali e quali. Il cursore
//  scorre CONTINUO da una all'altra (0 = Dusk .. 100 = Bloom): a 20 cade
//  esatto su Ember, che e' il valore che Sanguis ha nel suo preset.
//
//  L'impasto riusa la normale che il pass di lighting ha gia' in mano: nessun
//  campione in piu', nessun render target. La luce radente accende i colmi e
//  scurisce le valli, e sui colmi piu' ripidi resta un velo di lucido —
//  "come se la pittura avesse spessore".
// ===========================================================================

// Dusk, Ember, Glacier, Ash, Halo, Bloom — quattro fermate ciascuna, dal buio
// alla luce. Trascritte dalla tavola ICHPAL di A|V.
export const PIGMENT_PALETTES = [
  {
    name: "Dusk",
    stops: [
      [0.1, 0.08, 0.15],
      [0.3, 0.25, 0.4],
      [0.55, 0.5, 0.75],
      [0.81, 0.77, 0.91],
    ],
  },
  {
    name: "Ember",
    stops: [
      [0.1, 0.05, 0.05],
      [0.35, 0.12, 0.11],
      [0.77, 0.28, 0.18],
      [0.89, 0.6, 0.42],
    ],
  },
  {
    name: "Glacier",
    stops: [
      [0.05, 0.08, 0.09],
      [0.23, 0.35, 0.39],
      [0.56, 0.83, 0.84],
      [0.87, 0.94, 0.94],
    ],
  },
  {
    name: "Ash",
    stops: [
      [0.07, 0.07, 0.07],
      [0.29, 0.28, 0.27],
      [0.73, 0.7, 0.65],
      [0.91, 0.89, 0.86],
    ],
  },
  {
    name: "Halo",
    stops: [
      [0.08, 0.08, 0.05],
      [0.36, 0.35, 0.2],
      [0.85, 0.78, 0.54],
      [0.95, 0.93, 0.84],
    ],
  },
  {
    name: "Bloom",
    stops: [
      [0.07, 0.06, 0.07],
      [0.35, 0.24, 0.29],
      [0.85, 0.6, 0.66],
      [0.94, 0.9, 0.91],
    ],
  },
];

// il cursore scorre continuo tra le palette: la miscela si fa qui, sul
// processore, cosi' nel fragment restano quattro vec3 e non una tabella
export function pigmentStops(slider) {
  const n = PIGMENT_PALETTES.length;
  const t = (Math.min(Math.max(slider, 0), 100) / 100) * (n - 1);
  const i = Math.min(Math.floor(t), n - 2);
  const f = t - i;
  const a = PIGMENT_PALETTES[i].stops;
  const b = PIGMENT_PALETTES[i + 1].stops;
  return a.map((stop, k) => stop.map((c, j) => c + (b[k][j] - c) * f));
}

export const pigmentChunk = `
uniform vec4 uPigA;   // (amount, colour, impasto, exposure della rampa)
uniform vec2 uPigCenter; // il marchio, in pixel: la luce dell'impasto punta li'
uniform vec3 uPig0;
uniform vec3 uPig1;
uniform vec3 uPig2;
uniform vec3 uPig3;

// quattro fermate, tre tratti. Niente branch: i tre tratti costano meno di un
// salto incoerente, e le giunzioni sono smussate perche' una rampa lineare
// stampa tre bande visibili sui grandi gradienti morbidi del fondo.
vec3 pigmentRamp(float v) {
  float t = clamp(v, 0.0, 1.0) * 3.0;
  vec3 a = mix(uPig0, uPig1, smoothstep(0.0, 1.0, clamp(t, 0.0, 1.0)));
  vec3 b = mix(uPig1, uPig2, smoothstep(0.0, 1.0, clamp(t - 1.0, 0.0, 1.0)));
  vec3 c = mix(uPig2, uPig3, smoothstep(0.0, 1.0, clamp(t - 2.0, 0.0, 1.0)));
  return mix(mix(a, b, step(1.0, t)), c, step(2.0, t));
}

vec3 pigment(vec3 lit, vec3 n, vec2 px) {
  float amount = uPigA.x;
  if (amount <= 0.001) return lit;

  float v = dot(lit, vec3(0.2126, 0.7152, 0.0722));
  vec3 ramp = pigmentRamp(v * uPigA.w);

  // Colour: quanto la pittura tiene il proprio colore. A 0 resta la sola
  // scala di valori, che e' il modo onesto di vedere se la rampa e' tarata.
  ramp = mix(vec3(v), ramp, uPigA.y);

  // La miscela e' la media geometrica — ma col VALORE del campo, mai col suo
  // colore. Il campo sotto cambia tinta (le shade della dream mode): se la
  // media si fa canale per canale col suo RGB, giada per cremisi fa verde e
  // chrome per cremisi fa ciano — l'arcobaleno. Qui il campo entra solo come
  // luminanza: la tinta e' UNA, quella della rampa, sempre. Il 1.08 ripaga
  // la perdita di luminosita' della media.
  vec3 mixed = sqrt(max(v * ramp, 0.0)) * 1.08;
  // dove non c'e' ancora materia la media non ha senso: li' vale il pigmento
  float e = clamp(v * 5.0, 0.0, 1.0);
  // base monocroma, non lit: anche il residuo fuori dal pigmento non deve
  // portare la tinta del campo
  vec3 col = mix(vec3(v), mix(ramp, mixed, e), amount);

  // Impasto: la pittura ha spessore. La luce punta al marchio, come nello
  // strumento d'origine, percio' il rilievo gira quando il campo si muove.
  // La normale e' gia' quella del rilievo: non costa un campione in piu'.
  float imp = uPigA.z;
  if (imp > 0.001) {
    vec2 ld = normalize(uPigCenter - px + 1e-4);
    float rel = dot(-n.xy, ld);
    col *= mix(1.0, 0.82 + 0.5 * max(rel, 0.0), imp);
    // il colmo acceso: cubico, cosi' scatta solo sulle creste vere, e prende
    // il colore della fermata piu' chiara, non il bianco, se no la lava
    // sembra plastica bagnata
    col += uPig3 * pow(max(rel, 0.0) * 2.2, 3.0) * imp * 0.35;
  }

  return col;
}
`;
