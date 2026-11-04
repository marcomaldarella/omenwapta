"use client";

import { useEffect, useRef } from "react";

// Marchio OW come due ellissi in movimento continuo: le cover orbitano
// lungo i due anelli (l'"8" del logo), più grandi davanti, più piccole
// dietro. Hover desktop = ingrandisce + info; da mobile la rotazione
// è guidata dallo scroll.

const config = {
  // desktop: infinito ∞ — due anelli 3D affiancati visti di taglio
  leftRadius: 1.0,
  rightRadius: 1.0,
  ringTilt: 0.6, // schiacciamento verticale dell'anello (vista di taglio)
  perspective: 0.46, // forza della prospettiva (davanti grande, dietro piccolo)
  maxTilt: 0.18, // rotazione max della cover lungo l'orbita (rad)
  coverSizeDesktop: 0.2, // lato cover rispetto al raggio (vista ∞)
  coverSizeFront: 0.3, // lato cover rispetto al raggio (vista 8 frontale)
  hoverBoostDesktop: 1.8,
  viewMorphSpeed: 2.6, // velocità del morph tra le viste
  // mobile: 8 verticale, lobi rotondi
  topRadius: 0.68,
  bottomRadius: 1.0,
  overlap: 0.04, // compenetrazione dei due anelli (il pinch del segno)
  heightFill: 0.8,
  widthFill: 0.88,
  coverSize: 0.34, // lato base della cover rispetto al raggio maggiore
  perRing: 24, // cover per anello (il catalogo cicla)
  depthScaleMin: 0.9, // range scala su mobile (niente prospettiva)
  depthScaleMax: 1.1,
  speedTop: 0.1, // rad/s
  speedBottom: -0.08,
  hoverReach: 0.2, // frazione del lato minore
  hoverBoost: 2.1,
  spinSpeed: 2.4, // rad/s del giro 3D in hover
  followSpeed: 7,
  wheelAccel: 0.004, // spinta per unità di wheel (desktop)
  touchAccel: 0.018, // spinta per px di drag (mobile)
  flowMaxVel: 2.2, // rad/s extra massimi
  flowDecay: 0.93, // decadimento della spinta per frame a 60fps
  mobileBreakpoint: 900,
};

