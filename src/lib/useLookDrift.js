"use client";

// ---------------------------------------------------------------------------
//  La deriva dei look (il metodo A|V) come hook riusabile: gli archetipi
//  sono TONI SCURI TERROSI CEMENTICI (una sola famiglia, mai una hue nuova,
//  accento mai rosso) e il sistema morfa DA SOLO col tween smootherstep —
//  campo, pittura e materia del monolite insieme. La rotella e il gesto del
//  mouse non scelgono niente: alzano o abbassano l'INTENSITA' (morph piu'
//  corti, soste piu' brevi). Il drag e' la camera in mano (M28): il campo
//  dietro slitta col giro, il monolite resta fermo; doppio click reset.
// ---------------------------------------------------------------------------

import { useEffect, useRef } from "react";

// NB mark: dal 25.11 il monolite e' MarkSolid (raymarcher SDF della
// sessione gemella): normalScale = PROFONDITA' del rilievo della crosta
// (0..2.2), displace = QUANTA crosta/erosione del campo (0..1), roughness
// ignorata (la pietra non e' mai lucida), env cap 0.18 dentro al componente.
// fat = SEMIASTA AL FIANCO del glifo: la banda utile e' STRETTA, [0.052,
// 0.066] (misure sulla SDF bakeata, 26.11) — fuori di li' il tubo non ha piu'
// sezione tonda e diventa un nastro col fianco piatto. round = k smooth-min.
// MATERIALE GESSO/POMICE (brief 26.11): albedo BIANCO-GRIGIO UNIFORME
// (~0.84 su tutti i look). Lo scuro viene SOLO da occlusione e ombre, mai
// dipinto sull'albedo: e' quello che rende il riferimento una scultura
// invece di una pietra sporca. I look si distinguono per tinta delle luci,
// quantita' di crosta e rilievo.
// (storico) REGIME RAYMARCHER: albedo dei mark ~x2.2 dei
// valori LogoExtrude (stage.js e' tarato su albedo ~0.9) e chiavi ~1.3-1.65.
// Albedo e chiave si MOLTIPLICANO: mai compensare l'uno con l'altra.
// Il cremisi entra SOLO da keyColor/rim, mai dall'albedo.
// uMorph (lastra->cuscino) NON e' nei look: respira da solo nel componente.
export const LOOKS = [
  // 03.12, richiesta Marco: i grigi restano grigi ma il tono scende di
  // temperatura — un velo d'azzurro nei mezzi e nelle luci (B > G > R di
  // poco, mai un blu dichiarato), e il caldo di terra/ossa dimezzato
  { id: "cemento",
    stops: [
      [0.048, 0.05, 0.058],
      [0.172, 0.181, 0.2],
      [0.405, 0.425, 0.46],
      [0.755, 0.78, 0.82],
    ],
    exposure: 1.2,
    pigment: { amount: 0.88, colour: 0.9, impasto: 0.5, exposure: 1.3 },
    paint: { on: 1, amount: 0.75, current: 0.4, bleed: 0.6, memory: 0.4, glow: 0.08, accent: 0.55, rate: 1 },
    mark: { color: [0.84, 0.835, 0.825], roughness: 1, normalScale: 0.9, env: 0.13, displace: 0.35, fat: 0.060, round: 0.03,
      keyColor: [1, 0.965, 0.91], keyIntensity: 1.5, rimIntensity: 0.8 } },
  { id: "terra",
    stops: [
      [0.048, 0.042, 0.038],
      [0.152, 0.138, 0.126],
      [0.34, 0.315, 0.295],
      [0.64, 0.615, 0.59],
    ],
    exposure: 1.15,
    pigment: { amount: 0.92, colour: 1, impasto: 0.6, exposure: 1.25 },
    paint: { on: 1, amount: 0.8, current: 0.3, bleed: 0.68, memory: 0.5, glow: 0.07, accent: 0.6, rate: 0.8 },
    mark: { color: [0.845, 0.83, 0.81], roughness: 1, normalScale: 1.1, env: 0.12, displace: 0.55, fat: 0.063, round: 0.045,
      keyColor: [1, 0.95, 0.88], keyIntensity: 1.3, rimIntensity: 0.7 } },
  { id: "ombra",
    stops: [
      [0.027, 0.027, 0.03],
      [0.082, 0.086, 0.094],
      [0.185, 0.194, 0.208],
      [0.39, 0.402, 0.425],
    ],
    exposure: 1.0,
    pigment: { amount: 0.95, colour: 1, impasto: 0.55, exposure: 1.1 },
    paint: { on: 1, amount: 0.7, current: 0.24, bleed: 0.74, memory: 0.6, glow: 0.04, accent: 0.5, rate: 0.65 },
    mark: { color: [0.82, 0.815, 0.805], roughness: 1, normalScale: 1.6, env: 0.14, displace: 0.72, fat: 0.066, round: 0.065,
      keyColor: [0.92, 0.9, 0.87], keyIntensity: 1.45, rimIntensity: 0.95 } },
  { id: "ossa",
    stops: [
      [0.064, 0.065, 0.064],
      [0.226, 0.231, 0.228],
      [0.51, 0.52, 0.515],
      [0.845, 0.855, 0.845],
    ],
    exposure: 1.3,
    pigment: { amount: 0.82, colour: 0.85, impasto: 0.4, exposure: 1.45 },
    paint: { on: 1, amount: 0.6, current: 0.3, bleed: 0.72, memory: 0.32, glow: 0.09, accent: 0.45, rate: 0.8 },
    mark: { color: [0.86, 0.855, 0.845], roughness: 1, normalScale: 0.6, env: 0.16, displace: 0.2, fat: 0.054, round: 0.016,
      keyColor: [1, 0.975, 0.935], keyIntensity: 1.65, rimIntensity: 0.85 } },
  // SANGUIS, LA VIA DI MEZZO (01.12). Nella deriva non passava mai il
  // cremisi: le fermate di CONFIG.pigment (quelle vere dello strumento)
  // venivano sostituite dai cinque terrosi al primo fotogramma, e il look da
  // cui viene tutto il lavoro non si vedeva piu'. Qui torna, ma SMORZATO al
  // 45% della saturazione originale: i mezzi restano terra bruciata invece di
  // sangue acceso, e il fondo non diventa un altro sito. Nella rotazione e'
  // uno su sei, quindi passa e se ne va — il cremisi si vede arrivare, non
  // si installa. (Regola di sempre: G e B restano vicini nei mezzi, mai
  // arancio; il colore entra dal VALORE, mai canale per canale.)
  { id: "sanguis",
    stops: [
      [0.062, 0.044, 0.045],
      [0.255, 0.125, 0.122],
      [0.55, 0.275, 0.258],
      [0.84, 0.6, 0.55],
    ],
    exposure: 1.18,
    pigment: { amount: 0.9, colour: 1, impasto: 0.58, exposure: 1.3 },
    paint: { on: 1, amount: 0.84, current: 0.42, bleed: 0.64, memory: 0.46, glow: 0.1, accent: 0.7, rate: 1.05 },
    mark: { color: [0.84, 0.832, 0.822], roughness: 1, normalScale: 1.2, env: 0.13, displace: 0.5, fat: 0.061, round: 0.04,
      keyColor: [1, 0.94, 0.9], keyIntensity: 1.42, rimIntensity: 0.9 } },
  // polvere: la pittura va OFF sfumando ai valori di spegnimento dentro il
  // morph (l'OFFV di A|V), mai di scatto
  { id: "polvere",
    stops: [
      [0.052, 0.054, 0.059],
      [0.176, 0.184, 0.198],
      [0.39, 0.408, 0.435],
      [0.68, 0.707, 0.745],
    ],
    exposure: 1.12,
    pigment: { amount: 0.85, colour: 0.9, impasto: 0.45, exposure: 1.3 },
    paint: { on: 0 },
    mark: { color: [0.835, 0.828, 0.818], roughness: 1, normalScale: 1.0, env: 0.14, displace: 0.6, fat: 0.057, round: 0.035,
      keyColor: [0.97, 0.95, 0.92], keyIntensity: 1.4, rimIntensity: 0.75 } },
];

