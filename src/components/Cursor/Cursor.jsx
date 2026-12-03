"use client";

import { useEffect, useRef, useState } from "react";
import "./cursor.css";

// Mirino a pallini: 1 centro + 6 satelliti a esagono, bianchi in difference.
// Idle compatto (~7px), sugli elementi cliccabili si apre ad anello (~16px)
// col centro che sparisce, al pointerdown si stringe forte (~3px). Sui campi
// di testo il custom sparisce e torna il caret nativo. Tutte le misure sono
// interpolate nello stesso rAF dell'inseguimento: niente transition CSS,
// così il morph è sempre interrompibile a metà senza scatti.

const SATELLITES = 6;

// parametri per modo: raggio anello, scale satelliti, scale centro
const MODES = {
  idle: { radius: 5.6, sat: 1, center: 1 },
  // all'hover il SELETTORE ESAGONALE: anello largo che gira lento (tolto
  // e poi ripristinato su richiesta — "era fighissimo")
  link: { radius: 12.8, sat: 0.75, center: 0 },
  press: { radius: 2.4, sat: 0.85, center: 0 },
};

// in MOVIMENTO il mirino si chiude nel FIORE (mockup di Marco): lo stesso
// esagono, RUOTATO di 30 gradi (lato in alto: 2 pallini sopra, 2 larghi ai
// fianchi, 2 sotto), pallini UGUALI che si toccano (raggio = diametro) e
// CENTRO VUOTO. Nessuna posizione fissa: e' l'anello che si stringe e gira,
// quindi il morph e' pulito per costruzione.
const FLOWER = { radius: 5.8, sat: 1.8, center: 0, tilt: Math.PI / 6 };

// selettori: cosa apre l'anello, cosa restituisce il caret nativo
const CLICKABLE = "a, button, [role=button]";
const TEXTUAL =
  "input, textarea, select, [contenteditable], [contenteditable=true]";

