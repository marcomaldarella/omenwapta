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
  { id: "cemento",
    stops: [
      [0.05, 0.05, 0.054],
      [0.18, 0.18, 0.19],
      [0.42, 0.42, 0.44],
      [0.78, 0.78, 0.8],
    ],
    exposure: 1.2,
    pigment: { amount: 0.88, colour: 0.9, impasto: 0.5, exposure: 1.3 },
    paint: { on: 1, amount: 0.75, current: 0.4, bleed: 0.6, memory: 0.4, glow: 0.08, accent: 0.55, rate: 1 },
    mark: { color: [0.84, 0.835, 0.825], roughness: 1, normalScale: 0.9, env: 0.13, displace: 0.35, fat: 0.060, round: 0.03,
      keyColor: [1, 0.965, 0.91], keyIntensity: 1.5, rimIntensity: 0.8 } },
  { id: "terra",
    stops: [
      [0.052, 0.04, 0.032],
      [0.17, 0.13, 0.1],
      [0.38, 0.295, 0.225],
      [0.7, 0.6, 0.48],
    ],
    exposure: 1.15,
    pigment: { amount: 0.92, colour: 1, impasto: 0.6, exposure: 1.25 },
    paint: { on: 1, amount: 0.8, current: 0.3, bleed: 0.68, memory: 0.5, glow: 0.07, accent: 0.6, rate: 0.8 },
    mark: { color: [0.845, 0.83, 0.81], roughness: 1, normalScale: 1.1, env: 0.12, displace: 0.55, fat: 0.063, round: 0.045,
      keyColor: [1, 0.95, 0.88], keyIntensity: 1.3, rimIntensity: 0.7 } },
  { id: "ombra",
    stops: [
      [0.03, 0.026, 0.023],
      [0.095, 0.082, 0.072],
      [0.21, 0.185, 0.16],
      [0.44, 0.39, 0.34],
    ],
    exposure: 1.0,
    pigment: { amount: 0.95, colour: 1, impasto: 0.55, exposure: 1.1 },
    paint: { on: 1, amount: 0.7, current: 0.24, bleed: 0.74, memory: 0.6, glow: 0.04, accent: 0.5, rate: 0.65 },
    mark: { color: [0.82, 0.815, 0.805], roughness: 1, normalScale: 1.6, env: 0.14, displace: 0.72, fat: 0.066, round: 0.065,
      keyColor: [0.92, 0.9, 0.87], keyIntensity: 1.45, rimIntensity: 0.95 } },
  { id: "ossa",
    stops: [
      [0.068, 0.066, 0.06],
      [0.24, 0.233, 0.215],
      [0.54, 0.52, 0.48],
      [0.88, 0.855, 0.8],
    ],
    exposure: 1.3,
    pigment: { amount: 0.82, colour: 0.85, impasto: 0.4, exposure: 1.45 },
    paint: { on: 1, amount: 0.6, current: 0.3, bleed: 0.72, memory: 0.32, glow: 0.09, accent: 0.45, rate: 0.8 },
    mark: { color: [0.86, 0.855, 0.845], roughness: 1, normalScale: 0.6, env: 0.16, displace: 0.2, fat: 0.054, round: 0.016,
      keyColor: [1, 0.975, 0.935], keyIntensity: 1.65, rimIntensity: 0.85 } },
  // polvere: la pittura va OFF sfumando ai valori di spegnimento dentro il
  // morph (l'OFFV di A|V), mai di scatto
  { id: "polvere",
    stops: [
      [0.058, 0.054, 0.049],
      [0.195, 0.183, 0.168],
      [0.43, 0.405, 0.375],
      [0.74, 0.7, 0.65],
    ],
    exposure: 1.12,
    pigment: { amount: 0.85, colour: 0.9, impasto: 0.45, exposure: 1.3 },
    paint: { on: 0 },
    mark: { color: [0.835, 0.828, 0.818], roughness: 1, normalScale: 1.0, env: 0.14, displace: 0.6, fat: 0.057, round: 0.035,
      keyColor: [0.97, 0.95, 0.92], keyIntensity: 1.4, rimIntensity: 0.75 } },
];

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

      if (on && !tw.current && now >= nextAt.current) {
        let n = curRef.current;
        while (n === curRef.current) n = Math.floor(Math.random() * LOOKS.length);
        launch(n, lerp(13000, 2200, eff));
      }

      const t = tw.current;
      if (t) {
        const k = Math.min(1, (now - t.t0) / t.d);
        const e = k * k * k * (k * (6 * k - 15) + 10); // smootherstep, come A|V
        for (let i = 0; i < 4; i++)
          for (let j = 0; j < 3; j++)
            cfg.pigment.stops[i][j] =
              t.from.stops[i][j] + (t.to.stops[i][j] - t.from.stops[i][j]) * e;
        for (const kk of PIG_KEYS)
          cfg.pigment[kk] = t.from.pig[kk] + (t.to.pig[kk] - t.from.pig[kk]) * e;
        cfg.exposure = t.from.exposure + (t.to.exposure - t.from.exposure) * e;
        for (const kk of PAINT_KEYS)
          cfg.paint[kk] = t.from.paint[kk] + (t.to.paint[kk] - t.from.paint[kk]) * e;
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
          nextAt.current = now + lerp(9000, 900, eff);
        }
      }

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