// ---- IL VELO RESPIRA ------------------------------------------------------
// Il nero dietro al marchio era una costante, e una costante davanti a una
// simulazione viva e' una tenda: Sanguis lavorava e non arrivava a schermo.
// Qui il velo diventa parte della REGIA, con lo stesso orologio di tutto il
// resto invece di un'animazione per conto suo:
//   - RESPIRO: un seno lento di 21s, l'orologio della dream mode. In sosta il
//     buio non sta mai fermo, va e torna di poco.
//   - IL MORPH APRE: quando la materia cambia archetipo il velo si RITIRA
//     (campana sul tween, massimo a meta' passaggio) e poi si richiude. Il
//     momento in cui c'e' piu' da vedere e' quello in cui si vede di piu'.
//   - IL GESTO: l'intensita' sopra il riposo apre ancora un po', come gia'
//     accorcia morph e soste.
// Le leve sono scelte per costare NIENTE: transform e opacity stanno sul
// compositor. Il blur no — un backdrop-filter si ricalcola a ogni valore
// nuovo — quindi viaggia QUANTIZZATO a mezzo pixel e sta fermo su coarse.
const VEIL_BREATH = 21000;
const VEIL_BLUR_MAX = 7; // il fuoco chiuso: lo stesso di prima
const VEIL_BLUR_MIN = 3.2; // aperto: il fondo torna a fuoco mentre si scopre
const smooth = (x) => x * x * (3 - 2 * x);

