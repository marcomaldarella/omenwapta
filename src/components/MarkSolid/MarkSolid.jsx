"use client";

// IL MARCHIO COME SOLIDO — raymarcher SDF al posto della mesh estrusa.
//
// Non e' una mesh: non c'e' geometria, c'e' un campo di distanze marciato per
// pixel. Il marchio vero (la SDF 2D bakeata dal glifo, `/ow-sdf.png`) viene
// gonfiato a cuscino in 3D, e il MORPH va dalla lastra a spigolo vivo al corpo
// pieno con le due pupille che emergono dal piano. La crosta e' un'erosione
// del campo, non una normal map: mangia davvero la silhouette.
//
// Sta SOPRA lo shader di sfondo: il canvas e' trasparente, fuori dal solido
// l'alpha e' zero. Il bordo e' antialiasato dal nucleo (copertura parziale sul
// massimo accostamento del raggio), non dal multisampling.
//
// API per i look: chi passa `apiRef` riceve { setMark } con il contratto gia'
// usato da LogoExtrude — vedi la mappatura in fondo, dove alcune chiavi hanno
// un significato diverso perche' qui non c'e' un materiale three da regolare.

import { useEffect, useRef } from "react";
import { LOOKS } from "@/lib/useLookDrift";
import "./mark-solid.css";

const MAX_SCULPT = 12;