export default function Cursor({ hideNative = true }) {
  // monta solo su pointer fine: su touch il cursore non esiste
  const [enabled, setEnabled] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!window.matchMedia("(pointer: fine)").matches) return;
    // nello Studio (/admin) si lavora: lì il cursore resta quello del
    // sistema — il mirino è l'esperienza del sito, non del CMS
    if (window.location.pathname.startsWith("/admin")) return;
    setEnabled(true);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const root = rootRef.current;
    if (!root) return;

    // CANVAS, non div: pallini da ~3px come elementi trasformati cadono su
    // mezze-pixel e l'antialiasing li rende uno diverso dall'altro — il
    // fiore sembrava "rotto" anche a geometria giusta. Qui sono archi veri,
    // ridisegnati nitidi a ogni frame.
    const cv = root.querySelector("canvas");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const BOX = 64;
    cv.width = BOX * dpr;
    cv.height = BOX * dpr;
    const ctx = cv.getContext("2d");
    const angles = Array.from(
      { length: SATELLITES },
      (_, i) => -Math.PI / 2 + (i * Math.PI * 2) / SATELLITES,
    );

    // stato continuo (current) vs bersaglio (target): tutto lerpa nel rAF
    const pos = { x: -100, y: -100, tx: -100, ty: -100 };
    const ring = { radius: 5.6, sat: 1, cen: 1 };
    let mode = "idle"; // idle | link | press
    let overText = false;
    let pressed = false;
    let hoverLink = false;
    let visible = false;
    let raf = 0;
    let last = performance.now();
    // il fiore e' una PULSAZIONE: mirino e fiore si alternano su un
    // orologio di fase — respiro lento da fermo, piu' fitto quando la mano
    // corre. Mai proporzionale alla velocita' istante per istante (una mano
    // vera spasima), mai solo on/off sul movimento.
    let speedS = 0;
    let pulse = 0; // fase della pulsazione, in cicli
    let lastTx = -100;
    let lastTy = -100;
    let spin = 0; // rotazione dell'anello: sull'hover gira, in moto appena
    let flower = 0; // blend verso il triangolo di pallini, smussato

    const setNativeHidden = (hidden) => {
      if (!hideNative) return;
      document.body.classList.toggle("ow-cursor-none", hidden);
    };

    const applyMode = () => {
      // il testo vince su tutto: via il custom, caret nativo
      const next = pressed ? "press" : hoverLink ? "link" : "idle";
      if (next !== mode) {
        mode = next;
        root.dataset.mode = mode;
      }
      root.style.opacity = visible && !overText ? "1" : "0";
      setNativeHidden(visible && !overText);
    };

    const onMove = (e) => {
      pos.tx = e.clientX;
      pos.ty = e.clientY;
      if (!visible) {
        // primo ingresso: niente scia dall'angolo, si parte già sul punto
        visible = true;
        pos.x = e.clientX;
        pos.y = e.clientY;
      }
      const t = e.target instanceof Element ? e.target : null;
      hoverLink = !!(t && t.closest(CLICKABLE));
      overText = !!(t && t.closest(TEXTUAL));
      applyMode();
    };
    const onDown = () => {
      pressed = true;
      applyMode();
    };
    const onUp = () => {
      pressed = false;
      applyMode();
    };
    const onLeave = (e) => {
      // il mouse è uscito dalla finestra: il mirino sparisce
      if (!e.relatedTarget) {
        visible = false;
        applyMode();
      }
    };

    const tick = (now) => {
      // dt in secondi, clampato: dopo un tab in background niente salti
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      // inseguimento easato, mai 1:1 secco
      const kPos = 1 - Math.exp(-dt / 0.08);
      pos.x += (pos.tx - pos.x) * kPos;
      pos.y += (pos.ty - pos.y) * kPos;
      // il morph è un filo più rapido dell'inseguimento
      const kRing = 1 - Math.exp(-dt / 0.055);
      const trav = Math.hypot(pos.tx - lastTx, pos.ty - lastTy);
      lastTx = pos.tx;
      lastTy = pos.ty;
      speedS += (trav / Math.max(dt, 1e-3) - speedS) * (1 - Math.exp(-dt / 0.2));
      // la velocita' smussata accelera solo il RITMO della pulsazione:
      // da fermo un ciclo ogni ~4.5s, in corsa ~1.4s
      pulse += dt * (0.22 + Math.min(1, speedS / 900) * 0.5);
      // lo spin avanza SOLO sull'hover e fuori rientra a zero da solo.
      // MAI riscalare lo spin accumulato dentro un blend: moltiplicarlo per
      // (1-flower) faceva fare ai satelliti giri interi mentre il fiore
      // entrava — il mirino "si rompeva e basta".
      if (mode === "link") spin += dt * 2.4;
      else spin *= Math.exp(-dt / 0.35); // rientra in fretta: lo spin
      // residuo sotto il fiore faceva incrociare i pallini
      // bersaglio BINARIO dalla fase (mirino il 60% del ciclo, fiore il
      // 40%), transizione smussata: il morph si vede sempre per intero
      const pulseOn = pulse % 1 > 0.6 ? 1 : 0;
      flower += ((mode === "idle" ? pulseOn : 0) - flower) *
        (1 - Math.exp(-dt / 0.13));
      const m = MODES[mode];
      let R = m.radius;
      let S = m.sat;
      let C = m.center;
      if (mode === "idle") {
        R += (FLOWER.radius - R) * flower;
        S += (FLOWER.sat - S) * flower;
        C += (FLOWER.center - C) * flower;
      }
      ring.radius += (R - ring.radius) * kRing;
      ring.sat += (S - ring.sat) * kRing;
      ring.cen += (C - ring.cen) * kRing;

      root.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
      ctx.setTransform(dpr, 0, 0, dpr, (BOX / 2) * dpr, (BOX / 2) * dpr);
      ctx.clearRect(-BOX / 2, -BOX / 2, BOX, BOX);
      ctx.fillStyle = "#fff";
      const DOT = 1.6; // raggio base del pallino
      if (ring.cen > 0.02) {
        ctx.beginPath();
        ctx.arc(0, 0, DOT * ring.cen, 0, Math.PI * 2);
        ctx.fill();
      }
      if (ring.sat > 0.02) {
        for (let i = 0; i < SATELLITES; i++) {
          // sempre lo stesso anello: il fiore e' raggio stretto + 30 gradi
          const aa = angles[i] + spin + FLOWER.tilt * flower;
          ctx.beginPath();
          ctx.arc(
            Math.cos(aa) * ring.radius,
            Math.sin(aa) * ring.radius,
            DOT * ring.sat,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
      raf = requestAnimationFrame(tick);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.body.classList.remove("ow-cursor-none");
    };
  }, [enabled, hideNative]);

  if (!enabled) return null;

  return (
    <div ref={rootRef} className="ow-cursor" data-mode="idle" aria-hidden="true">
      <canvas className="ow-cursor-canvas" />
    </div>
  );
}