const PAINT_KEYS = ["amount", "current", "bleed", "memory", "glow", "accent", "rate"];
const PIG_KEYS = ["amount", "colour", "impasto", "exposure"];
const MARK_NUM = ["roughness", "normalScale", "env", "keyIntensity", "rimIntensity", "displace", "fat", "round"];
const IDLE = 0.25;
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * cfg: l'oggetto config VIVO dell'engine (lo stesso passato al costruttore).
 * engineRef: ref alla BackgroundEngine (per refreshLook).
 * markApiRef: ref all'api di LogoExtrude (setMark), opzionale.
 * enabledRef: ref booleana — la deriva e la rotella agiscono solo se true
 *   (in home: solo nella scena di apertura, la ∞ usa lo scroll per il path).
 * bgElRef: ref all'elemento da traslare per la parallasse della camera.
 * onLook: callback (id, index) quando parte un morph.
 */
export function useLookDrift({ cfg, engineRef, markApiRef, enabledRef, bgElRef, markElRef, onLook }) {
  const tw = useRef(null);
  const markCur = useRef(null);
  const cam = useRef({ yaw: 0, pitch: 0, ty: 0, tp: 0, drag: null });
  const inten = useRef({ v: IDLE, t: IDLE, stir: 0 });
  const flight = useRef(null); // volo d'uscita: {t0, d, cb, fired}
  const nextAt = useRef(0);
  const curRef = useRef(0);
  const cbRef = useRef(onLook);
  cbRef.current = onLook;
  const apiRefInternal = useRef({ flyOut: (cb) => cb?.() });

  useEffect(() => {
    if (!cfg) return;
    // si parte dal primo archetipo: la config dell'engine viene portata li'
    markCur.current = structuredClone(LOOKS[0].mark);
    cfg.exposure = LOOKS[0].exposure;
    Object.assign(cfg.pigment, LOOKS[0].pigment);
    cfg.pigment.stops = LOOKS[0].stops.map((s) => [...s]);
    for (const k of PAINT_KEYS) cfg.paint[k] = LOOKS[0].paint[k];
    nextAt.current = performance.now() + 5000;
    // l'engine potrebbe non esserci ancora: il primo tick lo riallinea
    const t0 = setTimeout(() => engineRef.current?.refreshLook?.(), 50);

    const launch = (i, dur) => {
      if (i < 0 || i >= LOOKS.length) return;
      const look = LOOKS[i];
      const from = {
        stops: cfg.pigment.stops.map((s) => [...s]),
        pig: Object.fromEntries(PIG_KEYS.map((k) => [k, cfg.pigment[k]])),
        exposure: cfg.exposure,
        paint: Object.fromEntries(PAINT_KEYS.map((k) => [k, cfg.paint[k]])),
        mark: structuredClone(markCur.current),
      };
      const to = {
        stops: look.stops.map((s) => [...s]),
        pig: { ...look.pigment },
        exposure: look.exposure,
        paint: look.paint.on
          ? Object.fromEntries(PAINT_KEYS.map((k) => [k, look.paint[k]]))
          : { ...from.paint, amount: 0, glow: 0 },
        mark: structuredClone(look.mark),
      };
      tw.current = { from, to, t0: performance.now(), d: dur };
      curRef.current = i;
      cbRef.current?.(look.id, i);
    };

    let raf = 0;
    let last = performance.now();
    // a mano ferma il velo non respira: resta a meta' corsa, cosi' il
    // fermo-immagine non e' ne' la tenda di prima ne' il quadro spalancato
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const coarse = matchMedia("(pointer: coarse)").matches;
    let veilBlur = -1;
    // l'accento del look corrente, tenuto PULITO: il gesto lo moltiplica a
    // ogni fotogramma e senza una copia il guadagno si accumulerebbe
    let cleanAcc = LOOKS[0].paint.accent;
    if (still) markElRef?.current?.style.setProperty("--veil-k", "0.3");
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.004, (now - last) / 1000));
      last = now;
      const on = !enabledRef || enabledRef.current;

      const nn = inten.current;
      nn.t += (IDLE - nn.t) * Math.min(dt / 40, 1);
      nn.v += (nn.t - nn.v) * Math.min(dt / 0.6, 1);
      nn.stir *= Math.exp(-dt / 1.2);
      const eff = Math.max(0, Math.min(1, nn.v + nn.stir));
      // quanto la mano sta sopra il riposo: 0 ferma, 1 gesto pieno
      const stirred = Math.max(0, eff - IDLE) / (1 - IDLE);

      if (on && !tw.current && now >= nextAt.current) {
        // SANGUIS PESCA DOPPIO. Fra sei archetipi, cinque dei quali
        // cementizi, il cremisi sarebbe passato una volta ogni sei: si vede
        // una volta ogni paio di minuti, cioe' quasi mai. Col peso doppio
        // torna circa ogni tre passaggi — abbastanza da essere il carattere
        // del fondo, non abbastanza da diventarne il colore.
        let n = curRef.current;
        const SANGUIS = LOOKS.findIndex((l) => l.id === "sanguis");
        while (n === curRef.current) {
          n = Math.floor(Math.random() * (LOOKS.length + 1));
          if (n === LOOKS.length) n = SANGUIS;
        }
        // PIU' TEMPO IN PASSAGGIO CHE IN SOSTA (01.12). Prima il campo stava
        // fermo 9s e morfava 13s: quasi meta' del tempo era un quadro immobile,
        // e di una materia che si rimodella si vedeva poco. Ora il morph e' la
        // condizione normale e la sosta e' una pausa fra due.
        launch(n, lerp(17000, 2600, eff));
      }

      const t = tw.current;
      let tweenE = -1; // dove sta il passaggio fra archetipi: lo legge il velo
      if (t) {
        const k = Math.min(1, (now - t.t0) / t.d);
        const e = k * k * k * (k * (6 * k - 15) + 10); // smootherstep, come A|V
        tweenE = e;
        for (let i = 0; i < 4; i++)
          for (let j = 0; j < 3; j++)
            cfg.pigment.stops[i][j] =
              t.from.stops[i][j] + (t.to.stops[i][j] - t.from.stops[i][j]) * e;
        for (const kk of PIG_KEYS)
          cfg.pigment[kk] = t.from.pig[kk] + (t.to.pig[kk] - t.from.pig[kk]) * e;
        cfg.exposure = t.from.exposure + (t.to.exposure - t.from.exposure) * e;
        for (const kk of PAINT_KEYS)
          cfg.paint[kk] = t.from.paint[kk] + (t.to.paint[kk] - t.from.paint[kk]) * e;
        cleanAcc = cfg.paint.accent; // il valore del look, prima del gesto
        engineRef.current?.refreshLook?.();
        const m = markCur.current;
        for (const kk of MARK_NUM)
          m[kk] = t.from.mark[kk] + (t.to.mark[kk] - t.from.mark[kk]) * e;
        for (let j = 0; j < 3; j++) {
          m.color[j] = t.from.mark.color[j] + (t.to.mark.color[j] - t.from.mark.color[j]) * e;
          m.keyColor[j] =
            t.from.mark.keyColor[j] + (t.to.mark.keyColor[j] - t.from.mark.keyColor[j]) * e;
        }
        markApiRef?.current?.setMark?.(m);
        if (k >= 1) {
          tw.current = null;
          nextAt.current = now + lerp(4000, 600, eff);
        }
      }

      // LA MANO TIRA FUORI IL CREMISI. `accent` e' la probabilita' che una
      // pennellata esca con la fermata SATURA della rampa invece che con una
      // delle tre spente, e paint.js la rilegge a ogni tratto che nasce: col
      // gesto sale, quindi dove passa la mano la pittura si accende e poi,
      // quando la mano si ferma, torna da sola al valore del look. Non e' un
      // colore in piu' — e' lo stesso pigmento, chiamato piu' spesso.
      cfg.paint.accent = Math.min(1, cleanAcc * (1 + 0.8 * stirred));

      const c = cam.current;
      const g = 1 - Math.exp(-dt / 0.22);
      c.yaw += (c.ty - c.yaw) * g;
      c.pitch += (c.tp - c.pitch) * g;

      // ---- il VOLO D'USCITA (cambio pagina): un viaggio di camera vero,
      // non una tendina — lo yaw corre, la camera avanza, ogni layer slitta
      // con la sua profondita' (il campo dietro COL giro, il monolite
      // davanti CONTRO e incontro alla lente), la luce cala solo in coda
      let yaw = c.yaw;
      let pitch = c.pitch;
      let zoom = 1;
      let dim = 1;
      let markZoom = 1;
      let markFade = null;
      const fl = flight.current;
      if (fl) {
        const ft = Math.min(1, (now - fl.t0) / fl.d);
        const e = ft * ft * (3 - 2 * ft);
        yaw += 1.35 * e;
        pitch += 0.16 * e;
        zoom = 1 + 0.62 * e;
        const tail = Math.min(1, Math.max(0, (ft - 0.45) / 0.55));
        dim = 1 - 0.55 * tail * tail;
        markZoom = 1 + 1.15 * e;
        const fadeT = Math.min(1, Math.max(0, (ft - 0.55) / 0.4));
        markFade = 1 - fadeT * fadeT * (3 - 2 * fadeT);
        if (ft >= 1 && !fl.fired) {
          fl.fired = true;
          fl.cb?.();
        }
      }

      const el = bgElRef?.current;
      if (el) {
        const z = 0.5;
        const x = Math.sin(yaw) * 0.085 * z * window.innerWidth;
        const y = -Math.sin(pitch) * 0.085 * z * window.innerHeight;
        el.style.transform = `scale(${(1.1 * zoom).toFixed(4)}) translate3d(${x}px, ${y}px, 0)`;
        el.style.filter = dim < 0.999 ? `brightness(${dim.toFixed(3)})` : "";
      }
      // il monolite sta DAVANTI al piano di messa a fuoco (z negativa):
      // in ogni momento — drag compreso — si muove contro il giro, ed e'
      // questo che fa leggere la home come un ambiente e non un collage
      const mk = markElRef?.current;
      if (mk) {
        const zm = -0.24;
        const mx = Math.sin(yaw) * 0.085 * zm * window.innerWidth;
        const my = -Math.sin(pitch) * 0.085 * zm * window.innerHeight;
        mk.style.transform =
          `translate(-50%, -50%) translate3d(${mx}px, ${my}px, 0) scale(${markZoom.toFixed(4)})`;
        mk.style.opacity = markFade === null ? "" : String(Math.max(0, markFade).toFixed(3));
      }

      // ---- il velo: respiro + campana del morph + gesto -------------------
      if (!still) {
        const breath = 0.5 - 0.5 * Math.cos((now / VEIL_BREATH) * Math.PI * 2);
        // campana: zero agli estremi del passaggio, piena a meta'
        const bell = tweenE < 0 ? 0 : smooth(4 * tweenE * (1 - tweenE));
        const k = Math.max(0, Math.min(1,
          0.10 + 0.28 * breath + 0.55 * bell + 0.30 * stirred));
        if (mk) mk.style.setProperty("--veil-k", k.toFixed(3));
        // il fuoco si apre col buio, ma a scatti di mezzo pixel: ogni valore
        // nuovo e' un backdrop-filter ricalcolato su tutto lo schermo
        if (el && !coarse) {
          const b = VEIL_BLUR_MAX - (VEIL_BLUR_MAX - VEIL_BLUR_MIN) * k;
          // un quarto di pixel: su 7 e' il 3% per scatto, sotto la soglia a
          // cui l'occhio legge un gradino invece di una messa a fuoco
          const q = Math.round(b * 4) / 4;
          if (q !== veilBlur) {
            veilBlur = q;
            el.style.setProperty("--veil-blur", `${q}px`);
          }
        }
      }
    };
    raf = requestAnimationFrame(loop);

    const c = cam.current;
    const down = (e) => {
      if (e.button !== 0 || !(!enabledRef || enabledRef.current)) return;
      if (e.target.closest("a, button, .view-switch, .site-nav, .site-header")) return;
      c.drag = { x: e.clientX, y: e.clientY, ty: c.ty, tp: c.tp, id: e.pointerId };
      // la cattura garantisce il rilascio anche se il puntatore esce dal
      // riquadro: senza, il drag restava attaccato
      try { e.target.setPointerCapture?.(e.pointerId); } catch {}
    };
    let lastMove = 0;
    const move = (e) => {
      const now2 = performance.now();
      if (lastMove) {
        const mdt = Math.max(8, now2 - lastMove) / 1000;
        const spd = Math.hypot(e.movementX || 0, e.movementY || 0) / mdt;
        inten.current.stir = Math.min(
          0.45,
          inten.current.stir + (spd / Math.max(1, window.innerWidth)) * 0.05,
        );
      }
      lastMove = now2;
      const d = c.drag;
      if (!d || e.pointerId !== d.id) return;
      // il bottone e' stato rilasciato fuori dalla finestra: il pointerup non
      // e' mai arrivato e la camera restava appesa al mouse (le "cose strane")
      if (e.buttons === 0) { c.drag = null; return; }
      // L'escursione era +-PI*1.2 per schermata: oltre i 90 gradi il seno
      // della parallasse TORNA INDIETRO, e trascinando si vedeva il fondo
      // invertire il verso a meta' gesto. Mezzo radiante e' tutta la corsa
      // che la parallasse sa rendere in modo monotono.
      c.ty = Math.max(-0.55, Math.min(0.55,
        d.ty + ((e.clientX - d.x) / Math.max(1, window.innerWidth)) * 1.1));
      c.tp = Math.max(-0.5, Math.min(0.5,
        d.tp - ((e.clientY - d.y) / Math.max(1, window.innerHeight)) * 1.0));
    };
    const up = (e) => {
      if (c.drag && e.pointerId === c.drag.id) c.drag = null;
    };
    const dbl = (e) => {
      if (e.target.closest("a, button")) return;
      c.ty = 0;
      c.tp = 0;
    };
    const wheel = (e) => {
      if (!(!enabledRef || enabledRef.current)) return;
      const nn = inten.current;
      nn.t = Math.max(0, Math.min(1, nn.t - e.deltaY * 0.0009));
    };
    addEventListener("pointerdown", down);
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    addEventListener("dblclick", dbl);
    addEventListener("wheel", wheel, { passive: true });
    const api = {
      // il cambio pagina chiama QUESTO: a fine corsa parte la route
      flyOut(cb, d = 950) {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          cb?.();
          return;
        }
        if (flight.current && !flight.current.fired) return;
        flight.current = { t0: performance.now(), d, cb, fired: false };
      },
      // il ritorno in home (back): il volo va dimenticato, o la camera
      // riparte da meta' spinta
      reset() {
        flight.current = null;
      },
    };
    apiRefInternal.current = api;
    return () => {
      clearTimeout(t0);
      cancelAnimationFrame(raf);
      removeEventListener("pointerdown", down);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      removeEventListener("dblclick", dbl);
      removeEventListener("wheel", wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg]);
  return apiRefInternal;
}
