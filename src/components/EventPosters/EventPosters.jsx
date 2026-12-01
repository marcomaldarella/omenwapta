"use client";

import { useEffect, useRef, useState } from "react";
import { posterVertexShader, posterFragmentShader } from "./posterShaders";

// Le locandine diventano piani WebGL con curtains.js. Il markup e' lo stesso
// di prima: <img> a risoluzione nativa, senza ritaglio. Il canvas si mette
// davanti e le <img> si nascondono SOLO quando il piano ha davvero disegnato
// il suo primo frame — cosi' qualunque cosa vada storta (niente WebGL,
// libreria che non arriva, texture rifiutata dal CDN) lascia in piedi la
// locandina normale, mai un buco nero.

// pavimento basso: in griglia a due colonne il piano sta sotto i 200px e
// non ha senso tirargli dietro mezzo mega
const TEXTURE_MIN = 480;
// la larghezza della <img> del markup. E' anche il tetto della texture:
// chiedere di piu' vuol dire solo farsi ingrandire dal CDN un master che e'
// 1080px, e quando la misura che serve ci va vicino riusiamo esattamente
// questa URL, cosi' la texture arriva dalla cache e non c'e' un secondo
// scaricamento (il caso di ogni schermo retina).
const IMG_WIDTH = 1400;
const TEXTURE_MAX = IMG_WIDTH;
// Quanto piu' grande della misura a cui il piano viene disegnato davvero
// (css * dpr) va chiesta la texture.
//
// ATTENZIONE: il valore pericoloso e' 1. Con la texture esattamente grande
// quanto il piano, il quad non e' mai allineato alla griglia dei texel (il
// frame misura 458.7px, non 459) e ogni fragment cade a meta' strada fra
// quattro texel: il bilineare diventa una media 2x2, cioe' una sfocatura
// uniforme su tutta la locandina. Misurato a dpr 2 (piano 918px):
//
//   texture  918 -> laplaciano 20.9  (-42% rispetto alla <img> nativa)
//   texture 1080 -> laplaciano 39.6  (+10%)
//   texture 1400 -> laplaciano 37.6  (+4%)
//
// Non e' una pendenza, e' uno scalino: basta non starci sopra.
//
// Dall'altra parte c'e' il limite opposto: la texture la leggiamo in
// bilineare (vedi texturesOptions), e il bilineare non sa rimpicciolire di
// molto. A dpr 1 con la texture da 1400 su un piano da 459 il laplaciano
// sale a 53 contro i 36 della <img>: non e' nitidezza, e' aliasing.
//
// 1.5 e' la finestra buona a tutti e due gli estremi: dpr 2 -3.7%, dpr 1
// -14.3% rispetto alla <img> nativa.
const TEXTURE_OVERSAMPLE = 1.5;

