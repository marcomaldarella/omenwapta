"use client";

import { useEffect, useRef } from "react";
import path1 from "./path1.json";

// Vista ∞ = porting fedele di gaspoorf/curve-gallery (main.js) in canvas 2D:
// la CAMERA viaggia lungo il path1 esportato da Blender (714 punti, chiuso),
// 500 piani statici con le cover del catalogo ripetute a ciclo, sparsi con
// offset laterale (normale XY del path) e di profondità, formati piccoli e
// misti; quelli vicini alla camera sbocciano (falloff cubico fino a ×14).
// Lo scroll accumula un target che la camera insegue con easing lungo.
// In più rispetto al repo: hover = flip 3D al retro + glint + info.

const config = {
  scale: 16, // il path è in unità Blender, ×16 come nel repo
  total: 500, // piani lungo la curva (il catalogo cicla)
  camZ: 10, // offset camera lungo Z
  fov: 60, // camera prospettica del repo
  focusDist: 5.5, // distanza XY alla quale i piani sbocciano
  maxScale: 14,
  zGate: 11, // esclude i piani troppo lontani in profondità
  lateralRange: 1, // offset laterale ±
  depthRange: 0.75, // offset profondità ±
  sizeMin: 0.18,
  sizeMax: 0.4,
  sens: 0.8, // 0.8 di giro ogni 4 viewport di wheel (dal repo)
  ease: 3.2, // inseguimento camera (quickTo 1s power3.out-like)
  scaleEase: 8, // inseguimento scala dei piani (0.4s power3.out-like)
  cruise: 1 / 110, // giri/s in idle
  fogNear: 12,
  fogFar: 38,
  minDz: 0.8, // cull dietro/addosso alla camera
  hoverBoost: 1.3,
  swayAngle: 0.14, // ±8°: le cover dondolano, non girano mai
  swayHover: 1.6, // in hover l'oscillazione si apre un po'
  followSpeed: 7,
  mobileBreakpoint: 900,
};

