"use client";

// ---------------------------------------------------------------------------
//  IL TERRAIN DI A|V, COPIATO UGUALE E DA SOLO.
//
//  Niente dischi, niente nostra scena, niente nostra camera: qui c'e' SOLO il
//  terreno, raymarchato come lo fa A|V (non una mesh con sopra il suo shader).
//  Serve a vedere se la materia e' quella giusta prima di montarla altrove.
//
//  Sorgente: ~/Library/Application Support/AV Installer/build/index.html
//    shader LAND          3881-3963
//    marcia dell'heightfield  3933-3939 + stDraw 3975-3982
//    draw e uniform       4068-4101
//  I blocchi della materia (altezza, luce, cielo, grading) sono gia' portati
//  in ../../components/ReleaseTerrain/avTerrain.js con le citazioni di riga:
//  qui si aggiunge quello che li' non serviva, cioe' LA MARCIA e la CAMERA.
//
//  Il resto (i dischi, l'interazione) si aggiunge dopo, su questa base.
// ---------------------------------------------------------------------------

import { useEffect, useRef } from "react";
import { notFound } from "next/navigation";
import {
  AV,
  AV_UNIT,
  AV_HEIGHT_GLSL,
  AV_LAND_GLSL,
  AV_GRADE_FS,
  avGradeUniforms,
  avGrounds,
  detailTexture,
  loadGround,
  noiseTexture,
  sunDir,
} from "@/components/ReleaseTerrain/avTerrain";

// qui il terreno e' il soggetto: la maschera che in scena spiana il suolo
// sotto la fila di dischi non deve esistere
const RELIEF_PIENO = /* glsl */ `
float owRelief(vec2 w){ return 1.; }
float owRidgeH(vec2 w){ return 0.; }
float owMegaGate(vec2 w){ return 0.; }
`;