// l'hover non è più un easing ma una molla smorzata: le costanti stanno
// nel loop, dove servono insieme al passo di tempo
// rientri a zero
const DRAG_DECAY = 0.87; // impulso puntatore, ~350ms
const SCROLL_DECAY = 0.9; // bombatura da scroll, ~300ms

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function hasWebGL() {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

// SAME-ORIGIN, sempre. Il CDN Sanity risponde 403 a qualunque richiesta con
// header Origin (hotlink protection), e curtains carica la texture in
// CORS-mode: le locandine non arrivavano piu' al WebGL e restavano le <img>
// di riserva. Passano dal nostro proxy, come le cover della vista lista.
const viaProxy = (u) => `/api/cover?v=2&u=${encodeURIComponent(u)}`;

// la texture e' tagliata sulla misura a cui il piano viene disegnato davvero
function textureUrl(poster, cssWidth, pixelRatio) {
  const want = cssWidth * pixelRatio * TEXTURE_OVERSAMPLE;
  const w = clamp(Math.round(want), TEXTURE_MIN, TEXTURE_MAX);
  // se la misura che serve e' vicina a quella della <img>, chiediamo la stessa
  // identica URL: il browser ce l'ha gia' in cache e la texture e' gratis
  if (w >= IMG_WIDTH * 0.8) return imageUrl(poster);
  return viaProxy(`${poster}?w=${w}&auto=format&q=90`);
}

// la URL della <img> del markup: una sola definizione, perche' textureUrl ci
// si deve poter agganciare esattamente
function imageUrl(poster) {
  return viaProxy(`${poster}?w=${IMG_WIDTH}&auto=format`);
}

export default function EventPosters({ posters = [], slots = 0 }) {
  const sectionRef = useRef(null);
  const glRef = useRef(null);
  // seguito dal vivo: se l'utente accende "riduci animazioni" mentre e' qui,
  // l'effetto si smonta e tornano le <img>
  const [motionOk, setMotionOk] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setMotionOk(!mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!motionOk) return;

    const section = sectionRef.current;
    const glHost = glRef.current;
    if (!section || !glHost) return;
    if (!hasWebGL()) return;

    const frames = Array.from(section.querySelectorAll("[data-poster]"));
    if (frames.length === 0) return;

    let disposed = false;
    let curtains = null;
    let items = [];
    const teardown = [];

    const pointerFine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

    (async () => {
      let mod;
      try {
        mod = await import("curtainsjs");
      } catch {
        return; // libreria non arrivata: le <img> restano quelle che sono
      }
      if (disposed) return;

      const { Curtains, Plane, Vec2 } = mod;

      try {
        curtains = new Curtains({
          container: glHost,
          pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
          antialias: false,
          alpha: true,
          // i piani non si sovrappongono: il depth buffer e' peso inutile
          depth: false,
          stencil: false,
          // curtains lo mette a true: su un renderer software Chrome
          // rifiuterebbe il contesto. Il fondo del sito gira comunque li',
          // quindi niente doppio standard: i sei quad li regge.
          failIfMajorPerformanceCaveat: false,
          production: true,
        });
      } catch {
        curtains = null;
      }
      // il contesto puo' morire dentro al costruttore: li' onError non e'
      // ancora agganciato, quindi lo verifichiamo a mano
      if (disposed || !curtains || !curtains.gl) {
        curtains?.dispose();
        curtains = null;
        return;
      }

      curtains.onError(() => fallback());
      curtains.onContextLost(() => {
        fallback();
        curtains?.restoreContext();
      });

      const pixelRatio = curtains.pixelRatio;
      const mouse = new Vec2(0, 0);
      let scroll = 0;
      // orologio del drappo: avanza solo mentre si disegna davvero (fuori
      // viewport il canvas è fermo), così il vento non "salta" al rientro
      let windTime = 0;
      let wind = 0;
      let lastFrame = 0;

      items = frames.map((frame) => {
        const poster = frame.dataset.poster;

        const plane = new Plane(curtains, frame, {
          widthSegments: 20,
          // pieghe strette: con 20 segmenti in verticale il profilo si
          // spezzava a scalini, ne servono abbastanza per periodo d'onda
          heightSegments: 34,
          autoloadSources: false, // la <img> e' cross-origin: la texture la carichiamo noi
          transparent: false,
          texturesOptions: {
            // Bilineare, non trilineare. Il mip a meta' risoluzione entra
            // appena il LOD supera 0 e si mangia il dettaglio del testo
            // piccolo: a dpr 2, texture 1400 su piano 918, con
            // LINEAR_MIPMAP_LINEAR il laplaciano scende a 24.7, con LINEAR
            // sta a 34.7 (la <img> nativa fa 36.1). Il mip servirebbe contro
            // l'aliasing, ma a 1.5x di minificazione non c'e' aliasing da
            // combattere, e la locandina a riposo e' ferma.
            minFilter: curtains.gl.LINEAR,
            magFilter: curtains.gl.LINEAR,
          },
          vertexShader: posterVertexShader,
          fragmentShader: posterFragmentShader,
          uniforms: {
            mouse: { name: "uMouse", type: "2f", value: [0, 0] },
            hover: { name: "uHover", type: "1f", value: 0 },
            drag: { name: "uDrag", type: "1f", value: 0 },
            dragDir: { name: "uDragDir", type: "2f", value: [0, 0] },
            scroll: { name: "uScroll", type: "1f", value: 0 },
            depth: { name: "uDepth", type: "1f", value: 0.01 },
            amount: { name: "uAmount", type: "1f", value: 1 },
            time: { name: "uTime", type: "1f", value: 0 },
            // il vento entra dolcemente al primo disegno: se partisse a 1 la
            // locandina comparirebbe già storta
            wind: { name: "uWind", type: "1f", value: 0 },
            // verificato a video: la matrice della texture raddrizza gia' la y,
            // quindi uv e spazio del piano puntano nella stessa direzione.
            // Con -1 la lente diventa una strizzatura a farfalla.
            flip: { name: "uFlip", type: "1f", value: 1 },
          },
        });

        const item = {
          plane,
          frame,
          dead: false,
          // quanti frame aspettare dopo l'arrivo della texture prima di
          // nascondere la <img>. -1 = texture non ancora arrivata.
          revealIn: -1,
          hover: 0,
          hoverV: 0, // velocità della molla dell'hover
          target: 0,
          touch: [0, 0], // dove sta davvero il dito
          at: [0, 0], // dove è arrivata la stoffa (insegue touch)
          atV: [0, 0],
          drag: 0,
          dir: [0, 0],
          rect: null,
        };

        // l'ampiezza in z non e' scalata dalla matrice del piano: va legata
        // alla misura del piano, altrimenti su una locandina piccola la
        // bombatura diventa enorme
        const syncDepth = () => {
          const w = frame.clientWidth || 1;
          // la bombatura in z ingrandisce il quad proiettato: a occhio si
          // legge come uno zoom, e lo zoom prende anche il lockup di testo in
          // fondo alla locandina. Tetto molto basso (silhouette che si muove
          // ~2px): il lavoro vero lo fa lo scorrimento delle uv, che deforma
          // il disegno senza toccare i bordi.
          plane.uniforms.depth.value = clamp((w / window.innerWidth) * 0.02, 0.002, 0.007);
          item.rect = null;
        };
        syncDepth();
        plane.onAfterResize(syncDepth);

        // ATTENZIONE: con autoloadSources:false il loader parte a zero sorgenti,
        // quindi plane.onReady() scatta SUBITO, texture o non texture. Non e'
        // un segnale affidabile: ci regoliamo sulla callback di loadImage.
        plane.loadImage(
          textureUrl(poster, frame.clientWidth || 600, pixelRatio),
          { sampler: "uTexture" },
          () => {
            if (disposed || item.dead) return;
            item.revealIn = 2; // due frame di margine prima di spegnere la <img>
          },
          () => {
            // CORS rifiutato, 404, qualunque cosa: via il piano, la <img>
            // resta esattamente dov'era
            if (disposed || item.dead) return;
            item.dead = true;
            frame.classList.remove("is-gl");
            plane.remove();
          },
        );

        return item;
      });

      const docRect = (frame) => {
        const r = frame.getBoundingClientRect();
        return {
          top: r.top + window.scrollY,
          left: r.left + window.scrollX,
          width: r.width,
          height: r.height,
        };
      };

      const onPointerMove = (event) => {
        mouse.set(event.clientX, event.clientY);
        const x = event.clientX + window.scrollX;
        const y = event.clientY + window.scrollY;

        for (const item of items) {
          if (item.dead) continue;
          if (!item.rect) item.rect = docRect(item.frame);
          const r = item.rect;
          const inside =
            x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height;
          item.target = inside ? 1 : 0;

          if (inside) {
            const coords = item.plane.mouseToPlaneCoords(mouse);
            const prev = item.plane.uniforms.mouse.value;
            const dx = coords.x - prev[0];
            const dy = coords.y - prev[1];
            const speed = Math.hypot(dx, dy);
            if (speed > 0.0005) {
              item.dir = [dx / speed, dy / speed];
              item.drag = Math.min(1, item.drag + speed * 2.2);
            }
            // il punto NON va nello shader adesso: diventa il bersaglio che
            // la molla insegue nel loop. È il ritardo fra dito e stoffa a
            // togliere la sensazione meccanica.
            item.touch = [coords.x, coords.y];
          }
        }
      };

      const onPointerLeave = () => {
        for (const item of items) item.target = 0;
      };

      const onResize = () => {
        for (const item of items) item.rect = null;
      };

      // IL PIANO VA RIMISURATO QUANDO LA LOCANDINA ARRIVA.
      // Il quad prende la misura dal suo .ev-poster-frame, e un frame la cui
      // <img> non e' ancora caricata e' alto ZERO: il piano nasceva schiacciato
      // e restava cosi' finche' non si ridimensionava la finestra. Dal vivo
      // succedeva sempre — le immagini passano da una funzione serverless e
      // arrivano dopo — e infatti "funzionava solo al reload", cioe' quando le
      // immagini erano gia' in cache e il frame aveva subito la sua altezza.
      const ro = new ResizeObserver((entries) => {
        for (const e of entries) {
          const item = items.find((it) => !it.dead && it.frame === e.target);
          if (!item) continue;
          item.plane.resize();
          item.rect = null;
        }
      });
      for (const item of items) ro.observe(item.frame);
      teardown.push(() => ro.disconnect());

      if (pointerFine) {
        window.addEventListener("pointermove", onPointerMove, { passive: true });
        document.addEventListener("pointerleave", onPointerLeave);
        teardown.push(() => {
          window.removeEventListener("pointermove", onPointerMove);
          document.removeEventListener("pointerleave", onPointerLeave);
        });
      }
      window.addEventListener("resize", onResize, { passive: true });
      teardown.push(() => window.removeEventListener("resize", onResize));

      curtains.onScroll(() => {
        const delta = curtains.getScrollDeltas();
        // una rotella normale (~100px) vale 0.3, non satura: il massimo
        // resta per il colpo secco
        scroll = clamp(scroll + delta.y / 330, -1, 1);
        for (const item of items) item.rect = null;
      });

      // un solo loop: quello di curtains. Niente rAF nostro da spegnere.
      curtains.onRender(() => {
        // tempo misurato, non contato in frame: a 120Hz il vento andrebbe
        // al doppio della velocità
        const now = performance.now();
        const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 0;
        lastFrame = now;
        windTime += dt;
        wind += (1 - wind) * Math.min(dt * 1.6, 1);

        scroll *= SCROLL_DECAY;
        if (Math.abs(scroll) < 0.0005) scroll = 0;

        for (const item of items) {
          if (item.dead) continue;

          // la <img> si spegne solo dopo che il piano ha disegnato davvero
          if (item.revealIn > 0) {
            item.revealIn -= 1;
          } else if (item.revealIn === 0) {
            item.revealIn = -2;
            item.frame.classList.add("is-gl");
          }

          /* MOLLA SMORZATA, non interpolazione. Un lerp arriva sempre
             alla stessa velocità e si ferma netto: è quello che si legge
             come meccanico. Qui c'è un'accelerazione verso il bersaglio e
             un attrito che la frena, quindi la stoffa arriva, sorpassa di
             un soffio e si assesta — e se il dito se ne va mentre sta
             ancora oscillando, l'oscillazione continua invece di tagliarsi.
             Integrazione semi-implicita: prima la velocità, poi la
             posizione, se no a dt variabile diverge. */
          const stiff = item.target > item.hover ? 90 : 55;
          item.hoverV += (-stiff * (item.hover - item.target) - 13 * item.hoverV) * dt;
          item.hover += item.hoverV * dt;
          if (Math.abs(item.hover) < 0.0008 && Math.abs(item.hoverV) < 0.004) {
            item.hover = 0;
            item.hoverV = 0;
          }

          // la piega insegue il dito con la sua inerzia: più morbida ancora,
          // così la stoffa "arriva dopo" invece di stare incollata al cursore
          for (let k = 0; k < 2; k++) {
            item.atV[k] += (-120 * (item.at[k] - item.touch[k]) - 16 * item.atV[k]) * dt;
            item.at[k] += item.atV[k] * dt;
          }
          item.plane.uniforms.mouse.value = [item.at[0], item.at[1]];

          item.drag *= DRAG_DECAY;
          if (item.drag < 0.0005) item.drag = 0;

          item.plane.uniforms.hover.value = item.hover;
          item.plane.uniforms.drag.value = item.drag;
          item.plane.uniforms.dragDir.value = item.dir;
          item.plane.uniforms.scroll.value = scroll;
          // il drappo sventola sempre; il vento sale al primo frame disegnato
          item.plane.uniforms.time.value = windTime;
          item.plane.uniforms.wind.value = wind;
        }
      });

      // Le locandine stanno in fondo a una pagina lunga: fuori dal viewport il
      // canvas non deve comporre. MA con il disegno fermo il canvas non è una
      // fotografia: è fixed (quindi resta ancorato allo schermo mentre la
      // pagina scorre) e il browser può averne già svuotato il buffer. Quindi
      // a disegno fermo si torna SEMPRE alle <img>, che riprendono il loro
      // posto nel flusso; il piano si riprende la scena solo quando ha di
      // nuovo disegnato davvero.
      if (typeof IntersectionObserver === "function") {
        const observer = new IntersectionObserver(
          ([entry]) => {
            if (disposed || !curtains) return;
            if (entry.isIntersecting) {
              curtains.enableDrawing();
              for (const item of items) {
                if (item.dead || item.revealIn === -1) continue;
                item.revealIn = 2; // due frame disegnati, poi si rinasconde
              }
            } else {
              scroll = 0;
              for (const item of items) {
                item.target = 0;
                item.hover = 0;
                item.drag = 0;
                item.frame.classList.remove("is-gl");
              }
              curtains.disableDrawing();
            }
          },
          { rootMargin: "25% 0px" },
        );
        observer.observe(section);

        // Tornando da un'altra scheda il canvas può essere vuoto: il browser
        // sospende il rAF e spesso scarta il drawing buffer. Senza questo,
        // le <img> restano nascoste davanti a un canvas trasparente e la
        // locandina sembra sparita.
        const onVisibility = () => {
          if (disposed) return;
          if (document.hidden) {
            for (const item of items) item.frame.classList.remove("is-gl");
          } else {
            for (const item of items) {
              if (item.dead || item.revealIn === -1) continue;
              item.revealIn = 2;
            }
          }
        };
        document.addEventListener("visibilitychange", onVisibility);
        teardown.push(() => document.removeEventListener("visibilitychange", onVisibility));

        // (la perdita di contesto è già gestita sopra da curtains.onContextLost,
        // che fa fallback e poi prova a ripristinare: non aggiungerne un altro
        // che marchi i piani come morti, impedirebbe il ripristino)
        teardown.push(() => observer.disconnect());
      }
    })();

    function fallback() {
      for (const frame of frames) frame.classList.remove("is-gl");
    }

    return () => {
      disposed = true;
      for (const off of teardown) off();
      teardown.length = 0;
      for (const item of items) {
        if (item.dead) continue; // gia' rimosso dalla callback d'errore
        item.dead = true;
        item.plane.remove();
      }
      items = [];
      fallback();
      curtains?.dispose();
      curtains = null;
    };
  }, [motionOk]);

  return (
    <section className="ev-posters" ref={sectionRef}>
      {/* il canvas copre il viewport: i piani si posizionano sui .ev-poster-frame */}
      <div className="ev-gl" ref={glRef} aria-hidden="true" />

      {posters.map((e) => (
        <figure className="ev-poster" key={e.slug}>
          <div className="ev-poster-frame" data-poster={e.poster}>
            <img src={imageUrl(e.poster)} alt="" loading="lazy" />
          </div>
          <figcaption>
            <span className="ev-cap-title">{e.title}</span>
            <span className="ev-cap-date">{e.dateLabel}</span>
          </figcaption>
        </figure>
      ))}

      {Array.from({ length: slots }).map((_, n) => (
        <figure className="ev-poster" key={`slot-${n}`}>
          <div className="ev-poster-frame is-empty">
            <span>poster</span>
          </div>
          <figcaption>Slot</figcaption>
        </figure>
      ))}
    </section>
  );
}
