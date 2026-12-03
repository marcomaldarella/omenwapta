"use client";

import { useEffect, useRef } from "react";
import { BackgroundEngine } from "@/lib/webgl/BackgroundEngine";

// esportata per /looks: il lab dei look clona questa e la morpha
export const CONFIG = {
  ambient: "#0e0d0b",
  keyLight: "#3b352c",
  rim: "#5a5248",
  exposure: 1.25,
  speed: 0.55,
  maxPixelRatio: 2,
  // il layer halftone che si rivelava intorno al mouse: SPENTO OVUNQUE
  // (25.11, bocciato esplicitamente — "effetto extra di pallini dither")
  dots: false,
  // il marchio non è più impresso nel campo: lo fa il 3D (LogoExtrude).
  // Rimettere "/ow-mask-soft.png" per tornare al rilievo nello shader.
  logoSrc: null,
  logoAmount: 0,
  // il marchio 3D imprime turbolenza nel fluido dietro di sé: le frazioni
  // devono restare uguali a `.logo-scene .hero-mark` in home.css
  // markScale: nella maschera il glifo riempie l'88% del quadrato, nel canvas
  // 3D solo il 70% (camera a 2.5, fov 32). Il fattore allinea le due misure;
  // un filo sopra il valore esatto (0.80) perché l'onda abbracci il marchio
  // anche quando ruota col mouse, invece di restargli dentro.
  // SPENTO (26.11, richiesta esplicita): in home non deve esserci NESSUNA
  // estrusione del marchio nello sfondo, nemmeno in apertura. `logoSrc` e
  // `logoAmount` erano gia' a zero (il rilievo nel lighting), ma restava
  // questo: la sagoma che imprime turbolenza nel fluido. A `enabled: false`
  // il fluido non legge piu' la maschera e il campo e' libero.
  logoField: {
    enabled: false,
    src: "/ow-mask.png",
    strength: 1,
    heightFraction: 0.96,
    widthFraction: 0.94,
    markScale: 0.9,
  },
  // ---------------------------------------------------------------------
  //  PIGMENTO — "Sanguis", il look rosso dello strumento da cui viene tutto.
  //  Il rosso NON e' una tinta sopra il grigio: il valore del pixel percorre
  //  una rampa di quattro fermate (Ember), e la miscela con quello che c'e'
  //  gia' e' la media geometrica, non un mix lineare. E' la media geometrica
  //  a fare la materia incandescente.
  //  `palette` scorre continuo: 0 Dusk, 20 Ember, 40 Glacier, 60 Ash,
  //  80 Halo, 100 Bloom. 20 e' il valore che Sanguis ha nel suo preset.
  //  Per tornare al fondo neutro di prima basta `enabled: false`.
  // ---------------------------------------------------------------------
  pigment: {
    enabled: true,
    palette: 20, // Ember: usata solo se `stops` manca
    // Ember in alto vira all'arancio sabbia; Sanguis e' sangue. Fermate su
    // misura: niente arancio — nei mezzi il verde resta vicino al blu
    // (crimson, non orange) e la luce e' rosa pallida, non sabbia. La
    // struttura che fa la lava resta: valore e saturazione salgono insieme.
    stops: [
      [0.07, 0.03, 0.04],
      [0.34, 0.07, 0.09],
      [0.72, 0.13, 0.14],
      [0.9, 0.52, 0.48],
    ],
    amount: 0.9, // quanto la rampa sostituisce il grigio
    colour: 1, // quanto colore tiene la pittura (0 = sola scala di valori)
    impasto: 0.55, // rilievo e lucido sui colmi
    exposure: 1.35, // dove cade il campo lungo la rampa
  },
  // ---------------------------------------------------------------------
  //  VEINS — il ventaglio di fasci che nasce da dietro il marchio.
  //  I nomi e le scale sono quelli dello strumento da cui viene l'idea: ogni
  //  vena e' un fascio di filamenti che si assottiglia, si sfrangia, si
  //  biforca e porta polvere che scorre. La tinta resta dentro la gamma
  //  fredda del sito: alza `tint` solo con le palette, mai da sola.
  //  Tenuto basso di proposito: deve leggersi come una luce che viene da
  //  dietro, non come un sole. Da 0.5 in su diventa un poster anni '70.
  // ---------------------------------------------------------------------
  // ---------------------------------------------------------------------
  //  PAINT — il movimento di Sanguis: la pittura che cola (paint.js).
  //  Simulazione in ping-pong a mezza risoluzione: pigmento avvettato dalla
  //  corrente (le due ottave di curl di A|V), che sbava, svanisce e si
  //  asciuga in uno strato che accumula i massimi e resta per minuti.
  //  Le pennellate prendono i colori dalle fermate della stessa palette del
  //  pigmento (Ember), con la media geometrica nella miscela.
  //  Il mouse e' il pennello della dream mode: il suo tratto trascina la
  //  corrente e sbava la pittura che attraversa.
  // ---------------------------------------------------------------------
  paint: {
    enabled: true,
    amount: 0.85, // quanto la pittura copre il campo
    current: 0.4, // velocita' della corrente (icu 40 nel preset Sanguis)
    viscosity: 0.45, // densa e lenta in alto, fluida in basso
    bleed: 0.62, // sbavatura (ibl 62 nel preset)
    memory: 0.4, // quanto resta lo strato asciutto
    impasto: 0.5, // rilievo + lucido, luce verso il marchio
    glow: 0.12, // la parte additiva: la pittura come luce
    bristle: 0.55, // setole nei tratti
    accent: 0.7, // quanto spesso esce la fermata satura (da 70 nel preset)
    rate: 1, // portata delle pennellate
    push: 1, // spinta radiale + deriva (il "bass/mid" sintetico)
    scale: 0.55, // risoluzione del buffer, frazione del canvas
    mouseBrush: 0.9, // la forza del pennello-mouse (0.5: si sentiva appena)
  },

  //  Non piu' un disegno nel fragment: e' il motore vero di A|V portato qui
  //  (src/lib/webgl/veins.js) — polilinee di 33 campioni in 3D, K filamenti
  //  attorcigliati attorno a ogni spina, biforcazioni che partono dal punto
  //  vero della curva madre, polvere che scorre lungo il fascio, bersaglio
  //  HDR additivo. I default sono quelli dello strumento.
  //  La dream mode e' nostra ed e' il mouse: il suo moto e' il vento che
  //  piega le vene, la sua posizione inclina la camera del fascio.
  veins: {
    enabled: false,
    amount: 0.5, // intensita' generale
    count: 9, // vene (default A|V)
    aperture: 260, // apertura del ventaglio, gradi (default A|V)
    heading: -90, // -90 e' verso l'alto (default A|V)
    reach: 0.55, // lunghezza, Rm = minDim*(0.2+reach*0.8)
    curl: 0.4, // piega; il 18% delle vene piega al contrario, come nell'originale
    spin: 0.01, // rotazione lenta del ventaglio, rad/s
    fray: 0.34, // sfrangiamento: jitter del percorso + increspatura di luce che corre
    fork: 0.25, // biforcazioni per vena (a 1 quasi tutte, qualcuna due volte)
    width: 20, // larghezza del fascio (scala A|V: /50)
    taper: 0.5, // assottigliamento verso la punta
    sway: 1.0, // oscillazione del percorso
    filament: 0.35, // ripartizione di energia: a 1 il centrale e' ~20x la guaina
    strands: 9, // filamenti per vena
    twist: 2.4, // torsione dei filamenti lungo la vena
    hair: 1.1, // larghezza del singolo filamento, px
    dust: 0.1, // velocita' della polvere
    dustCount: 160, // granelli per vena
    dustSize: 2.2, // dimensione dei granelli, px
    dustAmount: 0.5, // quanta polvere si vede
    // fra la terza e la quarta fermata di Ember: la luce calda di Sanguis
    tint: "#c4502f",
    turn: 0.14, // respiro lento della camera (yaw)
    tilt: 0.09, // e beccheggio
    offsetX: 0, // centro, frazione della larghezza
    offsetY: 0.04, // positivo = piu' in alto
    mouse: {
      lean: 1, // quanto il vento del mouse piega le vene
      stir: 1.5, // quanto accelera la polvere
      follow: 0.05, // parallasse del centro verso il mouse
      turn: 0.16, // camera: yaw che segue la posizione del mouse
      tilt: 0.1, // e pitch
    },
  },
  // ---------------------------------------------------------------------
  //  IL FILM LIQUIDO: il marchio estruso dentro lo sfondo.
  //  Non e' una maschera stampata: e' un campo di spessore h(x,t) integrato
  //  su render target in ping-pong (src/lib/webgl/shaders/liquid.js)
  //    dh/dt = D lap(h) + lam h(1-h)(h-a) + S(x) I(t) - gamma h - u.grad(h)
  //  Tutti i coefficienti sono PER PASSO di integrazione (il passo e' fisso,
  //  1/steps secondi) e in CELLE della griglia, che ha altezza fissa: non si
  //  ritarano mai al variare del viewport.
  //  Misurato a 1280x800: il film si forma in ~6 s, tiene pieno ~6 s con una
  //  copertura di schermo 0.177 (la sagoma ne copre 0.173: il liquido sta
  //  dentro il marchio, non lo gonfia), e nelle magre profonde scende a 0.008
  //  in 2 s per poi riformarsi in ~6 s. Il campo non satura mai fuori [0,1].
  //  enabled: false lo spegne del tutto (zero pass, zero target).
  // ---------------------------------------------------------------------
  liquid: {
    enabled: true,
    mask: "/ow-mask.png",
    height: 320, // righe della griglia; il costo va col quadrato
    steps: 120, // integrazioni al secondo
    maxSteps: 4, // tetto di integrazioni per fotogramma
    // D: oltre 0.25 l'integrazione esplicita esplode a scacchiera. Governa
    // la larghezza del menisco: sqrt(2 D / lam) ~ 2.4 celle.
    diffusion: 0.17,
    // lam: quanto in fretta il film si consolida e si ritira. Alzandolo il
    // liquido diventa nervoso, i filamenti si staccano piu' secchi.
    reaction: 0.06,
    // la soglia bistabile a: [alimentato, affamato]. E' LA MANOPOLA DELLA
    // PERDITA. Sotto 0.5 lo stato pieno invade (il film si gonfia), sopra
    // 0.5 invade il vuoto (il film si buca e si ritira). Alzare il secondo
    // valore = il marchio si perde piu' in fretta e piu' a filamenti.
    threshold: [0.42, 0.82],
    loss: 0.005, // gamma: drenaggio. Alzandolo il film resta piu' magro
    feed: 0.006, // S I dt a I=1: quanto spinge l'estrusione
    advect: 1, // quanto il film segue il fluido (mouse + turbolenza)
    drip: 0.05, // gravita': celle per passo a h=1. E' il "cola"
    wetting: 0.25, // disomogeneita' del substrato: dove si aprono i buchi
    amount: 1.3, // quanto il film pesa nel rilievo dello sfondo. 0 = invisibile
    // inquadratura della sagoma: stesse frazioni di `.logo-scene .hero-mark`
    // in home.css. A maskScale 1 il marchio liquido viene 1.25 volte quello
    // in cemento davanti, quindi gli fa da eco intorno invece di nascondersi
    // dietro e di competere col suo centro.
    heightFraction: 0.96,
    widthFraction: 0.94,
    maskScale: 1,
    drive: {
      period: 20, // s per ciclo di estrusione (con deriva, 18-22 s)
      starve: 0.28, // frazione del ciclo a sorgente chiusa (0.55-1.45x a caso)
      deep: 0.45, // quota di cicli in cui la sorgente chiude DEL TUTTO
      fed: 0.9, // I a regime
    },
  },
  // dream mode: 4 shade neutre in crossfade — cambiano di temperatura, non di
  // colore. Mai 8 cifre qui: un #rrggbbaa sfasa i canali e tira fuori una
  // tinta satura dal nulla (era il caso del secondo keyLight).
  // 03.12, Marco: tono piu' freddo — le quattro shade scendono tutte di
  // temperatura (prima due erano calde e tenevano il velo sul seppia)
  palettes: [
    { ambient: "#0d0d0e", keyLight: "#35373b", rim: "#54575d" },
    { ambient: "#0f1011", keyLight: "#424549", rim: "#686c72" },
    { ambient: "#0e0f11", keyLight: "#3f454b", rim: "#6a7179" },
    { ambient: "#0b0c0d", keyLight: "#33363b", rim: "#5c6168" },
  ],
  flashEvery: [6000, 14000], // ms min/max tra i flash
  flashStrength: 1,
  // la regia del dream mode. Il respiro (21 s) è l'orologio e l'unica cosa
  // continua; gli altri tre sono momenti, ognuno su una finestra di fase sua.
  dream: {
    press: 1, // pressione del campo quando esala; 0 spegne il barrel
    blendRange: [0.45, 1.6], // moltiplicatore su surface.blend = la lunghezza delle scie
    displaceAmount: 0.85, // la piega/colata; 0.6-0.8 se sotto il marchio sembra troppo
    displaceSpeed: 1,
    displaceSeconds: 1.45,
    displaceEvery: [2, 3], // respiri tra una colata e l'altra -> 42-63 s
    // I GLITCH RETTANGOLARI SONO VIA (25.11): cut-up a blocchi e quadratini
    // specchiati leggevano come un difetto di layout sopra una scena che per
    // il resto e' materia e luce. Al loro posto c'e' l'entita' di luce, che
    // non e' un momento ma la sorgente della scena.
    // l'entita' di luce NON si vede piu' a schermo (26.11: "togli il sole
    // dallo shader in home" — il nucleo+alone leggeva come un sole/lens
    // flare). La sua POSIZIONE resta e serve ancora come lampada per il
    // marchio: luce che si muove, senza sorgente visibile nel quadro.
    lamp: { strength: 0 },
    paletteEvery: 2, // respiri tra un cambio di shade e l'altro -> 42 s
  },
  surface: { roughness: 0.25, samples: 1, blend: 0.08, resolution: 1 },
  grain: { amount: 0.055, size: 1.1, fps: 24, shadows: 0.35, chroma: 0 },
  fluid: {
    brushSize: 28,
    brushStrength: 0.55,
    distortion: 2.8,
    decay: 0.982,
    trail: 0.82,
    stopDecay: 0.86,
    resolution: 0.5,
  },
};

// `engineRef`: chi lo passa riceve l'engine vivo (serve alla deriva dei look
// per chiamare refreshLook). Senza, il componente resta identico a prima.
export default function Background({ logo = true, liquid = true, engineRef = null }) {
  const ref = useRef(null);
  const localRef = useRef(null);

  useEffect(() => {
    const engine = new BackgroundEngine(ref.current, CONFIG);
    localRef.current = engine;
    if (engineRef) engineRef.current = engine;
    return () => {
      localRef.current = null;
      if (engineRef) engineRef.current = null;
      engine.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    localRef.current?.setLogo(logo ? 1 : 0);
  }, [logo]);

  // il marchio liquido non va dietro al marchio 3D: nella scena di apertura
  // si spegne (in dissolvenza), nelle altre viste resta
  useEffect(() => {
    localRef.current?.setLiquid(liquid ? 1 : 0);
  }, [liquid]);

  return <canvas className="bg-canvas" ref={ref} aria-hidden="true" />;
}