const VERT = /* glsl */ `
out vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;

const FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
out vec4 fragColor;
in vec2 vUv;

uniform vec2 uRes;
uniform vec3 uRo, uFw, uRt, uUp;
// mh = amp + mac: l'ampiezza totale del rilievo, serve alla nebbia di valle
uniform float uMh;

${RELIEF_PIENO}
${AV_HEIGHT_GLSL}
${AV_LAND_GLSL}

// ---------------------------------------------------------------------------
//  LA MARCIA (index.html:3933-3939)
//  Un heightfield non si marcia con la distanza di un solido: si confronta la
//  quota del raggio con quella del terreno e si avanza di un passo che cresce
//  con t. TM = 11 unita' di mondo, 110 passi, poi 6 bisezioni per riportare il
//  colpo sulla superficie vera.
// ---------------------------------------------------------------------------
#define TM 11.
#define STEPS 110

bool marcia(vec3 ro, vec3 rd, out float tHit){
  float t = .004;
  float tPrev = t;
  // index.html:3934 — il raggio che parte SOPRA tutto comincia dove entra
  // nella fascia di quota del terreno: senza questo salto i 110 passi si
  // consumano nel vuoto e il lontano non viene mai raggiunto
  if (ro.y > uMh && rd.y < 0.) { t = max(t, (ro.y - uMh) / (-rd.y) - .01); tPrev = t; }
  for (int i = 0; i < STEPS; i++){
    vec3 p = ro + rd * t;
    // ... e il raggio che e' risalito sopra tutto non incontrera' piu' nulla
    if (p.y > uMh && rd.y >= 0.) break;
    float lo = log2(max(1., t * uPx * uTS));
    float d = p.y - H(p.xz * uSc, lo);     // sopra il terreno = positiva
    if (d < 0.){
      // bisezione sul segno: il colpo torna sulla superficie
      float a = tPrev, b = t;
      for (int k = 0; k < 6; k++){
        float m = (a + b) * .5;
        vec3 q = ro + rd * m;
        float lm = log2(max(1., m * uPx * uTS));
        if (q.y - H(q.xz * uSc, lm) < 0.) b = m; else a = m;
      }
      tHit = (a + b) * .5;
      return true;
    }
    tPrev = t;
    // index.html:3936 — passo legato alla distanza dalla superficie E a t
    t += max(.0015 + t * .0022, d * .55);
    if (t > TM) break;
  }
  tHit = TM;
  return false;
}

void main(){
  // index.html:3911 — q = (vUv*2.-1.)*vec2(aspect,1.): il quadro va da -1 a 1
  // in VERTICALE, non da -.5 a .5. Con la meta' il FOV usciva 40 gradi invece
  // di 73 e l'ORIZZONTE finiva sopra il bordo alto: niente cielo, terreno
  // fino in cima e tutto letto di striscio.
  vec2 q = (vUv * 2. - 1.) * vec2(uRes.x / uRes.y, 1.);

#ifdef DBG_H
  // prova: la heightmap disegnata di piatto, senza marcia. Se qui e' nera
  // o uniforme, il problema e' il caricamento della mappa, non il raymarch.
  vec2 duv = vUv * 2.;
  float hRaw = textureLod(uHa, duv, 0.).r;
  float hA   = Ha(duv, 0.);
  float hTot = H(duv, 0.);
  fragColor = vec4(hRaw, hA * 10., hTot * 10. + .5, 1.);
  return;
#endif

  // index.html:3913 — fw*1.35: FOV verticale 2*atan(1/1.35) = 73.1 gradi
  vec3 rd = normalize(uFw * 1.35 + uRt * q.x + uUp * q.y);

  vec3 col;
  float t;
  if (marcia(uRo, rd, t)){
    AvLand L = avLand(uRo + rd * t, rd, t, 1.);
    col = L.col;
#ifdef DBG_L
    // prova: il colpo esiste? e quanto vale la luce prima di fog e grading?
    fragColor = vec4(vec3(t / TM, length(L.col), 0.), 1.);
    return;
#endif
#ifdef DBG_N
    // la normale del terreno come colore: se e' uniforme (tutto verde) il
    // rilievo non arriva, e il problema e' la SCALA della heightmap
    {
      vec3 P2 = uRo + rd * t;
      vec2 uv2 = P2.xz * uSc;
      float lo2 = log2(max(1., t * uPx * uTS));
      float e2 = max(1. / uTS, t * uPx * 1.5);
      float hx2 = H(uv2 + vec2(e2, 0.), lo2) - H(uv2 - vec2(e2, 0.), lo2);
      float hz3 = H(uv2 + vec2(0., e2), lo2) - H(uv2 - vec2(0., e2), lo2);
      vec3 n2 = normalize(vec3(-hx2, 2. * e2 / uSc, -hz3));
      fragColor = vec4(n2 * .5 + .5, 1.);
      return;
    }
#endif
  } else {
#ifdef DBG_L
    fragColor = vec4(0., 0., 1., 1.);   // blu = il raggio e' uscito
    return;
#endif
    // index.html:3914 — niente cielo, solo una banda sottile all'orizzonte
    float hz = exp(-pow(max(0., rd.y + .02) * 14., 2.)) * .06;
    col = uHaze * hz;
    t = TM;
  }

  // nebbia di valle e fog stanno GIA' dentro avLand (avTerrain.js:385-389,
  // index.html:3960-3962): qui li rifacevo una seconda volta e l'estinzione
  // andava al quadrato — ecco perche' restava tutto nero anche col cielo.
  // Al raggio che esce senza colpire il fog va applicato a mano.
  if (t >= TM - .001) {
    float sc2 = pow(max(0., dot(rd, uL)), 5.);
    float fog = exp(-max(0., t - .1) * .32);
    col = col * fog + uHaze * (1. - fog) * (.025 + .08 * sc2);
  }

  fragColor = vec4(col, 1.);
}
`;