export default function MarkCluster({
  releases,
  extraMedia = [],
  onHover,
  onSelect,
  view = 0,
  visible = true,
}) {
  const canvasRef = useRef(null);
  const hoverRef = useRef(onHover);
  hoverRef.current = onHover;
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    let raf = 0;
    let disposed = false;
    let isMobile = false;

    const mouse = { x: -9999, y: -9999, inside: false };
    const reveal = { value: 0 };
    let lastHoverKey = null;
    // la release del piano a fuoco in questo istante (per il click) e il
    // punto di pressione: un click è selezione solo se NON è stato un drag
    let currentRelease = null;
    const press = { x: 0, y: 0, t: 0, on: false };

    /* Nel giro non passano solo le cover. Ogni release può portarsi dietro
       i suoi video, che entrano SUBITO DOPO la sua cover: così restano
       vicini e si leggono come un gruppo. In coda vanno i media sciolti
       (loopMedia), che girano e basta — niente titolo in hover, non
       appartengono a nessun disco e non portano da nessuna parte. */
    const tiles = [];
    for (const r of releases) {
      tiles.push({ kind: "image", src: r.coverSmall, release: r });
      for (const clip of r.clips || []) {
        // GOTCHA (25.11): su Sanity esistono clip con l'asset file VUOTO
        // (upload mai arrivato): url null. Una tile morta non deve entrare
        // nel giro — occupava slot del ciclo e "mancavano le cover".
        if (!clip?.url) continue;
        tiles.push({
          kind: "video",
          src: clip.url,
          poster: clip.poster || r.coverSmall,
          release: r,
        });
      }
    }
    for (const m of extraMedia) {
      if (!m?.video && !m?.image) continue;
      tiles.push({
        kind: m.video ? "video" : "image",
        src: m.video || m.image,
        poster: m.image || null,
        release: null, // media sciolto: in hover non compare niente
      });
    }

    // un video è pronto solo da HAVE_CURRENT_DATA in su: prima si disegna
    // il fermo immagine, se c'è, altrimenti si salta il piano
    const media = tiles.map((tile) => {
      if (tile.kind === "image") {
        const img = new Image();
        // LAZY (03.12): la src parte da armMedia() — alla prima apertura
        // della scena o dopo qualche secondo di quiete. Al mount della home
        // questa scena e' nascosta e scaricava ~8 MB di cover+video.
        return { tile, img, video: null, arm: () => { img.src = tile.src; } };
      }
      const video = document.createElement("video");
      // l'ORDINE conta: Safari decide la policy di autoplay nell'istante in
      // cui arriva la `src`. Se in quel momento il video non risulta gia'
      // muto e inline, il play nasce bloccato e non si riprende piu'.
      // La property da sola non basta: serve anche l'attributo.
      video.muted = true;
      video.defaultMuted = true;
      video.setAttribute("muted", "");
      video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.setAttribute("webkit-playsinline", "");
      // NIENTE autoplay: il play lo decide il gate sulla visibilita', altrimenti
      // tornano accesi decine di decoder su una scena che non si sta guardando
      video.loop = true;
      video.preload = "auto";
      // niente crossOrigin: la tela non viene mai riletta con getImageData,
      // mentre la richiesta con CORS sul CDN puo' fallire in silenzio e
      // lasciare il video fermo sul poster (stessa scelta fatta per le cover)
      // (la src arriva da armMedia(), DOPO gli attributi: l'ordine che
      // Safari pretende resta rispettato)
      // autoplay robusto: se la scena era gia' visibile quando il file
      // arriva, il play parte da qui (il gate su `visible` scatta solo al
      // CAMBIO di stato e un video lento restava fermo sul poster).
      // Piu' eventi perche' a seconda del browser ne arriva solo uno.
      const wake = () => {
        if (lastVideoState && video.paused) video.play().catch(() => {});
      };
      for (const ev of ["loadeddata", "canplay", "canplaythrough", "suspend"]) {
        video.addEventListener(ev, wake);
      }
      let img = null;
      if (tile.poster) {
        img = new Image();
      }
      return {
        tile,
        img,
        video,
        arm: () => {
          if (img) img.src = tile.poster;
          video.src = tile.src;
        },
      };
    });

    const hasVideo = media.some((m) => m.video);
    let lastVideoState = null;
    let videoRetry = 0;

    // il caricamento vero dei media: una volta sola, alla prima apertura
    // della scena oppure dopo 6s di quiete (cosi' lo switch resta istantaneo
    // ma la home non paga il peso all'arrivo)
    let mediaArmed = false;
    const armMedia = () => {
      if (mediaArmed) return;
      mediaArmed = true;
      for (const m of media) m.arm();
    };
    const armTimer = setTimeout(armMedia, 6000);

    // path1 scalato; 714 punti densi → interpolazione lineare sul poligono chiuso
    const pts = path1.map(([x, y, z]) => [
      x * config.scale,
      y * config.scale,
      z * config.scale,
    ]);
    const N = pts.length;

    function pointAt(t) {
      const ft = (((t % 1) + 1) % 1) * N;
      const i = Math.floor(ft) % N;
      const j = (i + 1) % N;
      const f = ft - Math.floor(ft);
      const a = pts[i];
      const b = pts[j];
      return {
        x: a[0] + (b[0] - a[0]) * f,
        y: a[1] + (b[1] - a[1]) * f,
        z: a[2] + (b[2] - a[2]) * f,
      };
    }

    // normale XY del path (come getCurveFrame del repo: nx=-ty, ny=tx)
    function normalAt(t) {
      const p0 = pointAt(t);
      const p1 = pointAt(t + 1 / N);
      const tx = p1.x - p0.x;
      const ty = p1.y - p0.y;
      const len = Math.hypot(tx, ty) || 1;
      return { nx: -ty / len, ny: tx / len };
    }

    let curveLength = 0;
    for (let i = 0; i < N; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % N];
      curveLength += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    }
    const focusTGate = (config.focusDist * 1.5) / curveLength;

    // rand deterministico per piano (niente Math.random a ogni mount)
    const rand = (i, salt) => {
      const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
      return v - Math.floor(v);
    };

    // 500 piani statici lungo la curva, cover ripetute a ciclo
    const sprites = [];
    for (let i = 0; i < config.total; i++) {
      const t = i / config.total;
      const p = pointAt(t);
      const { nx, ny } = normalAt(t);
      const lat = (rand(i, 1) * 2 - 1) * config.lateralRange;
      sprites.push({
        idx: (i * 7) % tiles.length,
        t,
        wx: p.x + nx * lat,
        wy: p.y + ny * lat,
        wz: p.z + (rand(i, 2) * 2 - 1) * config.depthRange,
        size: config.sizeMin + rand(i, 3) * (config.sizeMax - config.sizeMin),
        scale: 1,
        boost: 0,
        spin: 0,
        phase: rand(i, 4) * Math.PI * 2,
        swaySpeed: 0.5 + rand(i, 5) * 0.45,
        x: 0,
        y: 0,
        px: 0,
        dz: 1,
        dist3: 0,
      });
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      isMobile = window.innerWidth < config.mobileBreakpoint;
    }

    // scroll: accumula un target, la camera lo insegue (SENSITIVITY dal repo)
    let targetT = 0;
    let camT = 0;

    function onWheel(e) {
      if (!visibleRef.current) return;
      targetT += e.deltaY * (config.sens / (window.innerHeight * 4));
    }

    function onPointerMove(e) {
      if (e.pointerType === "touch") {
        if (visibleRef.current && mouse.touchY !== undefined) {
          const dy = e.clientY - mouse.touchY;
          if (Math.abs(dy) < 60)
            targetT += dy * (config.sens / (window.innerHeight * 2));
        }
        mouse.touchY = e.clientY;
        return;
      }
      mouse.clientX = e.clientX;
      mouse.clientY = e.clientY;
      mouse.seen = true;
    }

    function onPointerDown(e) {
      if (e.button !== undefined && e.button !== 0) return;
      press.on = true;
      press.x = e.clientX;
      press.y = e.clientY;
      press.t = performance.now();
    }

    function onPointerEnd(e) {
      mouse.touchY = undefined;
      if (!press.on) return;
      press.on = false;
      // selezione: pressione breve e ferma sul piano a fuoco — un drag
      // (>6px, gotcha pointerCapture) o una pausa lunga non navigano
      const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y);
      if (
        visibleRef.current &&
        currentRelease &&
        moved < 6 &&
        performance.now() - press.t < 600
      )
        selectRef.current?.(currentRelease);
    }

    function onPointerLeave() {
      mouse.seen = false;
    }

    let last = performance.now();

    function frame(now) {
      if (disposed) return;
      raf = requestAnimationFrame(frame);
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      if (!mediaArmed && visibleRef.current) armMedia();

      const vw = canvas.clientWidth;
      const vh = canvas.clientHeight;
      const unit = Math.min(vw, vh);
      const f = vh * 0.866; // focale per fov 60

      if (mouse.seen) {
        const rect = canvas.getBoundingClientRect();
        mouse.x = mouse.clientX - rect.left;
        mouse.y = mouse.clientY - rect.top;
        mouse.inside =
          mouse.x >= 0 && mouse.y >= 0 && mouse.x <= rect.width && mouse.y <= rect.height;
      } else {
        mouse.inside = false;
      }

      reveal.value = Math.min(reveal.value + dt / 1.2, 1);
      const intro = 1 - Math.pow(1 - reveal.value, 3);

      // i video girano solo mentre questa scena è davvero a schermo: fuori
      // sono decine di decoder accesi per niente
      if (hasVideo && visibleRef.current !== lastVideoState) {
        lastVideoState = visibleRef.current;
        for (const m of media) {
          if (!m.video) continue;
          if (lastVideoState) m.video.play().catch(() => {});
          else m.video.pause();
        }
      }
      // ...e un richiamo ogni mezzo secondo finche' la scena e' a schermo:
      // il gate sopra scatta SOLO al cambio di stato, quindi un video che si
      // era impuntato (play rifiutato, decoder sospeso, rete lenta) restava
      // fermo sul poster per sempre. Costa un giro su pochi elementi.
      if (hasVideo && lastVideoState) {
        videoRetry += dt;
        if (videoRetry > 0.5) {
          videoRetry = 0;
          for (const m of media) {
            if (m.video && m.video.paused) m.video.play().catch(() => {});
          }
        }
      }

      // scena nascosta: niente fisica né disegno — il gate dei video qui
      // sopra è già passato (li mette in pausa), il loop resta vivo a
      // costo zero e riparte al rientro senza salti (dt è clampato)
      if (!visibleRef.current) return;

      // crociera lenta + inseguimento easato del target
      targetT += dt * config.cruise;
      camT += (targetT - camT) * (1 - Math.exp(-dt * config.ease));

      // inversione come nel repo: scroll giù = avanti lungo la curva
      const t = (((1 - camT) % 1) + 1) % 1;
      const cam = pointAt(t);
      const cz = cam.z + config.camZ;

      const active = !isMobile && mouse.inside;
      let hovered = null;
      let hoveredDist = Infinity;
      let frontmost = null;

      for (const s of sprites) {
        const dz = cz - s.wz;
        s.dz = dz;
        if (dz < config.minDz) {
          s.px = 0;
          continue;
        }
        const k = f / dz;
        s.x = vw / 2 + (s.wx - cam.x) * k;
        s.y = vh / 2 - (s.wy - cam.y) * k;

        // fuoco come nel repo: vicino lungo il path + in XY + dentro il gate z
        let dtp = Math.abs(s.t - t);
        if (dtp > 0.5) dtp = 1 - dtp;
        const dx = cam.x - s.wx;
        const dy = cam.y - s.wy;
        const distXY = Math.hypot(dx, dy);
        const inZone =
          dtp < focusTGate && Math.abs(dz) < config.zGate && distXY < config.focusDist;
        const fo = inZone ? 1 - distXY / config.focusDist : 0;
        const targetScale = 1 + fo * fo * fo * (config.maxScale - 1);
        s.scale += (targetScale - s.scale) * Math.min(dt * config.scaleEase, 1);

        s.px = s.size * s.scale * k;
        s.dist3 = Math.hypot(distXY, dz);

        // hover solo sui piani già a fuoco
        let targetBoost = 0;
        if (active && s.scale > 2) {
          const d = Math.hypot(s.x - mouse.x, s.y - mouse.y);
          if (d < s.px / 2 + unit * 0.04) {
            targetBoost = 1;
            if (d < hoveredDist) {
              hoveredDist = d;
              hovered = s;
            }
          }
        }
        s.boost += (targetBoost - s.boost) * Math.min(dt * config.followSpeed, 1);

        // le cover non girano mai: oscillano appena sull'asse verticale,
        // ognuna con la sua fase perché non respirino all'unisono
        s.phase += dt * s.swaySpeed;
        s.spin =
          Math.sin(s.phase) * config.swayAngle * (1 + s.boost * config.swayHover);

        if (!frontmost || s.scale > frontmost.scale) frontmost = s;
      }

      ctx.clearRect(0, 0, vw, vh);

      // lontano prima, vicino dopo; fuoco e hover vincono sulla profondità
      const order = [...sprites].sort(
        (a, b) => b.dz - a.dz + (a.scale - b.scale) * 0.6 + (a.boost - b.boost) * 100,
      );

      for (const s of order) {
        if (s.px < 2) continue;
        const slot = media[s.idx];
        // il video si disegna appena ha un fotogramma; prima tocca al fermo
        // immagine, e se non c'è nemmeno quello il piano salta il suo turno
        const front =
          slot.video && slot.video.readyState >= 2
            ? slot.video
            : slot.img && slot.img.complete && slot.img.naturalWidth
              ? slot.img
              : null;
        if (!front) continue;
        if (
          s.x + s.px / 2 < -40 ||
          s.x - s.px / 2 > vw + 40 ||
          s.y + s.px / 2 < -40 ||
          s.y - s.px / 2 > vh + 40
        )
          continue;

        // velo di profondità (la "fog" del repo, ma verso il nero)
        const fog = Math.max(
          0.1,
          Math.min(1, 1 - (s.dist3 - config.fogNear) / (config.fogFar - config.fogNear)),
        );
        ctx.globalAlpha = Math.min(fog * intro + s.boost * 0.5, 1);

        const size = s.px * (1 + s.boost * (config.hoverBoost - 1));
        // FORMATO NATIVO, mai tagliato ne' schiacciato (25.11): i video
        // sono verticali — il piano si adatta all'aspect del media dentro
        // il box `size` (verticale: altezza piena, larghezza in proporzione)
        const mw = front.videoWidth || front.naturalWidth || 1;
        const mh = front.videoHeight || front.naturalHeight || 1;
        const ar = mw / Math.max(mh, 1);
        const bw = ar >= 1 ? size : size * ar;
        const bh = ar >= 1 ? size / ar : size;
        // il dondolio non arriva mai al profilo: il coseno resta positivo
        const w = bw * Math.cos(s.spin);

        ctx.save();
        ctx.translate(s.x, s.y);

        // ---- SPESSORE ------------------------------------------------------
        // I piani erano fogli: larghezza che si accorcia col dondolio e
        // nient'altro, quindi a tre quarti sparivano in una riga. Un oggetto
        // ha un FIANCO, e il fianco e' largo esattamente quanto il seno di
        // quello che la faccia perde col coseno — e' la stessa rotazione
        // vista dall'altro lato. Si disegna PRIMA, dal lato verso cui il
        // piano si gira, cosi' la faccia gli si appoggia sopra.
        const sp = Math.sin(s.spin);
        const T = Math.max(0.6, bw * 0.03);
        const side = Math.abs(sp) * T;
        if (side > 0.7) {
          const dir = sp >= 0 ? 1 : -1;
          const x0 = dir > 0 ? w / 2 : -w / 2 - side;
          const gs = ctx.createLinearGradient(x0, 0, x0 + side, 0);
          // il fianco non e' una tinta: raccoglie luce sullo spigolo e
          // rientra in ombra verso il fondo
          gs.addColorStop(0, `rgba(188,184,176,${0.5 * fog})`);
          gs.addColorStop(0.35, `rgba(96,93,89,${0.52 * fog})`);
          gs.addColorStop(1, `rgba(18,17,16,${0.6 * fog})`);
          ctx.fillStyle = gs;
          // un filo di rastremazione in alto: il fianco di un oggetto visto
          // dall'alto non e' un rettangolo perfetto
          const taper = bh * 0.012 * Math.abs(sp);
          ctx.beginPath();
          ctx.moveTo(x0, -bh / 2 + taper);
          ctx.lineTo(x0 + side, -bh / 2);
          ctx.lineTo(x0 + side, bh / 2);
          ctx.lineTo(x0, bh / 2 - taper);
          ctx.closePath();
          ctx.fill();
        }

        ctx.drawImage(front, -w / 2, -bh / 2, w, bh);

        // ---- VETRO ---------------------------------------------------------
        // Una lastra sopra la stampa: non un riflesso disegnato, ma le tre
        // cose che fanno il vetro — la luce che scivola lungo l'inclinazione,
        // lo spigolo che la raccoglie in una riga netta, e il bordo che
        // rientra in ombra. Tutto legato al dondolio, quindi vive.
        if (size > 26) {
          const tilt = Math.sin(s.phase) * 0.5 + 0.5;
          const gv = ctx.createLinearGradient(-w / 2, -bh / 2, w / 2 + w * 0.3, bh / 2);
          gv.addColorStop(0, `rgba(255,255,255,${0.1 * fog})`);
          gv.addColorStop(Math.max(0.08, 0.52 * tilt), "rgba(255,255,255,0)");
          gv.addColorStop(1, `rgba(255,255,255,${0.045 * fog})`);
          ctx.fillStyle = gv;
          ctx.fillRect(-w / 2, -bh / 2, w, bh);
          // lo spigolo che prende luce: dal lato OPPOSTO al fianco, cioe'
          // quello che si sta girando verso di noi
          const lead = sp >= 0 ? -w / 2 : w / 2 - Math.max(0.6, w * 0.006);
          ctx.fillStyle = `rgba(255,255,255,${0.2 * fog})`;
          ctx.fillRect(lead, -bh / 2, Math.max(0.6, w * 0.006), bh);
        }

        // glint da vetro, segue il dondolio
        const glint = Math.abs(Math.sin(s.phase)) * s.boost;
        if (glint > 0.03) {
          const g = ctx.createLinearGradient(-w / 2, -bh / 2, w / 2, bh / 2);
          g.addColorStop(0.35, "rgba(255,255,255,0)");
          g.addColorStop(0.5, `rgba(255,255,255,${0.38 * glint})`);
          g.addColorStop(0.65, "rgba(255,255,255,0)");
          ctx.fillStyle = g;
          ctx.fillRect(-w / 2, -bh / 2, w, bh);
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;

      // info: hover su desktop, piano a fuoco su mobile
      const mobileFocus = frontmost && frontmost.scale > 3 ? frontmost : null;
      const target = visibleRef.current
        ? active
          ? hovered
          : isMobile
            ? mobileFocus
            : null
        : null;
      // i media sciolti non hanno una release: su di loro non compare nulla
      const key = target ? target.idx : null;
      currentRelease = key === null ? null : tiles[key].release;
      canvas.dataset.focus = currentRelease ? "1" : "";
      if (key !== lastHoverKey) {
        lastHoverKey = key;
        hoverRef.current?.(currentRelease);
      }
    }

    resize();
    raf = requestAnimationFrame(frame);
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerEnd, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerLeave);

    return () => {
      disposed = true;
      clearTimeout(armTimer);
      cancelAnimationFrame(raf);
      for (const m of media) {
        if (!m.video) continue;
        m.video.pause();
        m.video.removeAttribute("src");
        m.video.load();
      }
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("wheel", onWheel);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [releases]);

  return (
    <canvas
      ref={canvasRef}
      className={`mark-cluster ${visible ? "" : "is-hidden"}`}
      aria-hidden="true"
    />
  );
}
