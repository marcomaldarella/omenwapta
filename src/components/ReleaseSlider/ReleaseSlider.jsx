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
    const coarse = window.matchMedia("(pointer: coarse)").matches;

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

    /* La rotazione delle lastre è UN SOLO angolo che evolve nel tempo, non
       due animazioni CSS che si scambiano: quello faceva ripartire l'angolo
       da zero a ogni entrata e uscita del mouse. Qui il dondolo è continuo,
       l'hover ci somma un giro, e all'uscita il giro si chiude sul multiplo
       di 360 più vicino invece di tagliare. */
    const spins = items.map((el, i) => ({
      el: el.querySelector(".plate-spin"),
      physical: el.classList.contains("is-physical"),
      turn: 0, // giro accumulato dall'hover
      hover: false,
      settling: false,
      phase: i * 1.37, // i dondoli non sono mai sincronizzati fra loro
    }));

    const onEnter = (e) => {
      const i = Number(e.currentTarget.dataset.idx);
      if (spins[i]) spins[i].hover = true;
    };
    const onLeave = (e) => {
      const i = Number(e.currentTarget.dataset.idx);
      if (spins[i]) {
        spins[i].hover = false;
        spins[i].settling = true;
      }
    };
    if (!coarse) {
      items.forEach((el) => {
        el.addEventListener("pointerenter", onEnter);
        el.addEventListener("pointerleave", onLeave);
      });
    }

    function spin(dt, now, focusIndex) {
      for (let i = 0; i < spins.length; i++) {
        const s = spins[i];
        if (!s.el) continue;
        if (!s.physical) {
          // le digitali non hanno un dorso: restano sul fronte
          s.el.style.transform = "";
          continue;
        }
        if (reduced) {
          s.el.style.transform = "";
          continue;
        }

        if (s.hover) {
          s.turn += dt * 72; // gradi al secondo
          s.settling = false;
        } else if (s.settling) {
          // si chiude il giro cominciato, non lo si taglia a metà
          const target = Math.round(s.turn / 360) * 360;
          s.turn += (target - s.turn) * Math.min(dt * 3.2, 1);
          if (Math.abs(target - s.turn) < 0.4) {
            s.turn = 0;
            s.settling = false;
          }
        }

        // il dondolo c'è solo sulla lastra a fuoco, e si somma al giro
        const sway =
          i === focusIndex ? Math.sin(now / 1000 * 0.62 + s.phase) * 26 : 0;
        const angle = s.turn + sway;
        s.el.style.transform = angle ? `rotateY(${angle.toFixed(2)}deg)` : "";
      }
    }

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

      // Fuga a destra: le lastre si allontanano verso il fondo mentre a
      // sinistra incombono. Le due linee — bordo alto e bordo basso —
      // convergono verso lo stesso punto, quindi la quota sale e la scala
      // scende insieme. Fuori fuoco la messa a fuoco si perde per davvero.
      for (let i = 0; i < items.length; i++) {
        const el = items[i];
        const n = i - progress;
        const a = Math.abs(n);
        if (a > 3.2) {
          el.style.visibility = "hidden";
          continue;
        }
        el.style.visibility = "";
        // arco prospettico: i laterali rimpiccioliscono, salgono e ruotano
        // verso il centro (il punto di vista è spostato: a sinistra più
        // lontane, a destra più vicine)
        // la fila pende da sinistra a destra: a sinistra le lastre sono più
        // lontane e più alte, a destra più vicine e più basse — l'asse della
        // fuga è obliquo, non orizzontale
        const scale = Math.max(0.45, 1 - a * 0.15) * (1 + n * 0.05);
        const tz = Math.max(-150, Math.min(150, n * 52));
        const y = -Math.min(a * a * 16, 90) + n * 26;
        const ry = Math.max(-24, Math.min(24, -n * 12));
        // niente accavallamenti con la lastra al centro: allontanandosi dal
        // fuoco le altre si distanziano, così la scala ridotta non le fa
        // scivolare addosso a quella grande
        const spread = n * Math.min(a, 3) * 30;
        // skew leggero: una pendenza di base su tutte e una progressiva con
        // la distanza dal fuoco — la fila si inclina, non e' mai a piombo
        const sk = Math.max(-4.5, Math.min(4.5, -1.4 - n * 1.1));
        el.style.transform = `translate3d(${spread.toFixed(1)}px, ${y.toFixed(1)}px, ${tz.toFixed(1)}px) rotateX(12deg) rotateY(${ry.toFixed(2)}deg) skewY(${sk.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
        // quella al centro sta sopra a tutte, da qualunque lato arrivi
        el.style.zIndex = String(200 - Math.round(a * 20));
        el.classList.toggle("is-focus", i === f);
        // profondità di campo: netta solo quella a fuoco (su telefono no,
        // il blur animato lì costa troppo)
        if (!coarse) {
          const blur = Math.min(a * 2.6, 8);
          el.style.filter = blur > 0.15 ? `blur(${blur.toFixed(2)}px)` : "";
        }
      }

      spin(dt, now, f);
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
      items.forEach((el) => {
        el.removeEventListener("pointerenter", onEnter);
        el.removeEventListener("pointerleave", onLeave);
      });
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
              // solo i dischi fisici girano: una digital non ha un dorso da
              // mostrare, il retro sarebbe una pagina inventata
              className={`disc-item ${r.backCard ? "is-physical" : "is-digital"}`}
              data-idx={i}
              href={`/releases/${r.slug}`}
              ref={(el) => {
                itemsRef.current[i] = el;
              }}
              draggable="false"
              aria-label={`${r.artist} — ${r.title}`}
            >
              {/* la lastra ha uno spessore vero: due facce distanziate in z
                  e quattro fianchi. Quella a fuoco dondola e lascia
                  intravedere il retro; in hover parte il giro completo. */}
              <span className="plate">
                <span className="plate-spin">
                  <span className="plate-face plate-front">
                    <img src={r.coverCard} alt="" draggable="false" />
                    <span className="plate-gloss" />
                  </span>
                  {r.backCard && (
                    <span className="plate-face plate-back">
                      <img src={r.backCard} alt="" draggable="false" />
                      <span className="plate-gloss" />
                    </span>
                  )}
                  <span className="plate-edge plate-edge--l" />
                  <span className="plate-edge plate-edge--r" />
                  <span className="plate-edge plate-edge--t" />
                  <span className="plate-edge plate-edge--b" />
                </span>
              </span>
            </a>
          ))}
        </div>
      </div>

      {focused && (
        <div className="list-info" key={focused.slug} aria-live="polite">
          <h2 className="li-title">
            <span className="li-cat">{focused.catalog}</span>
            {focused.title}
            <span className="li-side">
              <span className="li-artist">{focused.artist}</span>
              {/* riga di servizio in basso: anno e formato. Il formato riprende
                  il blocco pieno invertito del catalogo, non un altro segno */}
              <span className="li-foot">
                <span className="li-year">{year}</span>
                {focused.format && (
                  <span className="li-fmt">{focused.format}</span>
                )}
              </span>
            </span>
          </h2>
        </div>
      )}
    </section>
  );
}