export default function TerrainSolo() {
  // lab di sviluppo: in produzione non esiste (le heightmap full-size che
  // usa non si deployano, vedi .vercelignore — il sito usa le 512)
  if (process.env.NODE_ENV === "production") notFound();
  const hostRef = useRef(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let vivo = true;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      const { EffectComposer } = await import(
        "three/examples/jsm/postprocessing/EffectComposer.js"
      );
      const { ShaderPass } = await import(
        "three/examples/jsm/postprocessing/ShaderPass.js"
      );
      const { RenderPass } = await import(
        "three/examples/jsm/postprocessing/RenderPass.js"
      );
      if (!vivo) return;

      const renderer = new THREE.WebGLRenderer({ antialias: false });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      // index.html:2058 — il clear non e' nero puro
      renderer.setClearColor(AV.CLEAR, 1);
      host.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.Camera();

      // ---- i cinque suoli --------------------------------------------------
      // A|V li carica uno alla volta, a 700 ms di distanza, e ognuno entra in
      // gioco appena e' pronto (index.html:4037): decodificare una mappa e
      // costruirne gli 11 livelli costa ~230 ms, tutte insieme sarebbero due
      // secondi di pagina ferma. Qui lo stesso: si parte col primo e gli
      // altri si aggiungono alla fila mentre gia' si vola.
      // index.html:4098 — uA e' l'ESPOSIZIONE del terreno. A|V la tiene a 1 e
      // il suo suolo infatti brucia (chiave x4.1 su una pietra quasi bianca).
      // Da noi la pietra e' antracite: a 0.42 le creste al sole arrivano a tre
      // quarti di scala e le mezzetinte restano leggibili.
      const ESP = +(new URLSearchParams(location.search).get("a") || 0.42);
      const META = await fetch("/terrain/grounds.json").then((r) => r.json());
      const suoli = avGrounds({
        // tempi nativi (30 s di sosta, 8 s di passaggio); con ?hold= e ?cross=
        // si accorciano per guardare il cambio senza aspettare
        hold: +(new URLSearchParams(location.search).get("hold") || 30),
        cross: +(new URLSearchParams(location.search).get("cross") || 8),
      });
      const ground = await loadGround(THREE, `/terrain/${META.grounds[0].file}`, META.grounds[0]);
      if (!vivo) return;
      suoli.add(ground);
      (async () => {
        for (let i = 1; i < META.grounds.length; i++) {
          await new Promise((r) => setTimeout(r, 700));
          if (!vivo) return;
          try {
            suoli.add(await loadGround(THREE, `/terrain/${META.grounds[i].file}`, META.grounds[i]));
          } catch (e) {
            console.warn("[terrain] suolo", i, "non caricato", e);
          }
        }
      })();

      const uniforms = {
        uRes: { value: new THREE.Vector2(1, 1) },
        uRo: { value: new THREE.Vector3() },
        uFw: { value: new THREE.Vector3(0, 0, -1) },
        uRt: { value: new THREE.Vector3(1, 0, 0) },
        uUp: { value: new THREE.Vector3(0, 1, 0) },
        uHa: { value: ground.hTex },
        uAa: { value: ground.aTex },
        uHb: { value: ground.hTex },
        uAb: { value: ground.aTex },
        uBl: { value: 0 },
        uAmpB: { value: AV.AMP },
        uNz: { value: noiseTexture(THREE) },
        // la pietra fine, isotropa (vedi detailTexture): con la heightmap al
        // suo posto il dettaglio ravvicinato faceva coste
        uDh: { value: null },
        uDa: { value: null },
        uTD: { value: 512 },
        uPan: { value: new THREE.Vector2() },
        uAmp: { value: AV.AMP },
        uMac: { value: AV.MAC },
        uMh: { value: AV.MH },
        uSc: { value: AV.SC },
        uHL: { value: AV.HL },
        // ZERO: A|V non centra il terreno sullo zero, ci porta sopra la
        // CAMERA (cy = picco locale + clearance). Il centraggio serve solo
        // nella scena dei dischi, dove la quota degli oggetti e' fissa.
        uH0: { value: 0 },
        uAV: { value: AV_UNIT },
        uTS: { value: AV.TS },
        uPx: { value: 1.4 / 800 },
        uFoc: { value: 0.604 },
        uDk: { value: 1 },
        // index.html:4098 — uA e' l'ESPOSIZIONE del terreno. A|V la tiene a 1
        // e il suo suolo infatti brucia (la chiave vale x4.1 su una pietra
        // quasi bianca). Da noi la pietra e' antracite e il quadro e' scuro:
        // a 0.42 le creste al sole arrivano a tre quarti di scala e le
        // mezzetinte restano leggibili invece di appiattirsi sul bianco.
        uA: { value: ESP },
        uDs: { value: AV.DS },
        uT: { value: 0 },
        uWd: { value: new THREE.Vector2(0, 0) },
        uTint: { value: new THREE.Vector3(...AV.TINT) },
        uHaze: { value: new THREE.Vector3(...AV.HAZE) },
        uAcc: { value: new THREE.Vector3(...AV.ACC) },
        uL: { value: new THREE.Vector3(0, 0.3, 1) },
        uArcR: { value: 1 },
        uShelfIn: { value: 0 },
        uShelfOut: { value: 1 },
      };

      const det = detailTexture(THREE, 512);
      uniforms.uDh.value = det.hTex;
      uniforms.uDa.value = det.aTex;

      const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        defines: (() => {
          const d = {};
          const qq = new URLSearchParams(location.search);
          if (qq.has("nofog")) d.NOFOG = 1;
          if (qq.has("dbgh")) d.DBG_H = 1;
          if (qq.has("dbgl")) d.DBG_L = 1;
          if (qq.has("dbgn")) d.DBG_N = 1;
          return d;
        })(),
        uniforms,
        vertexShader: VERT,
        fragmentShader: FRAG,
        depthTest: false,
        depthWrite: false,
      });
      scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));

      const composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      // le uniform del grading sono una decina: passandone tre, le altre
      // valgono ZERO — con uExp a 0 esce nero, con uCon/uSat a 0 esce grigio
      // piatto. Sono esattamente i due sintomi visti qui.
      const grade = new ShaderPass({
        // niente encode: qui dentro c'e' solo A|V, che lavora in valori da
        // schermo (vedi avTerrain.js)
        uniforms: avGradeUniforms(THREE, { uSrgb: { value: 0 } }),
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.,1.); }`,
        fragmentShader: AV_GRADE_FS,
      });
      const q = new URLSearchParams(location.search);
      if (!q.has("raw")) composer.addPass(grade);
      if (q.has("nofog")) uniforms.uNoFog = { value: 1 };

      const resize = () => {
        const w = host.clientWidth || window.innerWidth;
        const h = host.clientHeight || window.innerHeight;
        renderer.setSize(w, h, false);
        composer.setSize(w, h);
        uniforms.uRes.value.set(w, h);
        grade.uniforms.uRes.value.set(w, h);
        // index.html:3928 — px = 1.4/altezza in pixel
        uniforms.uPx.value = 1.4 / h;
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(host);

      // ---- la camera nativa (index.html:4082-4090) --------------------------
      //   pitch .1 + dtl/100*.62 con dtl=44  ->  0.373 rad = 21.4 gradi in giu'
      //   quota = picco locale + clr, con clr = .012 + (dz/100)^3*.34, dz=78
      //   la camera avanza piano: ATL.la += dt*.03
      const PITCH = 0.373;
      const CLR = 0.173;
      // index.html:4086 — la quota NON e' una costante: e' il PICCO del
      // terreno campionato in 9 punti davanti alla camera (cinque vicini,
      // quattro piu' lontani che contano meno) piu' la clearance, e ci va
      // dietro easata — veloce a salire (x6) e lenta a scendere (x1.2),
      // cosi' scavalca le creste e poi plana nelle valli. E' questo a dare
      // il volo, e a tenere l'orizzonte dove deve stare.
      // index.html:4087 — i cinque campioni vicini leggono l'altezza vera, i
      // quattro lontani si accontentano di meta' ampiezza: la camera deve
      // scavalcare la cresta che ha davanti, non quella all'orizzonte.
      // Durante un passaggio legge i DUE suoli dissolti, altrimenti la
      // camera resterebbe alla quota del paesaggio di prima mentre sotto ne
      // cresce un altro — e lo attraverserebbe.
      const picco = (g, px, pz, yw) => {
        let pk = 0;
        const fine = (gr, x, z) => gr.sample(gr.hMip, x, z, 0) * AV.AMP;
        for (let i = 0; i < 9; i++) {
          const f = i < 5 ? i * 0.03 : 0.12 + (i - 4) * 0.07;
          const x = (px + Math.sin(yw) * f) * AV.SC;
          const z = (pz + Math.cos(yw) * f) * AV.SC;
          const k = i < 5 ? 1 : 0.92 - i * 0.04;
          const hA = (i < 5 ? fine(g.A, x, z) : AV.AMP * 0.5) + g.A.Mc(x, z) * k;
          const h = g.e ? hA + ((i < 5 ? fine(g.B, x, z) : AV.AMP * 0.5) + g.B.Mc(x, z) * k - hA) * g.e : hA;
          pk = Math.max(pk, h);
        }
        return pk;
      };
      let cx = 0;
      let cz = 0;
      let cy = picco(suoli.step(0), 0, 0, 0) + CLR;
      let yaw = 0;
      let tempo = 0;
      let last = performance.now();
      const sole = new THREE.Vector3();
      let raf = 0;

      const frame = (now) => {
        raf = requestAnimationFrame(frame);
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        tempo += dt;
        yaw += dt * 0.03;

        // index.html:3912, verbatim (lo sguardo va verso +z, non -z: e' la
        // stessa terna con cui avanza la camera qui sotto)
        const cp = Math.cos(PITCH);
        const fw = uniforms.uFw.value.set(Math.sin(yaw) * cp, -Math.sin(PITCH), Math.cos(yaw) * cp);
        const rt = uniforms.uRt.value.set(Math.cos(yaw), 0, -Math.sin(yaw)).normalize();
        uniforms.uUp.value.crossVectors(fw, rt);

        // index.html:4085 — avanza di sp per secondo lungo lo sguardo
        // (sp = .01 al minimo del comando 'speed'; qui una crociera tranquilla)
        // ---- quale suolo c'e' adesso, e quanto siamo dentro al cambio ----
        const g = suoli.step(dt);
        uniforms.uHa.value = g.A.hTex;
        uniforms.uAa.value = g.A.aTex;
        uniforms.uHb.value = g.B.hTex;
        uniforms.uAb.value = g.B.aTex;
        uniforms.uBl.value = g.e;
        // index.html:4101 — anche la CROSTA passa da un suolo all'altro: la
        // lava e' incrostata (1.15), le dune quasi lisce (.4)
        uniforms.uDk.value = g.dk;
        uniforms.uA.value = ESP * g.exp;

        const SP = 0.035;
        cx += Math.sin(yaw) * SP * dt;
        cz += Math.cos(yaw) * SP * dt;
        const cyT = picco(g, cx, cz, yaw) + CLR;
        cy += (cyT - cy) * Math.min(1, dt * (cyT > cy ? 6 : 1.2));
        uniforms.uRo.value.set(cx, cy, cz);

        uniforms.uT.value = tempo;
        // il contatore dei fotogrammi RIENTRA ogni 512: l'hash della grana
        // fa fract(p*443.897) e con uFr a quattro cifre il prodotto esce
        // dalla precisione di un float — la grana smette di essere casuale e
        // si organizza in RIGHE ORIZZONTALI ferme sul terreno
        grade.uniforms.uFr.value = (grade.uniforms.uFr.value + 1) % 512;
        sunDir(tempo, yaw, sole);
        uniforms.uL.value.copy(sole);

        composer.render();
      };
      raf = requestAnimationFrame(frame);

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();

    return () => {
      vivo = false;
      cleanup();
    };
  }, []);

  return (
    <main
      ref={hostRef}
      style={{ position: "fixed", inset: 0, background: "#020306" }}
    />
  );
}
