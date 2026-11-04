"use client";

import { useEffect, useRef, useState } from "react";
import "./slider.css";

// Vista lista alla A24: dischi tondi su un arco prospettico, un disco a
// fuoco al centro e solo le sue info (titolo + scheda in alto a sinistra).
// Drag 1:1 + inerzia, wheel, snap al disco più vicino; click su un disco
// laterale lo porta al centro, sul disco a fuoco apre la pagina release.

export default function ReleaseSlider({ releases }) {
  const viewportRef = useRef(null);
  const trackRef = useRef(null);
  const itemsRef = useRef([]);
  const [focus, setFocus] = useState(0);

  useEffect(() => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    const items = itemsRef.current.filter(Boolean);
    if (!items.length) return;
    let raf = 0;
    let disposed = false;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const state = {
      x: 0,
      vx: 0,
      dragging: false,
      moved: 0,
      lastX: 0,
      lastT: 0,
      step: 1,
      focus: 0,
      snapTo: null,
    };

    function measure() {
      state.step =
        items.length > 1
          ? items[1].offsetLeft - items[0].offsetLeft
          : items[0].offsetWidth || 1;
    }
    measure();

    function onPointerDown(e) {
      state.dragging = true;
      state.moved = 0;
      state.lastX = e.clientX;
      state.lastT = performance.now();
      state.vx = 0;
      state.snapTo = null;
      state.captured = false;
    }

    function onPointerMove(e) {
      if (!state.dragging) return;
      const now = performance.now();
      const dx = e.clientX - state.lastX;
      const dt = Math.max(now - state.lastT, 1);
      state.lastX = e.clientX;
      state.lastT = now;
      state.x += dx;
      state.moved += Math.abs(dx);
      state.vx = (dx / dt) * 16.7;
      // capture solo a drag vero: da subito ridirigerebbe il click
      // sul viewport e l'anchor non navigherebbe mai
      if (!state.captured && state.moved > 6) {
        state.captured = true;
        viewport.setPointerCapture(e.pointerId);
      }
    }

    function onPointerUp(e) {
      state.dragging = false;
      try {
        viewport.releasePointerCapture(e.pointerId);
      } catch {}
    }

    function onClickCapture(e) {
      if (state.moved > 6) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const item = e.target.closest("[data-idx]");
      if (!item) return;
      const idx = Number(item.dataset.idx);
      if (idx !== state.focus) {
        // un disco laterale non naviga: viene portato al centro
        e.preventDefault();
        e.stopPropagation();
        state.snapTo = idx;
      }
    }

    function onWheel(e) {
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      state.x -= delta;
      state.vx = -delta * 0.6;
      state.snapTo = null;
      e.preventDefault();
    }

    let last = performance.now();

    function frame(now) {
      if (disposed) return;
      raf = requestAnimationFrame(frame);
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      const maxI = items.length - 1;
      const min = -maxI * state.step;
      const max = 0;

      if (!state.dragging) {
        state.x += state.vx * dt * 60 * 0.95;
        state.vx *= Math.pow(0.94, dt * 60);
        if (Math.abs(state.vx) < 0.02) state.vx = 0;

        // snap: finita l'inerzia si assesta sul disco più vicino
        if (Math.abs(state.vx) < 2) {
          const target =
            state.snapTo ??
            Math.min(maxI, Math.max(0, Math.round(-state.x / state.step)));
          const tx = -target * state.step;
          state.x += (tx - state.x) * Math.min(dt * (state.snapTo != null ? 7 : 5), 1);
          if (state.snapTo != null && Math.abs(tx - state.x) < 0.5) state.snapTo = null;
        }
      }

      // rubber band ai bordi
      if (state.x > max) state.x += (max - state.x) * Math.min(dt * 12, 1);
      if (state.x < min) state.x += (min - state.x) * Math.min(dt * 12, 1);

      track.style.transform = `translate3d(${state.x.toFixed(2)}px, 0, 0)`;

      const progress = -state.x / state.step;
      const f = Math.min(maxI, Math.max(0, Math.round(progress)));
      if (f !== state.focus) {
        state.focus = f;
        setFocus(f);
      }

      // arco prospettico: i laterali rimpiccioliscono, salgono e ruotano
      // verso il centro
      for (let i = 0; i < items.length; i++) {
        const el = items[i];
        const n = i - progress;
        const a = Math.abs(n);
        if (a > 3.2) {
          el.style.visibility = "hidden";
          continue;
        }
        el.style.visibility = "";
        const scale = Math.max(0.45, 1 - a * 0.15);
        // punto di vista spostato: verso sinistra si allontanano (z indietro
        // e leggermente più in alto), verso destra si avvicinano
        const tz = Math.max(-120, Math.min(120, n * 36));
        const y = -Math.min(a * a * 16, 90) + n * 5;
        const ry = Math.max(-24, Math.min(24, -n * 12));
        el.style.transform = `translate3d(0, ${y.toFixed(1)}px, ${tz.toFixed(1)}px) rotateX(12deg) rotateY(${ry.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
        el.style.zIndex = String(100 - Math.round(a * 8));
      }
    }

    raf = requestAnimationFrame(frame);
    viewport.addEventListener("pointerdown", onPointerDown);
    viewport.addEventListener("pointermove", onPointerMove);
    viewport.addEventListener("pointerup", onPointerUp);
    viewport.addEventListener("pointercancel", onPointerUp);
    viewport.addEventListener("click", onClickCapture, true);
    viewport.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("resize", measure);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      viewport.removeEventListener("pointerdown", onPointerDown);
      viewport.removeEventListener("pointermove", onPointerMove);
      viewport.removeEventListener("pointerup", onPointerUp);
      viewport.removeEventListener("pointercancel", onPointerUp);
      viewport.removeEventListener("click", onClickCapture, true);
      viewport.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", measure);
    };
  }, [releases.length]);

  const focused = releases[focus] || releases[0];
  const year = focused?.releaseDate ? focused.releaseDate.slice(0, 4) : "";

  return (
    <section className="list-scene" aria-label="Releases">
      <div className="list-viewport" ref={viewportRef}>
        <div className="list-track" ref={trackRef}>
          {releases.map((r, i) => (
            <a
              key={r.slug}
              className="disc-item"
              data-idx={i}
              href={`/releases/${r.slug}`}
              ref={(el) => {
                itemsRef.current[i] = el;
              }}
              draggable="false"
              aria-label={`${r.artist} — ${r.title}`}
            >
              <span className="plate">
                <img src={r.coverCard} alt="" draggable="false" />
                <span className="plate-gloss" />
              </span>
            </a>
          ))}
        </div>
      </div>

      {focused && (
        <div className="list-info" key={focused.slug} aria-live="polite">
          <h2 className="li-title">{focused.title}</h2>
          <p className="li-artist">{focused.artist}</p>
          <p className="li-meta">
            {focused.catalog}
            {year ? ` — ${year}` : ""}
          </p>
        </div>
      )}
    </section>
  );
}