export default function MarkCluster({ releases, onHover, view = 0, visible = true }) {
  const canvasRef = useRef(null);
  const hoverRef = useRef(onHover);
  hoverRef.current = onHover;
  const viewRef = useRef(view);
  viewRef.current = view;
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

    const images = releases.map((r) => {
      const img = new Image();
      img.src = r.coverSmall;
      return img;
    });
    const backs = releases.map((r) => {
      if (!r.backSmall) return null;
      const img = new Image();
      img.src = r.backSmall;
      return img;
    });

    // due anelli: catena fitta di cover, il catalogo cicla
    const sprites = [];
    for (let ring = 0; ring < 2; ring++) {
      for (let i = 0; i < config.perRing; i++) {
        sprites.push({
          ring,
          idx: (i + ring * 7) % releases.length,
          angle0: (i / config.perRing) * Math.PI * 2 + ring * (Math.PI / config.perRing),
          boost: 0,
          x: 0,
          y: 0,
          size: 0,
          depth: 0,
          persp: 1,
          rot: 0,
          spin: 0,
        });
      }
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      isMobile = window.innerWidth < config.mobileBreakpoint;
    }

    function onPointerMove(e) {
      if (e.pointerType === "touch") {
        // da mobile il drag verticale fa girare gli anelli
        if (visibleRef.current && mouse.touchY !== undefined) {
          const dy = e.clientY - mouse.touchY;
          if (Math.abs(dy) < 60) flowVel += dy * config.touchAccel;
        }
        mouse.touchY = e.clientY;
        return;
      }
      mouse.clientX = e.clientX;
      mouse.clientY = e.clientY;
      mouse.seen = true;
    }

    function onPointerEnd() {
      mouse.touchY = undefined;
    }

    function onWheel(e) {
      if (!visibleRef.current) return;
      flowVel += e.deltaY * config.wheelAccel;
    }

    function onPointerLeave() {
      mouse.seen = false;
    }

    let last = performance.now();
    const start = last;

    // wheel/drag danno spinta all'orbita, che poi torna in crociera
    let flowVel = 0;
    let flowAngle = 0;

    // switch tra le due viste (0 = 8 frontale, 1 = ∞ 3D), guidato dalla UI
    let viewP = viewRef.current;
    let viewMix = 0;

    function frame(now) {
      if (disposed) return;
      raf = requestAnimationFrame(frame);
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const t = (now - start) / 1000;

      const vw = canvas.clientWidth;
      const vh = canvas.clientHeight;
      const unit = Math.min(vw, vh);

      // posizione mouse relativa al canvas, ricalcolata (resta giusta dopo lo scroll)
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
      const intro = 1 - Math.pow(1 - reveal.value, 3); // ease-out cubico

      flowVel = Math.max(-config.flowMaxVel, Math.min(config.flowMaxVel, flowVel));
      flowVel *= Math.pow(config.flowDecay, dt * 60);
      flowAngle += flowVel * dt;

      // mobile: 8 verticale fisso. desktop: switch tra 8 frontale e ∞ 3D di
      // taglio — la figura ruota nello spazio tra le due viste.
      let r0, r1, c0x, c0y, c1x, c1y, ry0, ry1, perspAmt, tiltAmt, sizeF;
      if (isMobile) {
        const gapRel =
          (config.topRadius + config.bottomRadius) * (1 - config.overlap);
        const totalHRel = gapRel + config.topRadius + config.bottomRadius;
        const totalWRel = 2 * Math.max(config.topRadius, config.bottomRadius);
        const fit = Math.min(
          (vh * config.heightFill) / totalHRel,
          (vw * config.widthFill) / totalWRel,
        );
        r0 = fit * config.topRadius;
        r1 = fit * config.bottomRadius;
        ry0 = r0;
        ry1 = r1;
        c0x = vw / 2;
        c1x = vw / 2;
        const gap = fit * gapRel;
        c0y = vh / 2 - gap / 2;
        c1y = vh / 2 + gap / 2;
        perspAmt = 0;
        tiltAmt = 0;
        sizeF = config.coverSize;
      } else {
        viewP += (viewRef.current - viewP) * Math.min(dt * config.viewMorphSpeed, 1);
        const p = viewP < 0.001 ? 0 : viewP > 0.999 ? 1 : viewP;
        viewMix = p;

        // vista A: 8 frontale, lobi uguali
        const fitF = Math.min(
          (vh * config.heightFill) / (2 + 2 * (1 - config.overlap)),
          (vw * config.widthFill) / 2,
        );
        const gapF = 2 * fitF * (1 - config.overlap);

        // vista B: ∞ 3D di taglio
        const gapRelO =
          (config.leftRadius + config.rightRadius) * (1 - config.overlap);
        const totalWRelO = gapRelO + config.leftRadius + config.rightRadius;
        const totalHRelO =
          2 * Math.max(config.leftRadius, config.rightRadius) * config.ringTilt;
        const fitO = Math.min(
          (vw * config.widthFill) / totalWRelO,
          (vh * config.heightFill) / totalHRelO,
        );
        const gapO = fitO * gapRelO;

        const mix = (a, b) => a + (b - a) * p;
        r0 = mix(fitF, fitO * config.leftRadius);
        r1 = mix(fitF, fitO * config.rightRadius);
        ry0 = mix(fitF, fitO * config.leftRadius * config.ringTilt);
        ry1 = mix(fitF, fitO * config.rightRadius * config.ringTilt);
        c0x = mix(vw / 2, vw / 2 - gapO / 2);
        c1x = mix(vw / 2, vw / 2 + gapO / 2);
        c0y = mix(vh / 2 - gapF / 2, vh / 2);
        c1y = mix(vh / 2 + gapF / 2, vh / 2);
        perspAmt = config.perspective * p;
        tiltAmt = config.maxTilt * p;
        sizeF = mix(config.coverSizeFront, config.coverSizeDesktop);
      }

      const base = Math.max(r0, r1) * sizeF * intro;
      const boostMax = isMobile ? config.hoverBoost : config.hoverBoostDesktop;
      const reach = unit * config.hoverReach;
      const active = !isMobile && mouse.inside && mouse.y <= vh;

      let hovered = null;
      let hoveredDist = Infinity;
      let frontmost = null;

      for (const s of sprites) {
        const first = s.ring === 0;
        const speed = first ? config.speedTop : config.speedBottom;
        const a = s.angle0 + t * speed + flowAngle * Math.sign(speed);
        const rx = first ? r0 : r1;
        const ry = first ? ry0 : ry1;
        const ringCx = first ? c0x : c1x;
        const ringCy = first ? c0y : c1y;

        // orbita 3D: z = sin(a) spinge verso l'osservatore
        const z = Math.sin(a);
        s.x = ringCx + Math.cos(a) * rx;
        s.y = ringCy + z * ry;
        s.depth = (z + 1) / 2; // 1 = davanti
        s.persp = isMobile ? 1 : 1 / (1 - z * perspAmt);
        s.rot = isMobile ? 0 : Math.cos(a) * tiltAmt * (first ? 1 : -1);

        let targetBoost = 0;
        if (active) {
          const d = Math.hypot(s.x - mouse.x, s.y - mouse.y);
          if (d < reach) {
            const n = 1 - (d / reach) * (d / reach);
            targetBoost = n * n;
            if (d < hoveredDist) {
              hoveredDist = d;
              hovered = s;
            }
          }
        }
        s.boost += (targetBoost - s.boost) * Math.min(dt * config.followSpeed, 1);

        // in hover la cover gira in 3D sull'asse verticale (fronte/retro)
        if (s.boost > 0.45) {
          s.spin += dt * config.spinSpeed;
        } else {
          const settled = Math.round(s.spin / (Math.PI * 2)) * Math.PI * 2;
          s.spin += (settled - s.spin) * Math.min(dt * 6, 1);
        }

        const depthScale = isMobile
          ? config.depthScaleMin + (config.depthScaleMax - config.depthScaleMin) * s.depth
          : s.persp;
        s.size = base * depthScale * (1 + s.boost * (boostMax - 1));

        if (!frontmost || s.depth > frontmost.depth) frontmost = s;
      }

      ctx.clearRect(0, 0, vw, vh);

      // dietro prima, davanti dopo; il boost hover vince sulla profondità
      const order = [...sprites].sort(
        (p, q) => p.depth + p.boost * 2 - (q.depth + q.boost * 2),
      );

      for (const s of order) {
        const front = images[s.idx];
        if (!front.complete || !front.naturalWidth) continue;
        const depthDim = 0.32 + 0.68 * s.depth;
        const dim = isMobile
          ? 0.85 + 0.15 * s.depth
          : 0.92 + (depthDim - 0.92) * viewMix;
        ctx.globalAlpha = Math.min(dim * intro + s.boost * 0.6, 1);

        const cos = Math.cos(s.spin);
        const showBack = cos < 0;
        const back = backs[s.idx];
        const img = showBack && back?.complete && back.naturalWidth ? back : front;
        const w = s.size * Math.max(Math.abs(cos), 0.06);

        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(s.rot * (1 - s.boost)); // in hover la cover si raddrizza
        if (showBack && img === front) ctx.scale(-1, 1); // niente retro: fronte specchiato
        ctx.drawImage(img, -w / 2, -s.size / 2, w, s.size);

        // glint da vetro mentre gira
        const glint = Math.abs(Math.sin(s.spin)) * s.boost;
        if (glint > 0.03) {
          const g = ctx.createLinearGradient(-w / 2, -s.size / 2, w / 2, s.size / 2);
          g.addColorStop(0.35, "rgba(255,255,255,0)");
          g.addColorStop(0.5, `rgba(255,255,255,${0.38 * glint})`);
          g.addColorStop(0.65, "rgba(255,255,255,0)");
          ctx.fillStyle = g;
          ctx.fillRect(-w / 2, -s.size / 2, w, s.size);
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;

      // info: hover su desktop, cover frontale su mobile
      const target =
        visibleRef.current ? (active ? hovered : isMobile ? frontmost : null) : null;
      const key = target && (!active || target.boost > 0.15) ? target.idx : null;
      if (key !== lastHoverKey) {
        lastHoverKey = key;
        hoverRef.current?.(key === null ? null : releases[key]);
      }
    }

    resize();
    raf = requestAnimationFrame(frame);
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerLeave);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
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