export default function MarkSolid({
  className = "",
  apiRef = null,
  visible = true,
  contour = true,
  // getter della LAMPADA della scena: { x, y, i, col } con x,y in frazione di
  // viewport (y verso il basso). Lo si chiama a ogni fotogramma — e' una
  // lettura, non uno stato React: il fondo e il marchio girano a 60Hz e un
  // setState per fotogramma sarebbe un massacro.
  lamp = null,
}) {
  const hostRef = useRef(null);
  const lampRef = useRef(lamp);
  lampRef.current = lamp;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const contourRef = useRef(contour);
  contourRef.current = contour;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      const { fragmentShader, vertexShader } = await import("./render/shader");
      if (disposed) return;

      // ---------------------------------------------------------- qualita'
      // Un raymarcher paga tutto PER PIXEL: ogni passo e' una valutazione del
      // campo, e crosta, ombre e occlusione la valutano centinaia di volte.
      // Qui gira accanto allo shader di sfondo, che e' gia' una simulazione:
      // le fasce sono piu' prudenti che nel laboratorio.
      const coarse = matchMedia("(pointer: coarse)").matches;
      const fewCores = (navigator.hardwareConcurrency || 8) <= 4;
      const low = coarse || fewCores;
      // REFLECT: il pavimento a specchio e' un SECONDO giro completo di marcia
      // (normali, ombre, occlusione) sui pixel sotto l'orizzonte. In fascia
      // bassa si spegne: il marchio resta appoggiato al buio e la composizione
      // — che e' aria sopra e vuoto sotto — regge lo stesso.
      // Misurato il 26.11 con GPU vera: con il marchio acceso la home sta a
      // 52 fps, spegnendolo sale a 120 — il raymarcher da solo si mangia piu'
      // di meta' del frame. Questi numeri sono il taglio che non si vede:
      // l'accumulo temporale qui sotto recupera il dettaglio che i passi in
      // meno perdono, e il riflesso marcia a un terzo (e' sfocato comunque).
      // TELEFONO (27.11): a dprCap 1 e scala 0.68 il marchio usciva MOLLE —
      // su uno schermo a dpr 3 si guardava un buffer da 340 px tirato su
      // 500. Il tetto sale: se non ce la fa, l'adattamento qui sotto lo
      // riabbassa da solo (campiona gli fps e toglie pixel, non passi).
      const QUALITY = low
        ? { MARCH_STEPS: 96, SHADOW_STEPS: 8, AO_STEPS: 3, dprCap: 1.6, scale: 0.88, REFLECT: 0 }
        : { MARCH_STEPS: 128, SHADOW_STEPS: 12, AO_STEPS: 3, dprCap: 1.6, scale: 1.0, REFLECT: 1 };

      const renderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: true,
        powerPreference: "high-performance",
      });
      // trasparente: dietro c'e' il fluido, non un fondale
      renderer.setClearColor(0x000000, 0);
      host.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.Camera(); // la camera vera sta nello shader

      const uniforms = {
        uRes: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uMorph: { value: 1 },
        uCrust: { value: 0.64 },
        uDepth: { value: 0.15 },
        uContour: { value: 0 },
        uMouse: { value: new THREE.Vector2(0, 0) },
        uDrag: { value: 0 },
        uCam: { value: new THREE.Vector2(0, 0.02) },
        uSkew: { value: new THREE.Vector2(0, 0) },
        // regioni del marchio (sella, apici, fianchi, pupille): morph e
        // rilievo zona per zona. Vedi owRegion in sdf/volume.js — i periodi
        // escono dalle semiaste misurate, non da numeri scelti a occhio
        uRegM: { value: new THREE.Vector4(1, 1, 1, 1) },
        // i valori di riposo sono gia' quelli DIFFERENZIATI: che la sella
        // porti piu' crosta delle punte non e' un'animazione, e' una
        // proprieta' della pietra — vale anche a prefers-reduced-motion,
        // dove il respiro non parte
        uRegR: { value: new THREE.Vector4(1.34, 0.52, 1.0, 0.74) },
        // la lampada della scena (l'entita' di luce del fondo)
        uLampDir: { value: new THREE.Vector3(1, 0, 0.4).normalize() },
        uLampCol: { value: new THREE.Color(1, 0.86, 0.72) },
        uLampI: { value: 0 },
        uKeyDir: { value: new THREE.Vector3(-0.3, 0.58, 0.74).normalize() },
        uJitter: { value: new THREE.Vector2(0, 0) },

        // materia: valori di partenza coordinati con la scena della home —
        // pietra neutra cementizia, luci calde neutre come `keyLight`/`rim`
        // dello sfondo. Il cremisi NON entra nella pietra: entra dalle luci,
        // altrimenti il marchio vira all'arancio (bocciato).
        uStone: { value: new THREE.Color(0.88, 0.872, 0.855) },
        uKeyCol: { value: new THREE.Color(1.0, 0.975, 0.94) },
        // Tarata per stare SOPRA lo shader di sfondo. Nel laboratorio il
        // fondale e' nero e 1.62 basta; qui dietro c'e' un fluido luminoso e
        // con quel valore il marchio legge come un ritaglio scuro invece che
        // come pietra.
        uKeyI: { value: 2.05 },
        uRimCol: { value: new THREE.Color(0.74, 0.58, 0.56) },
        uRimI: { value: 0.17 },
        uEnv: { value: 0.1 },
        uRelief: { value: 1 },
        // SEZIONE DEL TUBO: e' la SEMIASTA AL FIANCO, non un raggio qualunque.
        // 0.0614 e' il valore misurato sulla SDF bakeata del glifo, ed e'
        // l'unico per cui la sezione esce TONDA (profondita' = larghezza);
        // vedi la nota in sdf/volume.js. A 0.09 il marchio era un nastro in
        // piedi, profondo il 40% piu' che largo, col fianco piatto.
        uFat: { value: 0.0614 },
        uRound: { value: 0.022 },

        uGlyph: { value: null },
        uGlyphAspect: { value: 0.7686 },
        uGlyphRes: { value: new THREE.Vector2(1, 1) },
        uHasGlyph: { value: 0 },

        // LA PELLE DEL SUOLO DI A|V (vedi render/stage.js). Parte a zero:
        // le mappe arrivano dopo il primo fotogramma e la materia entra in
        // dissolvenza, cosi' la home non aspetta 12 MB per mostrare il
        // marchio.
        uGhA: { value: null },
        uGhB: { value: null },
        uGtA: { value: null },
        uGtB: { value: null },
        uGbl: { value: 0 },
        uGi: { value: 0 },
        // IL VOLO: la terra scorre sotto la pelle, come la camera di A|V che
        // avanza sul terreno. Lento — e' una deriva, non uno scorrimento
        uGdrift: { value: new THREE.Vector3() },
        uGdk: { value: 1 },
        // 8 giri di mappa sull'altezza del marchio: a 2,6 le macchie
        // macro del suolo diventavano continenti sul glifo
        uGs: { value: 8.0 },
        // mip 0.5 su una mappa da 512 = lo stesso dettaglio di 1.5 su 1024
        uGlod: { value: 0.5 },

        uSculptP: {
          value: Array.from({ length: MAX_SCULPT }, () => new THREE.Vector3()),
        },
        uSculptR: { value: new Array(MAX_SCULPT).fill(0) },
        uSculptA: { value: new Array(MAX_SCULPT).fill(0) },
        uSculptN: { value: 0 },
      };

      // --------------------------------------------------------------- materia
      // Stesso contratto di LogoExtrude. Due chiavi cambiano significato,
      // perche' qui non c'e' un materiale three da regolare:
      //   normalScale -> quanto e' marcato il RILIEVO della crosta
      //   displace    -> QUANTA crosta c'e' (l'erosione del campo)
      // `roughness` viene ignorata di proposito: la pietra non e' mai lucida,
      // non c'e' un lobo speculare da allargare.
      const applyMark = (p) => {
        if (p.color) uniforms.uStone.value.setRGB(p.color[0], p.color[1], p.color[2]);
        if (p.keyColor)
          uniforms.uKeyCol.value.setRGB(p.keyColor[0], p.keyColor[1], p.keyColor[2]);
        if (p.keyIntensity !== undefined)
          uniforms.uKeyI.value = Math.max(0.2, p.keyIntensity);
        // tetto alzato da 0.5: il kicker e' l'unica luce che NON scala con
        // l'albedo, quindi e' lui a far staccare il marchio dal fondo quando
        // la chiave gira via — ed e' direzionale, quindi modella invece di
        // spianare come farebbe altro ambiente
        //
        // 26.11 — TETTO RIPORTATO A 0.32. Misurato: a 0.68 il kicker vale fino
        // a 0.42 in lineare contro una cresta di 1.35, cioe' un TERZO della
        // luce piena, e lo versa sul profilo senza passare per l'ombra. Il
        // risultato e' che il quartile scuro del marchio usciva quattro volte
        // piu' chiaro di quanto il modello di luce prevedesse: il lato in
        // ombra non era buio, era lavato dal bordo, e tutta la gamma centrale
        // si schiacciava. Il tetto era stato alzato quando il riempimento
        // valeva l'1% della chiave ed era il kicker a tenere su il marchio;
        // adesso il fill freddo fa il suo mestiere e il bordo torna a essere
        // un accento.
        if (p.rimIntensity !== undefined)
          uniforms.uRimI.value = Math.min(0.32, Math.max(0, p.rimIntensity));
        // l'ambiente non puo' riaccendere la pietra: stesso tetto di prima
        if (p.env !== undefined) uniforms.uEnv.value = Math.min(0.18, p.env);
        if (p.normalScale !== undefined)
          uniforms.uRelief.value = Math.min(2.2, Math.max(0, p.normalScale));
        // LA CROSTA HA UN PAVIMENTO. `displace` dice quanta ne vuole il look, ma
        // sotto una certa soglia il raymarcher non restituisce "pietra poco
        // incrostata": restituisce STUCCO: una superficie liscia e lattiginosa
        // senza nessuna micro-ombra che racconti il materiale. Il look di
        // apertura chiede 0.35 ed e' esattamente quello che si vedeva.
        // La scala resta la loro (0 -> 0.32, 1 -> 1.0): i look continuano a
        // distinguersi per quanta crosta hanno, ma nessuno scende sotto il
        // minimo in cui la pietra e' ancora pietra.
        if (p.displace !== undefined)
          uniforms.uCrust.value = 0.32 + 0.68 * Math.min(1, Math.max(0, p.displace));
        // FAT E' GEOMETRIA, NON GUSTO. La sezione e' tonda solo quando il raggio
        // uguaglia la semiasta misurata sul glifo (0.0614): sopra, il tubo
        // diventa piu' profondo che largo e ricompare il nastro in piedi col
        // fianco piatto; sotto, l'asta si stacca dalla sagoma e il marchio si
        // assottiglia. I look possono farla respirare, ma dentro la banda in
        // cui resta un corpo rotolato — +-18%, non il triplo.
        if (p.fat !== undefined)
          // SUL TELEFONO PIU' SPESSO. Li' il marchio fa il giro intero e
          // passa per il profilo: con la sezione tonda del desktop di taglio
          // resta una lama. Un quarto di spessore in piu' e il profilo e' un
          // corpo. Davanti non cambia nulla — la sagoma viene dalla SDF 2D,
          // qui si muove solo la PROFONDITA'.
          uniforms.uFat.value = Math.min(0.066, Math.max(0.052, p.fat)) + (coarse ? 0.015 : 0);
        // round: sotto 0.012 i raccordi diventano spigoli, sopra 0.05 il
        // filetto fra pupilla e anello si impasta (nel riferimento e' netto)
        if (p.round !== undefined)
          uniforms.uRound.value = Math.min(0.05, Math.max(0.012, p.round));
      };

      // I valori scritti qui sopra sono quelli del LABORATORIO (fondale nero):
      // sul sito la materia la decidono i look, e setMark arriva solo quando
      // parte il PRIMO morph — cinque secondi dopo il mount, e a regime solo a
      // morph finito. Fino a quel momento il monolite restava con albedo 0.88
      // e chiave 2.05, cioe' quasi TRE VOLTE l'albedo del primo archetipo: ed
      // e' esattamente il marchio bruciato che si vede appena caricata la home.
      // Si parte gia' dal look 0, che e' il punto da cui la deriva muove.
      applyMark(LOOKS[0].mark);

      const material = new THREE.ShaderMaterial({
        uniforms,
        vertexShader,
        fragmentShader,
        defines: {
          MARCH_STEPS: QUALITY.MARCH_STEPS,
          SHADOW_STEPS: QUALITY.SHADOW_STEPS,
          AO_STEPS: QUALITY.AO_STEPS,
          REFLECT: QUALITY.REFLECT,
        },
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
      quad.frustumCulled = false;
      scene.add(quad);

      // ------------------------------------------------- accumulo temporale
      // Un raymarcher da' UN campione per pixel: bordi a gradini, grana della
      // crosta e isolinee spezzate sono strutturali, non parametri da
      // ritoccare. (Strumenti come Endless Tools non hanno il problema perche'
      // rasterizzano mesh vere con antialias hardware.)
      //
      // Qui il raggio viene spostato di una frazione di pixel diversa a ogni
      // fotogramma (sequenza di Halton, che copre il pixel in modo uniforme
      // invece che casuale) e il risultato si media con lo storico. In quattro
      // o cinque fotogrammi la grana sparisce. Non serve riproiezione: la
      // scena si muove lentamente, quindi la media non lascia scie.
      const HALTON = [
        [0.5, 0.333], [0.25, 0.667], [0.75, 0.111], [0.125, 0.444],
        [0.625, 0.778], [0.375, 0.222], [0.875, 0.556], [0.0625, 0.889],
      ];
      // LINEAR e non piu' NEAREST (porting A|V M72): il blend resta esatto —
      // finestre uguali, texel allineati centro su centro — e la copia a
      // schermo puo' INGRANDIRE morbida. Serve perche' i target ora stanno
      // alla taglia MASSIMA del tier e l'adattamento di qualita' muove solo
      // la FINESTRA di disegno (rt.viewport): cambiare scala non rialloca
      // piu' tre buffer da ~30MB proprio quando la GPU sta gia' annaspando.
      const rtOpts = {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        depthBuffer: false,
        stencilBuffer: false,
      };
      let rtCur = new THREE.WebGLRenderTarget(1, 1, rtOpts);
      let rtAcc = new THREE.WebGLRenderTarget(1, 1, rtOpts);
      let rtOld = new THREE.WebGLRenderTarget(1, 1, rtOpts);
      // la taglia allocata (massimo del tier) e quella della finestra viva
      const alloc = { w: 1, h: 1 };
      const win = { w: 1, h: 1 };

      // mescola il fotogramma appena calcolato con lo storico. I colori sono
      // PREMOLTIPLICATI, quindi la miscela lineare e' corretta cosi' com'e'.
      // uWin: la frazione di texture occupata dalla finestra viva; le uv dei
      // pass si rimappano li' dentro. Il min() tiene l'ultimo campione mezzo
      // texel DENTRO la finestra: col filtro lineare, a uv=uWin esatto si
      // interpolerebbe col texel fuori (stantio o vuoto) — riga scura al bordo.
      const blendMat = new THREE.ShaderMaterial({
        uniforms: {
          uCurrent: { value: null },
          uHistory: { value: null },
          uBlend: { value: 1 },
          uWin: { value: new THREE.Vector2(1, 1) },
          uTexel: { value: new THREE.Vector2(1, 1) },
        },
        vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
        fragmentShader: `
          varying vec2 vUv;
          uniform sampler2D uCurrent;
          uniform sampler2D uHistory;
          uniform float uBlend;
          uniform vec2 uWin;
          uniform vec2 uTexel;
          void main(){
            vec2 uv = min(vUv * uWin, uWin - 0.5 * uTexel);
            vec4 c = texture2D(uCurrent, uv);
            vec4 h = texture2D(uHistory, uv);
            gl_FragColor = mix(h, c, uBlend);
          }`,
        depthTest: false,
        depthWrite: false,
      });
      const copyMat = new THREE.ShaderMaterial({
        uniforms: {
          uTex: { value: null },
          uWin: { value: new THREE.Vector2(1, 1) },
          uTexel: { value: new THREE.Vector2(1, 1) },
        },
        vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
        fragmentShader: `
          varying vec2 vUv; uniform sampler2D uTex; uniform vec2 uWin; uniform vec2 uTexel;
          void main(){ gl_FragColor = texture2D(uTex, min(vUv * uWin, uWin - 0.5 * uTexel)); }`,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const fsScene = new THREE.Scene();
      const fsQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blendMat);
      fsQuad.frustumCulled = false;
      fsScene.add(fsQuad);
      let accFrames = 0;

      // LA SDF DEL GLIFO, ricomposta a virgola mobile.
      // Il PNG porta la distanza con segno su 16 bit spezzati in due byte. Non
      // si puo' darlo in pasto al filtro bilineare dell'hardware cosi' com'e':
      // il byte basso va a capo a ogni gradino e l'interpolazione darebbe
      // spazzatura. Quindi si legge a campione esatto, si ricompone, e si
      // carica come texture a mezza precisione — dove i valori vicini allo
      // ZERO (cioe' la superficie) hanno la precisione migliore. A 8 bit il
      // passo di quantizzazione era ~0.0005 contro un texel di ~0.0013, e la
      // normale stampava terrazze concentriche sulla pietra.
      (async () => {
        try {
          const res = await fetch("/ow-sdf.png");
          const bmp = await createImageBitmap(await res.blob(), {
            colorSpaceConversion: "none",   // nessuna conversione: servono i byte esatti
            premultiplyAlpha: "none",
          });
          const cv = document.createElement("canvas");
          cv.width = bmp.width; cv.height = bmp.height;
          const cx = cv.getContext("2d", { willReadFrequently: true });
          cx.drawImage(bmp, 0, 0);
          const px = cx.getImageData(0, 0, cv.width, cv.height).data;
          bmp.close();

          const W = cv.width, H = cv.height;
          const data = new Uint16Array(W * H);
          const RANGE = 0.5;              // unita' coperte dal range 0..1 del bake
          // Le righe vanno ribaltate: una DataTexture parte dal basso, il PNG
          // dall'alto, e il flipY dell'hardware non si applica qui.
          for (let r = 0; r < H; r++) {
            const src = (H - 1 - r) * W * 4;
            const dst = r * W;
            for (let x = 0; x < W; x++) {
              const q = (px[src + x * 4] << 8) | px[src + x * 4 + 1];
              data[dst + x] = THREE.DataUtils.toHalfFloat((0.5 - q / 65535) * RANGE);
            }
          }
          const tex = new THREE.DataTexture(
            data, W, H, THREE.RedFormat, THREE.HalfFloatType
          );
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.generateMipmaps = false;
          tex.needsUpdate = true;
          uniforms.uGlyph.value = tex;
          uniforms.uGlyphRes.value.set(W, H);
          uniforms.uHasGlyph.value = 1;
        } catch (e) {
          // senza texture resta il fallback analitico: il marchio esce
          // approssimato ma la pagina non si rompe
        }
      })();

      // ---------------------------------------------- la pelle del suolo
      // Le cinque heightmap di A|V (le stesse della vista lista). Pesano 2,5
      // MB l'una: si caricano DOPO, una alla volta, e il marchio intanto gira
      // col suo gesso. Appena la prima e' pronta la materia entra in
      // dissolvenza; dalla seconda in poi comincia anche il cambio di suolo.
      let suoli = null;
      const nero = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat);
      nero.needsUpdate = true;
      uniforms.uGhA.value = uniforms.uGhB.value = nero;
      uniforms.uGtA.value = uniforms.uGtB.value = nero;
      (async () => {
        try {
          const { avGrounds, loadGround } = await import(
            "@/components/ReleaseTerrain/avTerrain"
          );
          const meta = await fetch("/terrain/grounds.json").then((r) => r.json());
          if (disposed) return;
          // In A|V il suolo sta fermo 30 s e ne impiega 8 a cambiare: li' sei
          // in volo e il paesaggio cambia sotto di te comunque. Qui il marchio
          // e' fermo al centro e l'UNICA cosa che cambia e' la sua pelle: alla
          // cadenza nativa sembrava immobile. 8 + 5 = un passaggio ogni tredici
          // secondi, abbastanza perche' si veda senza diventare un battito.
          const q = new URLSearchParams(location.search);
          const ciclo = avGrounds({
            hold: +(q.get("ghold") || 8),
            cross: +(q.get("gcross") || 5),
          });
          for (const g of meta.grounds) {
            // 900 ms fra una e l'altra: ognuna costa ~230 ms di decodifica
            // sul thread principale, e qui sotto gira gia' un raymarcher
            await new Promise((r) => setTimeout(r, 900));
            if (disposed) return;
            try {
              // la variante a 512: il marchio legge a mip alto, il livello 0
              // della mappa intera non lo vedrebbe nessuno e pesa 4 volte
              // tanto. (Le somme di controllo valgono per la mappa intera,
              // quindi qui non si passano.)
              ciclo.add(
                await loadGround(THREE, `/terrain/${g.small || g.file}`, { ...g, sum: null }),
              );
            } catch {}
            if (!suoli && ciclo.count) suoli = ciclo;
          }
        } catch {
          // niente mappe: il marchio resta quello di prima, non si rompe nulla
        }
      })();
      // quanta materia a regime: sopra, la pietra diventa terra e il marchio
      // perde il gesso
      const G_MAX = 0.72;

      // ------------------------------------------------------------ misura
      // il canvas prende la taglia del WRAPPER, non della finestra: il box e'
      // quadrato e posizionato dalla home
      let scale = QUALITY.scale;
      let dpr = 1;
      // dove sta il marchio nel viewport, in frazione: serve a sapere da che
      // parte arriva la lampada della scena. Si aggiorna col resize, non a
      // ogni fotogramma — un getBoundingClientRect per frame e' un reflow.
      const center = { x: 0.5, y: 0.5 };
      // la lampada come la vede la PIETRA: inseguita, non copiata (vedi sotto)
      const lampSm = { x: 1, y: 0, i: 0, ir: 0, seen: false };
      const lampKeyTmp = new THREE.Vector3();
      const rawLamp =
        typeof location !== "undefined" &&
        new URLSearchParams(location.search).has("lampraw");
      let hostW = 1, hostH = 1;
      // la finestra viva dentro i target: e' QUESTA a muoversi quando
      // l'adattamento cambia scala — niente realloc, solo viewport e uv
      // rimappate (porting A|V M72)
      function applyWindow() {
        dpr = Math.min(window.devicePixelRatio || 1, QUALITY.dprCap) * scale;
        const bw = Math.max(1, Math.min(alloc.w, Math.round(hostW * dpr)));
        const bh = Math.max(1, Math.min(alloc.h, Math.round(hostH * dpr)));
        win.w = bw; win.h = bh;
        uniforms.uRes.value.set(bw, bh);
        for (const rt of [rtCur, rtAcc, rtOld]) rt.viewport.set(0, 0, bw, bh);
        const wx = bw / alloc.w, wy = bh / alloc.h;
        blendMat.uniforms.uWin.value.set(wx, wy);
        copyMat.uniforms.uWin.value.set(wx, wy);
        blendMat.uniforms.uTexel.value.set(1 / alloc.w, 1 / alloc.h);
        copyMat.uniforms.uTexel.value.set(1 / alloc.w, 1 / alloc.h);
        accFrames = 0;   // storico non piu' valido: si riparte
      }
      function resize() {
        const r = host.getBoundingClientRect();
        center.x = (r.left + r.width * 0.5) / Math.max(window.innerWidth, 1);
        center.y = (r.top + r.height * 0.5) / Math.max(window.innerHeight, 1);
        hostW = Math.max(1, Math.round(r.width));
        hostH = Math.max(1, Math.round(r.height));
        // canvas e target alla taglia MASSIMA del tier: l'allocazione accade
        // qui (layout o dpr nuovi) e mai quando l'adattamento muove la scala.
        // La copia a schermo ingrandisce la finestra a tutto il canvas, quindi
        // la nitidezza in uscita non dipende piu' dalla scala del momento.
        const maxDpr = Math.min(window.devicePixelRatio || 1, QUALITY.dprCap) * QUALITY.scale;
        renderer.setPixelRatio(maxDpr);
        renderer.setSize(hostW, hostH, false);
        alloc.w = Math.max(1, Math.round(hostW * maxDpr));
        alloc.h = Math.max(1, Math.round(hostH * maxDpr));
        rtCur.setSize(alloc.w, alloc.h);
        rtAcc.setSize(alloc.w, alloc.h);
        rtOld.setSize(alloc.w, alloc.h);
        applyWindow();
      }
      const ro = new ResizeObserver(resize);
      ro.observe(host);
      resize();

      // ------------------------------------------------------- interazione
      // mappatura cubica come nel marchio precedente: dolce al centro, decisa
      // ai bordi. Il solido non insegue il puntatore, lo asseconda.
      const target = { x: 0, y: 0 };
      const cam = { yaw: 0, pitch: 0.02, phase: 0 };
      // Rotazione propria: deve vedersi ANCHE senza mouse. A 0.11 faceva un
      // giro ogni quattro minuti, cioe' sembrava ferma; 0.46 stava sotto il
      // minuto ma era un metronomo. Ora la base e' piu' svelta e la velocita'
      // RESPIRA (vedi `flow` nel frame): mai ferma, mai costante.
      // sul telefono non c'e' nessun puntatore a girarlo: la rotazione
      // propria e' l'UNICA cosa che mostra il volume, quindi va un po' piu'
      // deciso — non piu' veloce di un giro lento, solo piu' presente
      let spin = coarse ? 1.55 : 1.18;

      // IL PUNTATORE GIRA IL SOLIDO, e si deve VEDERE. La mappatura era cubica
      // pura (nx^3): al centro dello schermo era praticamente morta e serviva
      // andare a filo di bordo per muovere qualcosa. Ora e' meta' lineare e
      // meta' cubica — risponde subito, e continua a crescere verso i bordi —
      // con un'escursione di 1.15 rad, cioe' il marchio si gira di due terzi
      // di quarto di giro da una parte all'altra dello schermo.
      // Il beccheggio resta la META' del giro e sotto il mezzo radiante: la
      // rotazione e' interessante finche' il marchio non si corica.
      const mouse = { x: 0, y: 0, last: 0 };
      // energia del GESTO: cresce con la corsa del puntatore, decade da
      // sola — e' lei a sollevare la crosta (vedi il blocco uRegR)
      const gest = { v: 0, px: 0, py: 0, nx: 0, ny: 0, trail: 0 };

      // LE IMPRONTE (03.12): il sistema uSculpt del raymarcher (blob che si
      // FONDONO alla massa, smin con bordo frastagliato) esisteva ma nessuno
      // lo alimentava — "il mouse non interagisce". Qui il gesto depone
      // materia lungo la sua corsa: il raggio del mouse viene ricostruito
      // con la STESSA camera dello shader (camEye + base ww/uu/vv) e
      // intersecato col piano del marchio (z=0: l'estrusione e' simmetrica).
      // Ogni impronta vive ~3s con l'inviluppo sin(eta*PI) che la SDF si
      // aspetta: monta, cola e si riassorbe.
      const sculpt = [];
      const CAM_DIST = 3.05; // il #define dello shader: se cambia la', cambia qui
      const sv = {
        ro: new THREE.Vector3(),
        ww: new THREE.Vector3(),
        uu: new THREE.Vector3(),
        vv: new THREE.Vector3(),
        rd: new THREE.Vector3(),
        up: new THREE.Vector3(0, 1, 0),
        tgt: new THREE.Vector3(0, -0.02, 0),
      };
      const dropImprint = () => {
        const yaw = uniforms.uCam.value.x;
        const pitch = uniforms.uCam.value.y;
        sv.ro
          .set(
            Math.sin(yaw) * Math.cos(pitch),
            Math.sin(pitch),
            Math.cos(yaw) * Math.cos(pitch),
          )
          .multiplyScalar(CAM_DIST);
        sv.ro.y += 0.02;
        sv.ww.copy(sv.tgt).sub(sv.ro).normalize();
        sv.uu.crossVectors(sv.ww, sv.up).normalize();
        sv.vv.crossVectors(sv.uu, sv.ww);
        const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
        const mx = uniforms.uMouse.value.x * 0.5 * aspect;
        const my = uniforms.uMouse.value.y * 0.5;
        sv.rd
          .copy(sv.uu)
          .multiplyScalar(mx)
          .addScaledVector(sv.vv, my)
          .addScaledVector(sv.ww, 1.9)
          .normalize();
        if (Math.abs(sv.rd.z) < 1e-4) return;
        const t = -sv.ro.z / sv.rd.z;
        if (t <= 0) return;
        const px = sv.ro.x + sv.rd.x * t;
        const py = sv.ro.y + sv.rd.y * t;
        // solo sul corpo del marchio (ellisse dell'otto: stretto e alto) —
        // il limite vero e' la pelle aderente nella SDF, questo risparmia
        // impronte buttate
        if (Math.hypot(px / 0.58, py / 0.92) > 1) return;
        sculpt.push({
          p: new THREE.Vector3(px, py, 0),
          r: 0.045 + Math.random() * 0.04,
          born: performance.now(),
          // vita corta: il morphing del gesto deve correre con la mano
          life: 1400 + Math.random() * 800,
        });
        if (sculpt.length > MAX_SCULPT) sculpt.shift();
      };
      const onMove = (e) => {
        // durante un drag la camera e' della home (useLookDrift): se anche il
        // marchio inseguisse il puntatore si muoverebbero due cose insieme, ed
        // e' la sensazione di "strano al clic"
        if (e.buttons !== 0) return;
        const nx = (e.clientX / window.innerWidth) * 2 - 1;
        const ny = -((e.clientY / window.innerHeight) * 2 - 1);
        const shape = (v) => 0.45 * v + 0.55 * v * v * v;
        mouse.x = shape(nx) * 0.95;
        mouse.y = Math.max(-0.42, Math.min(0.42, shape(ny) * 0.5));
        mouse.last = performance.now();
        uniforms.uMouse.value.set(nx, ny);
        const step = Math.abs(mouse.x - gest.px) + Math.abs(mouse.y - gest.py);
        gest.v = Math.min(2.2, gest.v + step * 6);
        gest.px = mouse.x;
        gest.py = mouse.y;
        gest.nx = nx;
        gest.ny = ny;
        // ogni ~0.07 di corsa il gesto depone un'impronta: una pennellata
        // di materia che segue la mano, non un singolo timbro
        gest.trail += step;
        if (gest.trail > 0.09) {
          gest.trail = 0;
          dropImprint();
        }
      };
      if (!coarse) window.addEventListener("pointermove", onMove, { passive: true });

      // TELEFONO (03.12): niente puntatore, ma c'e' il giroscopio — il
      // solido asseconda l'INCLINAZIONE del device, sommata al giro
      // automatico come fosse la mano. Il riposo si auto-calibra con una
      // EMA lunga: conta come lo muovi, non come lo tieni in mano — e
      // dopo il gesto la presa LASCIA da sola (stesso hold del mouse).
      // Su iOS il sensore vuole un permesso, e la richiesta vale solo
      // dentro un gesto: si arma al primo tocco.
      let tiltRest = null;
      const onTilt = (e) => {
        if (e.gamma == null || e.beta == null) return;
        if (!tiltRest) tiltRest = { b: e.beta, g: e.gamma };
        tiltRest.b += (e.beta - tiltRest.b) * 0.006;
        tiltRest.g += (e.gamma - tiltRest.g) * 0.006;
        const dx = Math.max(-28, Math.min(28, e.gamma - tiltRest.g));
        const dy = Math.max(-24, Math.min(24, e.beta - tiltRest.b));
        mouse.x = (dx / 28) * 0.4;
        mouse.y = (dy / 24) * 0.22;
        mouse.last = performance.now();
      };
      const armTilt = () => {
        window.removeEventListener("touchend", armTilt);
        const DO = window.DeviceOrientationEvent;
        if (DO?.requestPermission) {
          DO.requestPermission()
            .then((s) => {
              if (s === "granted")
                window.addEventListener("deviceorientation", onTilt, { passive: true });
            })
            .catch(() => {});
        } else {
          window.addEventListener("deviceorientation", onTilt, { passive: true });
        }
      };
      if (coarse) {
        if (window.DeviceOrientationEvent?.requestPermission)
          window.addEventListener("touchend", armTilt, { passive: true });
        else armTilt();
      }

      // ------------------------------------------------------------- regia
      let keyMove = 0;
      // quanto si e' mosso il SOLIDO nel fotogramma (giro, cabrata, skew):
      // stesso ruolo di keyMove per l'accumulo — se la forma corre, lo storico
      // non va creduto, altrimenti resta una scia dietro al marchio
      let solidMove = 0;
      const prev = { yaw: 0, pitch: 0.02, sx: 0, sy: 0 };
      let keyPhase = 0.36;
      // fuori asse anche da fermo: con prefers-reduced-motion questo e' il
      // fotogramma definitivo, e di fronte il marchio non avrebbe forma
      let keyAngle = 0.68;
      let emaMs = 16;
      let lastT = performance.now();
      // niente adattamento nei primi ~2.5s: il caricamento della home rende
      // ogni frame lento e inchiodava la scala in basso per sempre
      let cool = 150;
      let ready = false;
      let raf = 0;

      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

      function frame() {
        raf = requestAnimationFrame(frame);

        if (document.hidden || !visibleRef.current) {
          lastT = performance.now();
          return;
        }

        const now = performance.now();
        const ms = now - lastT;
        lastT = now;
        const dt = Math.min(ms / 1000, 0.05);
        emaMs += (Math.min(ms, 100) - emaMs) * 0.1;

        // adattamento: si tolgono e si rimettono PIXEL, non passi di marcia
        // (quelli sono costanti a compilazione e ricompilare a ogni
        // oscillazione sarebbe peggio del male)
        if (cool > 0) cool--;
        else if (emaMs > 26 && scale > 0.6) {
          scale = Math.max(0.6, scale - 0.1);
          applyWindow(); // solo la finestra: mai riallocare mentre si annaspa
          cool = 45;
        } else if (emaMs < 17.2 && scale < QUALITY.scale) {
          // 17.2 e non 12: sotto vsync a 60Hz un frame "a posto" dura
          // ~16.7ms — con la soglia a 12 la scala non risaliva MAI
          scale = Math.min(QUALITY.scale, scale + 0.08);
          applyWindow();
          cool = 90;
        }

        const t = still ? 6.5 : performance.now() / 1000;
        uniforms.uTime.value = t;

        // ---- quale suolo sta sulla pelle del marchio, e il passaggio ----
        if (suoli) {
          const g = suoli.step(dt);
          uniforms.uGhA.value = g.A.hTex;
          uniforms.uGtA.value = g.A.aTex;
          uniforms.uGhB.value = g.B.hTex;
          uniforms.uGtB.value = g.B.aTex;
          uniforms.uGbl.value = g.e;
          uniforms.uGdk.value = g.dk;
          // la deriva corre su due assi a velocita' diverse: su uno solo si
          // leggerebbe come una texture tirata in quella direzione
          uniforms.uGdrift.value.set(t * 0.018, t * -0.0115, t * 0.0072);
          // la materia entra in dissolvenza quando la prima mappa e' pronta:
          // un cambio secco di pelle a meta' pagina si vedrebbe
          uniforms.uGi.value = Math.min(G_MAX, uniforms.uGi.value + dt * 0.35);
        }

        if (!still) {
          // la chiave orbita AL CONTRARIO del solido, con la velocita' che
          // respira: lunghi tratti lenti, poi una raffica breve, poi calma.
          // Due periodi incommensurabili (53s e 31s) alzati a potenza alta:
          // raffiche rare e strette, nessun metronomo percepibile.
          // 01.12 — LA RAFFICA ERA LA "CORSA RANDOM". Le potenze 8 e 10
          // tenevano gust a zero per quasi tutto il ciclo e poi lo portavano a
          // uno in pochi secondi: con il guadagno 3.1 la chiave passava da
          // 0.10 a 3.2 rad/s, TRENTUNO volte piu' veloce, e a 30 fps si
          // spostava di quasi cinque gradi per fotogramma — non e' una luce
          // che deriva, e' una luce che scatta. (Peggio: keyMove schizzava e
          // spegneva l'accumulo temporale, quindi insieme allo strappo la
          // pietra si metteva a brulicare di grana.)
          // La respirazione resta — e' il carattere della scena — ma il
          // rapporto fra calma e raffica scende da 31x a 7x, e ci arriva
          // gradualmente invece che di colpo.
          const gust =
            Math.pow(0.5 + 0.5 * Math.sin((t * 2 * Math.PI) / 53.0), 3) +
            Math.pow(0.5 + 0.5 * Math.sin((t * 2 * Math.PI) / 31.0 + 1.7), 4);
          // La FASE corre (lenta, poi raffica, poi calma), ma l'azimut e' il
          // suo SENO: la chiave oscilla davanti al marchio invece di fare il
          // giro completo. Sul laboratorio il giro intero va bene perche' il
          // fondale e' nero e il controluce e' un bel fermo immagine; qui
          // dietro c'e' lo sfondo vivo e un marchio controluce legge come un
          // buco. Il verso resta opposto a quello del solido.
          const keySpeed = 0.12 + 0.42 * gust;
          keyPhase -= keySpeed * dt;
          const prevAngle = keyAngle;
          // LA CHIAVE NON PASSA MAI DI FRONTE. Era un seno puro: due volte per
          // ciclo la luce finiva sull'asse della camera e in quel momento il
          // marchio perdeva il terminatore — niente lato in ombra, niente
          // forma, solo una massa chiara. E' quello che si legge come "luci
          // che bruciano il 3d" e come bassorilievo finto. Qui il seno viene
          // spinto fuori dal centro: l'angolo resta fra 21 e 54 gradi da una
          // parte o dall'altra, quindi c'e' SEMPRE un fianco in ombra.
          const sa = Math.sin(keyPhase);
          // 26.11: ampiezza 0.95 -> 0.52 e curva piu' dolce. A 0.95 la chiave
          // attraversava mezzo cielo a raffiche e il rilievo si ribaltava di
          // colpo: "movimenti di luce grossolani". Ora e' una deriva lenta.
          // 26.11 (seconda taratura) — ARCO PIU' LARGO: 0.52 -> 0.80 rad, e il
          // minimo fuori asse sale (24 gradi invece di 15). Misurato: il
          // riferimento tiene il 42% del soggetto nella fascia scura 8-64 sRGB,
          // il marchio solo il 19% — cioe' aveva poco BUIO, non poca luce. Con
          // la chiave quasi frontale l'oggetto e' illuminato tutto e non ha un
          // lato in ombra; di striscio invece la forma si racconta. La deriva
          // resta lenta come prima: cambia l'ampiezza, non la velocita'.
          keyAngle = 0.80 * Math.sign(sa || 1) * (0.52 + 0.48 * Math.abs(sa));
          // quanto si e' spostata la luce in questo fotogramma: serve
          // all'accumulo temporale per non lasciare scie durante le raffiche
          keyMove = Math.abs(keyAngle - prevAngle) / Math.max(dt, 1e-3);
          spin = 0.46;
        }
        // la chiave sta piu' ALTA (38-50 gradi invece di 31-43): nel riferimento
        // viene dall'alto a sinistra e accende le creste rivolte in su,
        // lasciando cadere il davanti. E' l'altezza, non l'intensita', a dare
        // alla pietra il suo chiaroscuro.
        const elev = 0.62 + 0.14 * Math.sin(t * 0.084);
        const rad = Math.sqrt(Math.max(1 - elev * elev, 0.01));
        // LA LUCE SEGUE LA CAMERA (26.11): l'azimut della chiave si somma a
        // quello della vista, cosi' girando il marchio col mouse la luce
        // viaggia con lui invece di restare inchiodata al mondo — e il
        // rilievo si rivela mentre giri, che e' il punto di tutta la scena.
        // Peso 0.75, non 1: un filo di indipendenza tiene viva la deriva.
        const keyAz = keyAngle + uniforms.uCam.value.x * 0.75;
        uniforms.uKeyDir.value
          .set(Math.sin(keyAz) * rad, elev, Math.cos(keyAz) * rad)
          .normalize();

        // ------------------------------------------------- rotazione fluttuante
        // La velocita' del giro respira su due periodi incommensurabili (23s e
        // 37s): tratti lenti, tratti svelti, mai lo stesso passo due volte. Il
        // fattore e' tenuto SOPRA zero, cosi' il verso non si inverte mai —
        // un'inversione si legge come un rimbalzo meccanico.
        // Non e' piu' un GIRO, e' un'OSCILLAZIONE AMPIA. Col giro completo il
        // marchio passava di taglio — una lama verticale in cui l'otto non si
        // legge piu' — e tornava di faccia solo per pochi secondi ogni mezzo
        // minuto: un logo non puo' permetterselo. Qui si corica di 36 gradi da
        // una parte e dall'altra, cioe' resta sempre leggibile, e proprio per
        // questo puo' andare PIU' SVELTO senza disorientare.
        // La fase avanza a velocita' che respira (due periodi incommensurabili,
        // fattore sempre sopra zero: il verso non si inverte di scatto), e due
        // armoniche fuori fase fanno il resto — non torna mai sullo stesso
        // profilo due volte di fila.
        // 26.11 — RESPIRO PIU' STRETTO. L'ampiezza era 0.55+0.33 su un minimo di
        // 0.22: il fattore passava da 0.22 a 1.88, cioe' la rotazione cambiava
        // passo di OTTO VOLTE e si vedeva accelerare e rallentare. La
        // fluttuazione automatica resta — e' il respiro, non si tocca — ma
        // adesso sta fra 0.58 e 1.46: il passo non e' mai lo stesso due volte e
        // non c'e' mai uno scatto.
        const flow = still
          ? 0
          : Math.max(
              0.58,
              1 + 0.30 * Math.sin((t * 2 * Math.PI) / 23.0) +
                0.16 * Math.sin((t * 2 * Math.PI) / 37.0 + 1.1),
            );
        if (!still) cam.phase += spin * 0.34 * dt * flow;
        // SUL TELEFONO IL GIRO E' INTERO. Col dondolio il marchio oscillava
        // fra +-35 gradi: il retro non si vedeva MAI, e senza puntatore quel
        // pezzo di volume restava un segreto. Qui lo yaw cresce e basta — un
        // giro completo ogni ~45 s, con lo stesso respiro che gli fa cambiare
        // passo. La chiave segue la camera (keyAz), quindi anche di spalle il
        // marchio resta illuminato e non va in controluce.
        // ...ma NON a passo costante. A 90 gradi il marchio e' un tubo visto
        // di taglio: una stanghetta, e il disegno sparisce. Il giro indugia
        // sulle due FACCE (fronte e retro, dove la forma si legge) e
        // attraversa il profilo in fretta: 'u - 0.42*sin(2u)' sta a un sesto
        // della velocita' sulle facce e a quasi il doppio sul taglio.
        // (0.42 e' il massimo che si puo' togliere: a 0.5 la derivata va a
        // zero sulle facce e il marchio si ferma; oltre, torna indietro.)
        const uRot = cam.phase * 0.26;
        cam.yaw = coarse
          ? uRot - 0.42 * Math.sin(2 * uRot)
          : 0.40 * Math.sin(cam.phase) + 0.22 * Math.sin(cam.phase * 0.43 + 1.3);

        // Cabrata lentissima: il marchio si corica appena avanti e indietro.
        // Il valore sta dentro +-0.21 rad (12 gradi) — il logo non si capovolge
        // MAI, ne' si mette di taglio.
        const sway = still
          ? 0
          : 0.13 * Math.sin((t * 2 * Math.PI) / 19.0) +
            0.07 * Math.sin((t * 2 * Math.PI) / 11.0 + 2.3);

        // Il puntatore tiene la presa finche' c'e' qualcuno, poi LASCIA piano:
        // tre secondi di presa piena e un rilascio lungo, cosi' il gesto si
        // vede tutto e il marchio non resta mai parcheggiato storto.
        const idle = (now - mouse.last) / 1000;
        const hold = idle < 3.0 ? 1 : Math.exp(-(idle - 3.0) / 2.6);
        // inseguimento a costante di tempo, non a frazione per fotogramma:
        // 0.17s e' svelto abbastanza da sembrare diretto e morbido abbastanza
        // da non scattare
        // 0.17s -> 0.34s: a 0.17 il solido INSEGUIVA il puntatore quasi
        // istantaneamente e ogni sbalzo della mano diventava uno strappo del
        // marchio. Raddoppiata la costante di tempo, il gesto si legge ancora
        // tutto ma arriva filtrato: la mano suggerisce, il solido asseconda.
        const k = 1 - Math.exp(-dt / 0.34);
        target.x += (mouse.x * hold - target.x) * k;
        target.y += (mouse.y * hold - target.y) * k;

        const wantYaw = cam.yaw + target.x;
        const g2 = 1 - Math.exp(-dt / 0.30);
        uniforms.uCam.value.x += (wantYaw - uniforms.uCam.value.x) * g2;
        uniforms.uCam.value.y += (0.02 + sway + target.y - uniforms.uCam.value.y) * g2;

        // -------------------------------------------- inclinazione dell'asse
        // OGNI TANTO l'asse del giro si corica: due raffiche rare (periodi 43s
        // e 67s alzati a potenza alta = finestre strette e lontane) lo portano
        // fuori dalla verticale e poi lo lasciano tornare. La forma non si
        // deforma e l'angolo resta sotto i 10 gradi: il marchio non si
        // capovolge mai, fa la nutazione di una trottola.
        if (!still) {
          const g1 = Math.pow(0.5 + 0.5 * Math.sin((t * 2 * Math.PI) / 43.0), 7);
          const g2 = Math.pow(0.5 + 0.5 * Math.sin((t * 2 * Math.PI) / 67.0 + 2.2), 9);
          uniforms.uSkew.value.set(
            0.13 * g1 * Math.sin(t * 0.21),   // rollio, radianti (max ~7.5 gradi)
            0.085 * g2 * Math.sin(t * 0.14 + 1.4),
          );
        }

        // respiro del morph: cicli lentissimi che gonfiano e sgonfiano appena
        if (!still) {
          // RESPIRO DEL MORPH. Prima erano due battiti sovrapposti (41s e 67s):
          // la loro somma raggiunge gli estremi solo quando vanno in fase, cioe'
          // quasi mai — il passaggio non si vedeva. Ora e' un ciclo solo, con
          // una forma che SOSTA sul volume pieno e ogni tanto si sgonfia fino
          // alla lastra, poi risale. La potenza 1.8 e' quella che fa la sosta:
          // k sta vicino a 0 per la maggior parte del giro.
          // 26.11: PIU' VELOCE e piu' articolato. Il ciclo scende da 29s a
          // 17s, la sosta sul volume pieno si accorcia (potenza 1.8 -> 1.35)
          // e una seconda onda incommensurabile (11.3s, ampiezza 0.1) fa
          // respirare la forma anche mentre e' piena: il passaggio
          // lastra->cuscino si legge sempre, senza diventare un loop.
          // IL MARCHIO NON TORNA PIU' LASTRA (26.11).
          // Il respiro scendeva fino a m=0.05, cioe' all'estrusione piatta del
          // profilo: un ritaglio con la parete a 90 gradi, che e' il tell
          // esatto del logo-3d-da-quattro-soldi — e per mezzo minuto ogni
          // ciclo il marchio era quello. Nel riferimento l'oggetto e' SEMPRE
          // un corpo rotolato: non esiste un fotogramma in cui sia una piastra.
          //
          // Il respiro resta, ma vive tutto dentro il volume: la sagoma si
          // gonfia e si sgonfia appena (0.80-1.00), quindi le cuspidi si
          // arrotondano e i fori respirano senza che la sezione si appiattisca
          // mai. La seconda onda incommensurabile fa il resto.
          const k = 0.5 - 0.5 * Math.cos((t * 2 * Math.PI) / 17.0);
          const m =
            1.0 -
            0.16 * Math.pow(k, 1.35) -
            0.04 * (0.5 - 0.5 * Math.cos((t * 2 * Math.PI) / 11.3));
          uniforms.uMorph.value = Math.max(0.78, Math.min(1, m));

          // ---- IL RESPIRO PER REGIONI -----------------------------------
          // Il morph globale qui sopra resta la base; su di lui ogni zona
          // mette il PROPRIO scarto, col proprio periodo. I periodi vengono
          // dalle semiaste misurate sulla SDF (f ~ c/L): punte 4.0s, fianchi
          // 9.5s, sella 13.2s, pupille 19.5s. Nessuno dei quattro e' multiplo
          // di un altro, quindi la figura non si ripete mai uguale.
          // L'ampiezza e' la cedevolezza: la parte sottile si muove di piu',
          // la massa quasi niente. Sta stretta (+-0.085 fra le regioni)
          // perche' oltre quello il campo di distanza non e' piu' abbastanza
          // esatto e la marcia stampa gradini (vedi `safe` in mapSolid).
          const mBase = uniforms.uMorph.value;
          const wob = (per, ph, amp) =>
            amp * Math.sin((t * 2 * Math.PI) / per + ph);
          const rm = uniforms.uRegM.value;
          rm.set(
            Math.min(1, mBase + wob(13.2, 0.0, 0.030)),   // sella: pesante
            Math.min(1, mBase + wob(4.0, 1.9, 0.085)),    // apici: nervosi
            Math.min(1, mBase + wob(9.5, 3.3, 0.052)),    // fianchi
            Math.min(1, mBase + wob(19.5, 5.1, 0.021)),   // pupille: lente
          );
          // Quanto si innalza la crosta, zona per zona. Il valore medio resta
          // attorno a 1 (i fianchi sono quasi tutta l'area): si ridistribuisce
          // il rilievo, non se ne aggiunge — altrimenti l'ampiezza complessiva
          // sfonda il budget di marcia e tornano le lamelle.
          // Il respiro del rilievo ha periodi SUOI, scartati da quelli del
          // morph: se una zona si gonfiasse e si incrostasse sullo stesso
          // tempo, le due cose leggerebbero come un'unica pulsazione.
          const rr = uniforms.uRegR.value;
          rr.set(
            1.34 + wob(23.3, 0.7, 0.16),   // sella: la massa accumula
            0.52 + wob(7.7, 2.4, 0.10),    // apici: l'asta e' un filo
            1.0 + wob(15.1, 4.6, 0.13),    // fianchi: il riferimento
            0.74 + wob(29.9, 1.2, 0.09),   // pupille: consumate
          );
          // IL GESTO SOLLEVA LA CROSTA (03.12): dove passa la mano, la
          // materia si estrude — l'energia del gesto si scarica sulla
          // REGIONE verso cui punta il puntatore (le regioni sono coppie
          // simmetriche: si sceglie per tipo, non per punto) e decade in
          // un secondo scarso. Tetto 0.38 per non sfondare il budget di
          // marcia (oltre tornano le lamelle).
          gest.v *= Math.exp(-dt / 0.9);
          // il gesto accende l'eccitazione del raymarcher (uDrag) e fa
          // vivere le impronte: inviluppo sin(eta*PI) — montano, colano
          // (la "colata" sta nella SDF), si riassorbono
          uniforms.uDrag.value = Math.min(1, gest.v * 0.8);
          {
            const nowMs = performance.now();
            let n = 0;
            for (let i = sculpt.length - 1; i >= 0; i--) {
              if ((nowMs - sculpt[i].born) / sculpt[i].life >= 1) sculpt.splice(i, 1);
            }
            for (let i = 0; i < sculpt.length && n < MAX_SCULPT; i++, n++) {
              const sc = sculpt[i];
              const eta = (nowMs - sc.born) / sc.life;
              uniforms.uSculptP.value[n].copy(sc.p);
              uniforms.uSculptR.value[n] = sc.r;
              uniforms.uSculptA.value[n] = Math.sin(eta * Math.PI) * 0.72;
            }
            uniforms.uSculptN.value = n;
          }
          if (gest.v > 0.01) {
            const ax = Math.abs(gest.nx);
            const ay = Math.abs(gest.ny);
            const wS = Math.max(0, 1 - Math.hypot(ax, ay) * 1.6);
            const wA = Math.min(1, Math.max(0, ay * 1.4 - 0.15));
            const wF = Math.min(1, Math.max(0, ax * 1.5 - 0.1));
            const wP = Math.max(0, 1 - ax * 2.2) * Math.min(1, Math.max(0, ay * 2.0));
            const g = Math.min(0.38, gest.v * 0.3);
            rr.x += g * wS;
            rr.y += g * wA;
            rr.z += g * wF;
            rr.w += g * wP;
          }
          // uDepth e' il mezzo-spessore della MODALITA' PIATTA, che ormai non
          // si raggiunge piu': resta agganciato al tubo cosi' che il filo di
          // mescolanza residuo non assottigli la sezione tonda appena fatta.
          uniforms.uDepth.value = uniforms.uFat.value;
        }

        // il contour affiora da solo, NON sempre: finestra stretta su periodo
        // lungo, e si ferma a meta' strada cosi' si vede INSIEME alla pietra.
        // Spento in fascia bassa: e' un secondo giro di marcia.
        let auto = 0;
        if (contourRef.current && !low && !still) {
          const per = 47.0;
          const win = 6.5;
          const ph = ((t % per) + per) % per;
          if (ph < win) auto = Math.pow(Math.sin((ph / win) * Math.PI), 2) * 0.45;
        }
        uniforms.uContour.value = auto;

        // ------------------------------------------------- la lampada della scena
        // L'entita' di luce del fondo non e' un'altra scena: quando passa
        // vicino al marchio lo ACCENDE davvero, dalla parte da cui arriva.
        // La componente verso la camera e' tenuta bassa (0.34) perche' la
        // lampada sta NEL campo, dietro: lavora di striscio e disegna i bordi
        // invece di schiarire le facce come farebbe un faretto frontale.
        {
          // IL MARCHIO INSEGUE LA LAMPADA, NON LA COPIA (01.12).
          // Nel fondo l'entita' di luce viene CALCIATA dai flash della dream
          // mode (una molla con kick: li' lo scatto e' voluto, e' un lampo).
          // Qui la sua posizione e la sua intensita' venivano assegnate di
          // peso a ogni fotogramma, quindi ogni lampo diventava uno STRAPPO
          // di luce sulla pietra — e il ramo di spegnimento portava
          // l'intensita' a zero di colpo. Una lampada che si sposta in una
          // stanza non teletrasporta: la pietra la segue con un ritardo suo,
          // 0.55 s sulla direzione e 0.3 s sull'intensita'. Il fondo continua
          // a lampeggiare, il solido ne riceve il passaggio invece dello
          // scatto.
          const L = lampRef.current?.();
          const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
          let tx = lampSm.x;
          let ty = lampSm.y;
          let ti = 0;
          let tiRaw = 0;
          if (L && L.i > 0.001) {
            tx = (L.x - center.x) * aspect;
            ty = center.y - L.y;
            // cade con la distanza: accende quando PASSA, non in permanenza
            const d2 = tx * tx + ty * ty;
            ti = L.i * Math.exp(-d2 * 1.4) * 1.6;
            // ...ma la DIREZIONE della chiave deve sentire la lampada anche
            // da lontano (senza falloff): e' il peso dell'inclinazione sotto
            tiRaw = L.i;
            if (L.col) uniforms.uLampCol.value.setRGB(L.col[0], L.col[1], L.col[2]);
          }
          if (rawLamp) {
            // ?lampraw = il comportamento di prima, senza filtro: serve a
            // misurare quanto dello sfarfallio sul solido veniva dai calci
            // della dream mode invece che dalla forma che ruota
            lampSm.x = tx; lampSm.y = ty; lampSm.i = ti; lampSm.seen = true;
          } else if (!lampSm.seen) {
            lampSm.x = tx; lampSm.y = ty; lampSm.i = ti; lampSm.seen = true;
          } else {
            const kd = 1 - Math.exp(-dt / 0.55);
            const ki = 1 - Math.exp(-dt / 0.30);
            lampSm.x += (tx - lampSm.x) * kd;
            lampSm.y += (ty - lampSm.y) * kd;
            lampSm.i += (ti - lampSm.i) * ki;
          }
          lampSm.ir = (lampSm.ir ?? 0) + (tiRaw - (lampSm.ir ?? 0)) * (1 - Math.exp(-dt / 0.55));
          uniforms.uLampDir.value.set(lampSm.x, lampSm.y, 0.34).normalize();
          uniforms.uLampI.value = lampSm.i;

          // LA CHIAVE SI INCLINA VERSO LA LAMPADA (03.12): quando il campo
          // si accende da una parte, la pietra deve ricevere luce da quella
          // parte — con la chiave fissa a sinistra e il fondo chiaro a
          // destra, fondo e marchio tornavano due scene sovrapposte (il
          // "rotto"). Peso dall'intensita' della lampada SENZA falloff di
          // distanza (una luce lontana orienta comunque), mai oltre meta':
          // il chiaroscuro alto-a-sinistra di base resta il carattere.
          const lw = Math.min(0.5, (lampSm.ir ?? 0) * 0.9);
          if (lw > 0.003) {
            lampKeyTmp.set(lampSm.x, Math.max(lampSm.y, -0.15) + 0.25, 0.55).normalize();
            uniforms.uKeyDir.value.lerp(lampKeyTmp, lw).normalize();
          }
        }

        {
          const c = uniforms.uCam.value;
          const s = uniforms.uSkew.value;
          solidMove =
            (Math.abs(c.x - prev.yaw) +
              Math.abs(c.y - prev.pitch) +
              Math.abs(s.x - prev.sx) +
              Math.abs(s.y - prev.sy)) /
            Math.max(dt, 1e-3);
          prev.yaw = c.x; prev.pitch = c.y; prev.sx = s.x; prev.sy = s.y;
        }

        // --- passata 1: il marchio, con il raggio spostato ---
        const j = HALTON[accFrames % HALTON.length];
        uniforms.uJitter.value.set(j[0] - 0.5, j[1] - 0.5);
        renderer.setRenderTarget(rtCur);
        renderer.clear();
        renderer.render(scene, camera);

        // --- passata 2: media con lo storico ---
        // Il peso cala finche' l'accumulo non e' a regime (cosi' il primo
        // fotogramma non resta sporco), poi si ferma a 0.3: abbastanza alto da
        // seguire la rotazione senza scie, abbastanza basso da levigare.
        accFrames++;
        blendMat.uniforms.uCurrent.value = rtCur.texture;
        blendMat.uniforms.uHistory.value = rtOld.texture;
        // Peso dell'accumulo. Fisso a 0.3 lasciava una SCIA quando la chiave
        // fa una raffica: la media inseguiva un riflesso che si era gia'
        // spostato, e si leggeva come un guizzo di luce sbagliato. Qui il peso
        // sale con la velocita' della luce: ferma leviga, veloce si fida del
        // fotogramma corrente. (E' il sostituto povero della riproiezione:
        // non abbiamo vettori di moto, ma sappiamo quanto corre la luce.)
        const settle = accFrames <= 1 ? 1 : Math.max(0.3, 1 / accFrames);
        // 26.11 — ERA QUI LA GROSSOLANITA' DEL MOVIMENTO. I coefficienti
        // (1.8 sul moto del solido) portavano il peso a 1 appena il marchio
        // girava: cioe' in movimento si tornava a UN campione per pixel, e la
        // pietra si metteva a brulicare di grana per poi ricomporsi da ferma.
        // Non era la rotazione a essere brusca, era l'immagine a cambiare
        // qualita' mentre ruotava. Dimezzati, lo storico regge anche in moto: in
        // cambio resta un velo di mosso, che su un oggetto fotografato e'
        // esattamente quello che ci si aspetta.
        blendMat.uniforms.uBlend.value = Math.min(
          1,
          settle + keyMove * 0.35 + solidMove * 0.85,
        );
        fsQuad.material = blendMat;
        renderer.setRenderTarget(rtAcc);
        renderer.clear();
        renderer.render(fsScene, camera);

        // --- passata 3: a schermo ---
        copyMat.uniforms.uTex.value = rtAcc.texture;
        fsQuad.material = copyMat;
        renderer.setRenderTarget(null);
        renderer.render(fsScene, camera);

        // lo storico di domani e' l'accumulo di oggi
        const swap = rtOld; rtOld = rtAcc; rtAcc = swap;

        if (!ready && uniforms.uHasGlyph.value === 1) {
          ready = true;
          host.classList.add("is-ready");
        }
      }
      frame();

      // --------------------------------------------------------------- api
      if (apiRef) {
        apiRef.current = { setMark: applyMark };
      }

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        if (!coarse) window.removeEventListener("pointermove", onMove);
        window.removeEventListener("touchend", armTilt);
        window.removeEventListener("deviceorientation", onTilt);
        if (apiRef) apiRef.current = null;
        uniforms.uGlyph.value?.dispose();
        rtCur.dispose(); rtAcc.dispose(); rtOld.dispose();
        blendMat.dispose(); copyMat.dispose();
        fsQuad.geometry.dispose();
        quad.geometry.dispose();
        material.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, [apiRef]);

  return <div ref={hostRef} className={`mark-solid ${className}`} />;
}
