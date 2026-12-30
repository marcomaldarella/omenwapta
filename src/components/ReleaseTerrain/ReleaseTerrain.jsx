"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import "./release-terrain.css";
import { labelUrl } from "@/lib/labels";
import {
  AV,
  avGradeUniforms,
  AV_UNIT,
  AV_GRADE_FS,
  AV_HEIGHT_GLSL,
  AV_LAND_GLSL,
  AV_SKY_FS,
  AV_SKY_VS,
  OW_RELIEF_GLSL,
  avGrounds,
  detailTexture,
  loadGround,
  noiseTexture,
  sunDir,
} from "./avTerrain";

// ---------------------------------------------------------------------------
//  Vista ≡ — IL SUOLO: gli oggetti veri delle release appoggiati su una
//  superficie lunare (reference: il suolo di 67P, luce radente, quasi nero).
//  Ogni release ha il SUO formato dai dati Sanity: "12\" vinyl" = busta col
//  disco che sporge, "CD" = digipack, digitale = stampa sottile.
//  L'ingresso nella vista e' una PLANATA: la camera arriva dall'alto e si
//  posa in quota di lettura. Niente rotazioni in hover: ogni tanto UN
//  oggetto esegue da solo una coreografia controllata — storce l'asse,
//  ruota di tre quarti, il disco ESCE dalla busta (o il digipack si APRE),
//  pausa, e tutto rientra in sede.
//  Navigazione: drag 1:1 + inerzia + snap al piu' vicino; click a fuoco =
//  pagina release, click laterale = centra. Capture solo a drag vero (>6px:
//  il gotcha Chromium degli anchor). Le texture passano da /api/cover (il
//  CDN Sanity rifiuta le richieste con Origin: niente CORS diretto).
// ---------------------------------------------------------------------------

const SP = 2.3; // passo tra gli oggetti lungo x

// I formati su Sanity arrivano da Bandcamp e su DUE dischi non descrivono
// il prodotto fisico (Marco, 26.11): Decipher e' un CD, Silent Logic pure.
// Override qui finche' non e' corretto nel CMS — vale anche per l'etichetta.
const FORMAT_FIX = { decipher: "CD", "silent-logic": "CD", incentive: "CD" };
// e il case TRASPARENTE col disco a vista ce l'ha SOLO Decipher: tutti gli
// altri CD hanno la cover intera stampata sul fronte
const CLEAR_CASE = new Set(["decipher"]);
const fmtOf = (r) => FORMAT_FIX[r.slug] || r.format;

const fmtKind = (format) => {
  const f = (format || "").toLowerCase();
  if (f.includes("vinyl") || f.includes('12"')) return "vinyl";
  if (f.includes("cd")) return "cd";
  return "digital";
};

// smootherstep clampato su una finestra [a,b] della timeline
const seg = (t, a, b) => {
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return k * k * k * (k * (6 * k - 15) + 10);
};
// finestra andata-e-ritorno: sale in [a,b], piena in [b,c], scende in [c,d]
const bell = (t, a, b, c, d) => seg(t, a, b) * (1 - seg(t, c, d));

export default function ReleaseTerrain({ releases, visible = true, exiting = false }) {
  const hostRef = useRef(null);
  const router = useRouter();
  const visRef = useRef(visible);
  visRef.current = visible;
  const exitRef = useRef(exiting);
  exitRef.current = exiting;
  const [focusIdx, setFocusIdx] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !releases?.length) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      if (disposed) return;

      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const coarse = window.matchMedia("(pointer: coarse)").matches;

      const { EffectComposer } = await import(
        "three/examples/jsm/postprocessing/EffectComposer.js"
      );
      const { RenderPass } = await import("three/examples/jsm/postprocessing/RenderPass.js");
      const { GTAOPass } = await import("three/examples/jsm/postprocessing/GTAOPass.js");
      const { ShaderPass } = await import("three/examples/jsm/postprocessing/ShaderPass.js");

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      // 1.5 e non 2: la materia di A|V costa ~45 letture di texture per
      // pixel (normali, dettaglio a due scale, ombra sul campo di altezza,
      // cavita') e a dpr 2 su un retina si scende a 30 fps. A 1.5 sta sui
      // 60 e la differenza non si vede, perche' sopra ci sono comunque la
      // grana e la vignetta del grading.
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      // NIENTE tone mapping qui: la curva la fa il passaggio di grading di
      // A|V in coda (spalla hue-preserving k=1-.4*uHl -> 0.8), che e' anche
      // l'unico posto dove avviene l'encode lineare -> sRGB. Due curve in
      // fila schiarirebbero tutto; nessun encode = terreno NERO.
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.shadowMap.enabled = !coarse;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      // il clear di A|V: #020306, mai nero puro (index.html, clear color)
      renderer.setClearColor(AV.CLEAR, 1);
      host.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      // A|V: 'fog = exp(-(t-.1)*.32)' su un mondo in unita' sue
      // (index.html:3962) e il colore e' uTint*.025 — LINEARE, non nero.
      // Il terreno se lo fa da solo dentro lo shader; questo qui serve ai
      // soli dischi, con la stessa costante riportata in unita' di scena.
      scene.fog = new THREE.FogExp2(0x000000, 0.32 / AV_UNIT);
      scene.fog.color.setRGB(
        AV.TINT[0] * 0.025,
        AV.TINT[1] * 0.025,
        AV.TINT[2] * 0.025,
        THREE.LinearSRGBColorSpace,
      );
      const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 120);
      // NIENTE IBL DA STUDIO (26.11, la causa delle "ombre che non c'erano"):
      // la RoomEnvironment illuminava la scena da OGNI direzione, quindi il
      // contributo del sole era una frazione del totale e l'ombra — che
      // toglie solo quello — risultava invisibile. E' anche il motivo per cui
      // tutto leggeva "finto": sulla Luna non c'e' atmosfera ne' rimbalzo, la
      // luce arriva da una sorgente sola. L'env resta solo come riflesso
      // debolissimo sui pezzi stampati (plastica del jewel case), via
      // envMapIntensity per materiale.
      scene.environment = null;

      const texLoader = new THREE.TextureLoader();
      // LAZY (03.12): le cover del land NON si scaricano al mount della home
      // (questa scena nasce nascosta e pesava ~3.5 MB sull'arrivo) — i fetch
      // partono alla prima apertura della scena o dopo 6s di quiete. La
      // texture torna subito vuota e si riempie quando il file arriva,
      // come con una rete lenta.
      const texQueue = [];
      let texArmed = false;
      const armTex = () => {
        if (texArmed) return;
        texArmed = true;
        for (const go of texQueue) go();
        texQueue.length = 0;
      };
      const texArmTimer = setTimeout(armTex, 6000);
      const lazyTex = (url) => {
        const t = new THREE.Texture();
        const go = () =>
          new THREE.ImageLoader().load(url, (img) => {
            t.image = img;
            t.needsUpdate = true;
          });
        if (texArmed) go();
        else texQueue.push(go);
        return t;
      };
      // 700 -> 1200: a dpr 2 la cover a fuoco occupa ~1000 px fisici e a 700
      // veniva INGRANDITA (immagine molle). 1200 copre anche gli schermi
      // grandi senza pesare troppo.
      const cover = (r, size = 1200) => {
        // v=2: le risposte TRONCATE di prima restano in cache del browser con
        // Cache-Control immutable; cambiare la URL e' l'unico modo di
        // scavalcarle senza chiedere a mano uno svuotamento cache
        const t = lazyTex(
          `/api/cover?v=3&u=${encodeURIComponent(`${r.cover}?w=${size}&h=${size}&fit=crop&auto=format`)}`,
        );
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 4;
        return t;
      };

      // ---- suolo lunare: quasi nero, rilievo ridged, SPIANATO sotto la
      //      fila cosi' gli oggetti siedono; la luce radente fa il resto ----
      const h2 = (x, y) => {
        let h = (Math.round(x * 1811) * 374761393 + Math.round(y * 1811) * 668265263) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
      };
      const vn2 = (x, y) => {
        const xi = Math.floor(x), yi = Math.floor(y);
        const xf = x - xi, yf = y - yi;
        const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
        const a = h2(xi, yi), b = h2(xi + 1, yi), c = h2(xi, yi + 1), d = h2(xi + 1, yi + 1);
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
      };
      const fbm2 = (x, y) =>
        vn2(x, y) * 0.5 + vn2(x * 2.1 + 7, y * 2.1 + 3) * 0.3 + vn2(x * 4.3 + 13, y * 4.3 + 5) * 0.2;

      // il raggio dell'arco serve sia al land (spianata) sia alla fila
      const ARC_R = 9.5; // piu' stretto = curva piu' marcata
      const rowHalf = ((releases.length - 1) * SP) / 2 + 2;

      // =====================================================================
      //  IL SUOLO = LA MATERIA DI A|V (riferimenti di riga in ./avTerrain.js)
      //  - la FORMA viene dalle heightmap VERE da erosione idraulica di A|V
      //    (public/terrain/g0.png "Ridges", estratta da materials/g0.js):
      //    valli, canali, creste. E' questo che mancava al rumore
      //    procedurale e che lo faceva leggere finto.
      //  - la GEOMETRIA porta lo strato macro Mc() (creste e pareti
      //    lontane); lo strato fine vive nelle NORMALI PER-PIXEL come in
      //    A|V: con 0.63 unita' di passo fra i vertici la mesh non potrebbe
      //    reggerlo senza alias.
      //  - la LUCE e' il blocco LAND di A|V (index.html:3948-3954), verbatim.
      //  Resta una MESH e non un raymarch: cosi' la depth, le ombre dei
      //  dischi e l'occlusione in screen space continuano a funzionare come
      //  sono progettate, e drag/snap/click non cambiano di una riga.
      // =====================================================================
      const GROUNDS = await fetch("/terrain/grounds.json").then((r) => r.json());
      const GMETA = GROUNDS.grounds[0]; // Ridges
      // le mappe a 512: le stesse che usa il marchio in home, quindi nella
      // stessa pagina si scaricano UNA volta sola (la decodifica e' in cache
      // per URL). Il suolo legge comunque a mip alto — la geometria al
      // livello 4-5 e il dettaglio fine attraverso la catena dei mip.
      const gUrl = (g) => `/terrain/${g.small || g.file}`;
      const ground = await loadGround(THREE, gUrl(GMETA), { ...GMETA, sum: null });
      if (disposed) return;
      // IL SUOLO CAMBIA ANCHE QUI (27.11). Non e' un fondale fisso: e' lo
      // stesso terreno del marchio, con la stessa regia. Sosta piu' corta
      // della nativa perche' qui la camera e' ferma e il cambio e' l'unica
      // cosa che succede al fondo.
      const suoli = avGrounds({ hold: 16, cross: 7 });
      suoli.add(ground);
      (async () => {
        for (let i = 1; i < GROUNDS.grounds.length; i++) {
          await new Promise((r) => setTimeout(r, 1100));
          if (disposed) return;
          try {
            const g = GROUNDS.grounds[i];
            suoli.add(await loadGround(THREE, gUrl(g), { ...g, sum: null }));
          } catch {}
        }
      })();
      const noiseTex = noiseTexture(THREE);
      // la superficie fine: una pietra a se', ISOTROPA. Con la heightmap
      // erosa al suo posto le creste direzionali ripetute 13 volte
      // stampavano un tessuto a coste su tutto il suolo.
      const det = detailTexture(THREE, 512);

      // la maschera e' NOSTRA (A|V non ne ha: la sua camera insegue il
      // terreno). Tiene piatta la MENSOLA anulare su cui gira l'arco dei
      // dischi e lascia salire il rilievo dietro, verso l'orizzonte.
      // Identica a owRelief() nel GLSL: se tocchi qui, tocca anche la'.
      const SHELF_IN = 0.6;
      const SHELF_OUT = 2.4;
      const relief = (x, z) => {
        const r = Math.hypot(x, z + ARC_R);
        const inner = 1 - Math.min(1, Math.max(0, (r - (ARC_R - 5.5)) / 3.9));
        const s = Math.min(
          1,
          Math.max(0, (Math.abs(r - ARC_R) - SHELF_IN) / (SHELF_OUT - SHELF_IN)),
        );
        const shelf = s * s * (3 - 2 * s);
        // specchio di owRelief in avTerrain.js (30.12: niente orlo; la
        // montagna di fondale e' Mega, che sulla mensola e' zero per
        // cancello — qui non serve)
        const far = Math.min(1, Math.max(0, (-z - 2) / 16));
        return (0.42 + 0.58 * inner) * (0.26 + 0.74 * shelf) * (1 + far * 0.9);
      };
      // scena -> uv della heightmap: p = xz * uSc / AV_UNIT (A|V: uv = P.xz*uSc)
      const UVK = AV.SC / AV_UNIT;
      // la quota su cui appoggiano dischi e sassi: lo strato macro (quello
      // che la mesh porta davvero) mascherato, in unita' di scena
      // lo strato fine entra anche nella GEOMETRIA, ma letto al mip che il
      // passo dei vertici regge davvero (0.21 unita = ~29 texel -> livello 5):
      // senza, la mesh aliaserebbe; il dettaglio pieno resta nelle normali.
      // il volo: di quanto e' scorsa la terra, in unita' di heightmap.
      // Lo stesso numero va in uPan, o i pezzi non poggiano piu' dove tocca.
      const pan = { x: 0, y: 0 };
      let suolo = { A: ground, B: ground, e: 0, dk: GMETA.dk, exp: 1 };
      const hAt = (g, ux, uz) => g.Ha(ux, uz, 4.65) + g.Mc(ux, uz) - g.h0;
      // la collina che nasconde la coda dell'anello (owRidgeH nel GLSL):
      // alta 2.6 unita' al centro del cerchio, zero prima della mensola
      // LA COLLINA NON DEVE FARE IL LAVORO DA SOLA. A 4.3 copriva la coda
      // ma era un muro che si mangiava mezzo quadro: e' vicina (sta a dieci
      // unita' dalla camera) e tre unita' di altezza li' valgono 17 gradi.
      // Qui resta un rilievo che da' profondita' dietro la fila — a
      // nascondere la coda ci pensa il taglio qui sotto, che e' la cosa
      // giusta: quei pezzi non si devono vedere, non vanno coperti.
      const RIDGE = 1.5;
      const ridgeAt = (x, z) => {
        const r = Math.hypot(x, z + ARC_R);
        const a = ARC_R - 6.0;
        const b = ARC_R - 3.0;
        const t = Math.min(1, Math.max(0, (r - a) / (b - a)));
        const k0 = 1 - t * t * (3 - 2 * t);
        const k = k0 * k0 * (3 - 2 * k0);
        // gli stessi lobi del GLSL (owRidgeH): qui serve solo per posare i
        // pezzi, e dove loro stanno lo sperone e' gia' a zero
        const ang = Math.atan2(x, z + ARC_R);
        const lobi = 0.74 + 0.26 * Math.sin(ang * 3 + 0.7) + 0.16 * Math.sin(ang * 5 - 1.9);
        return k * RIDGE * lobi;
      };
      const landHeight = (x, z) => {
        const ux = x * UVK + pan.x;
        const uz = z * UVK + pan.y;
        const a = hAt(suolo.A, ux, uz);
        const h = suolo.e ? a + (hAt(suolo.B, ux, uz) - a) * suolo.e : a;
        return h * relief(x, z) * AV_UNIT + ridgeAt(x, z);
      };

      // 120x90 con passo fitto (0.21 unita'): a 190x120/320 il passo era
      // 0.59 e lo strato FINE non ci stava dentro — il suolo leggeva liscio
      // 420 -> 600: il promontorio vicino alla camera usciva A FACCE — la
      // silhouette contro il cielo nero e' pura geometria di vertici, il
      // dettaglio del frammento non puo' salvarla
      const SEG = coarse ? 240 : 600;
      const landGeo = new THREE.PlaneGeometry(120, 90, SEG, SEG);
      landGeo.rotateX(-Math.PI / 2);
      landGeo.translate(0, 0, -30); // il grosso del suolo sta davanti alla camera
      // IL PIANO RESTA PIATTO NELL'ATTRIBUTO: lo spostamento lo fa il VERTEX
      // SHADER leggendo le stesse mappe. Spostarlo sulla CPU una volta sola
      // significava un terreno scolpito per sempre: col morph fra due suoli
      // la luce cambiava e la forma no — creste illuminate dove il terreno
      // era gia' diventato piano. Le normali non servono qui: il frammento
      // se le calcola per pixel dal campo di altezza, come fa A|V.

      const landUni = THREE.UniformsUtils.merge([
        THREE.UniformsLib.lights,
        {
          uHa: { value: null },
          uAa: { value: null },
          // il secondo suolo del morph (vedi avGrounds in avTerrain.js): qui
          // non cambia ancora terreno, quindi punta allo stesso e uBl resta
          // a zero — ma le uniform devono esserci, o il sampler non legato
          // cade sull'unita' 0 e si porta dietro la texture sbagliata
          uHb: { value: null },
          uAb: { value: null },
          uBl: { value: 0 },
          uAmpB: { value: AV.AMP },
          uPan: { value: new THREE.Vector2() },
          uNz: { value: null },
          uAmp: { value: AV.AMP },
          uMac: { value: AV.MAC },
          uSc: { value: AV.SC },
          uHL: { value: AV.HL },
          uH0: { value: 0 },
          uAV: { value: AV_UNIT },
          uTS: { value: AV.TS },
          uArcR: { value: ARC_R },
          uShelfIn: { value: SHELF_IN },
          uShelfOut: { value: SHELF_OUT },
          uRidge: { value: RIDGE },
          uTint: { value: new THREE.Vector3(...AV.TINT) },
          uHaze: { value: new THREE.Vector3(...AV.HAZE) },
          uAcc: { value: new THREE.Vector3(...AV.ACC) },
          uL: { value: new THREE.Vector3(0, 1, 0) },
          uPx: { value: 0.002 },
          uFoc: { value: 4.6 / AV_UNIT },
          // 03.12, Marco: "la duna piu' definita come la texture in home" —
          // la crosta sale di un terzo e le Dune non scendono mai sotto 0.7
          // (dk nativo .4 = quasi lisce). Si scala l'INGRESSO, le formule
          // di A|V restano identiche.
          uDk: { value: Math.max(0.7, GMETA.dk) * 1.35 },
          uDs: { value: AV.DS },
          uDh: { value: null },
          uDa: { value: null },
          uTD: { value: det.size },
          uT: { value: 0 },
          // index.html:3963 — A|V scrive col*uA. 0.42 come /terrain (30.12):
          // con la catena NATIVA (encode in testa al grading) il vecchio
          // 0.26 era tarato sopra l'encode sbagliato che schiariva, e il
          // suolo usciva una lastra nera. 0.85 e non 0.42: la tonalita' scura
          // di Omen Wapta la da' gia' la TINTA antracite (0.4 contro l'Ember
          // ~0.9 di A|V) — scalare anche la luce faceva 0.17 e il modellato
          // moriva. L'esposizione resta vicina alla nativa, il colore no.
          uA: { value: 0.85 },
          uWd: { value: new THREE.Vector2(0, 0) },
        },
      ]);
      // UniformsUtils.merge CLONA: i sampler vanno riassegnati dopo
      landUni.uHa.value = ground.hTex;
      landUni.uAa.value = ground.aTex;
      landUni.uHb.value = ground.hTex;
      landUni.uAb.value = ground.aTex;
      landUni.uNz.value = noiseTex;
      landUni.uDh.value = det.hTex;
      landUni.uDa.value = det.aTex;
      landUni.uH0.value = ground.h0;
      // le uniform in piu' del QUAD raymarchato (la mesh le ignora):
      // uMh = tetto del rilievo in unita' A|V per l'early-out della marcia
      // (campo col fondale alzato ~1.0 + sperone ~0.22 -> 1.35 copre tutto)
      landUni.uMh = { value: 1.9 };
      landUni.uInvProj = { value: new THREE.Matrix4() };
      landUni.uInvView = { value: new THREE.Matrix4() };

      // LA MESH ORA E' SOLO PROFONDITA' (30.12): il COLORE del suolo lo fa il
      // quad raymarchato qui sotto — il terrain NATIVO di A|V, lo stesso di
      // /terrain, con la silhouette scolpita per pixel. La mesh resta perche'
      // (1) i pezzi hanno bisogno di una profondita' contro cui testare,
      // (2) GTAO continua a vedere la stessa scena di prima. Il frammento
      // non scrive colore: via tutta la materia, resta lo spostamento.
      const landMat = new THREE.ShaderMaterial({
        uniforms: landUni,
        colorWrite: false,
        fog: false,
        vertexShader: [
          OW_RELIEF_GLSL,
          AV_HEIGHT_GLSL,
          /* glsl */ `
          void main(){
            // stessa quota di prima (lod 4.65 + uHL = 5): e' il passo che il
            // reticolo dei vertici regge, e basta per l'occlusione dei pezzi
            vec3 p = position;
            p.y = H(p.xz * (uSc / uAV), 4.65) * uAV;
            gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0);
          }`,
        ].join("\n"),
        fragmentShader: `void main(){ gl_FragColor = vec4(0.0); }`,
      });
      const landMesh = new THREE.Mesh(landGeo, landMat);
      landMesh.receiveShadow = false;
      landMesh.castShadow = false;
      // dopo il quad del suolo: scrive solo depth, il colore resta del quad
      landMesh.renderOrder = -9;
      scene.add(landMesh);

      // ---- POLVERE IN SOSPENSIONE -----------------------------------------
      // Fra la camera e il terreno non c'era NIENTE, e un vuoto perfetto fa
      // sembrare il fondo un fondale dipinto: e' la materia nell'aria a dire
      // che c'e' spazio. Qui sono granelli veri, non una foschia: piu' fitti
      // in basso (cadono), con la loro deriva, e si accendono quando il sole
      // li prende di taglio — una polvere si vede CONTROLUCE, e infatti nel
      // frammento la luminosita' cresce col prodotto fra sguardo e sole.
      // Additiva e senza scrittura in profondita': non devono occludere i
      // dischi, solo velarli.
      const dust = (() => {
        const N = coarse ? 420 : 1500;
        const BX = 30;
        const BZ = 26;
        const BY = 3.4;
        const pos = new Float32Array(N * 3);
        const siz = new Float32Array(N);
        const vel = new Float32Array(N * 3);
        let seed = 20261127;
        const rnd = () => {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        for (let i = 0; i < N; i++) {
          pos[i * 3] = (rnd() - 0.5) * BX * 2;
          // esponente 2.4: la polvere sta in basso, non sospesa a mezz'aria
          pos[i * 3 + 1] = Math.pow(rnd(), 2.4) * BY;
          pos[i * 3 + 2] = -BZ * rnd() + 4;
          // 03.12, Marco: "sembrano palle che volano" — granelli, non sfere:
          // taglia dimezzata e il clamp in pixel sta nel vertex shader
          siz[i] = 0.28 + Math.pow(rnd(), 3) * 1.1;
          vel[i * 3] = 0.05 + rnd() * 0.09;
          vel[i * 3 + 1] = (rnd() - 0.42) * 0.016;
          vel[i * 3 + 2] = (rnd() - 0.5) * 0.03;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        g.setAttribute("aSize", new THREE.BufferAttribute(siz, 1));
        const m = new THREE.ShaderMaterial({
          uniforms: {
            uPxScale: { value: 1 },
            uL: { value: new THREE.Vector3(0, 1, 0) },
            uCol: { value: new THREE.Vector3(1.0, 0.95, 0.88) },
            uI: { value: 0.75 },
          },
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          vertexShader: /* glsl */ `
            attribute float aSize;
            uniform float uPxScale;
            uniform vec3 uL;
            varying float vA;
            void main(){
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              float d = -mv.z;
              // il granello vicino NON diventa una palla: tetto in pixel
              gl_PointSize = min(aSize * uPxScale / max(0.6, d), uPxScale * 0.16);
              gl_Position = projectionMatrix * mv;
              vec3 rd = normalize((modelMatrix * vec4(position,1.0)).xyz - cameraPosition);
              // CONTROLUCE: un granello si vede quando il sole gli sta dietro
              float back = pow(max(0.0, dot(rd, uL)) * 0.5 + 0.5, 3.0);
              // e sparisce nel lontano, come tutto il resto
              vA = exp(-max(0.0, d - 2.0) * 0.07) * back
                 * (1.0 - smoothstep(1.2, 3.2, position.y));
            }`,
          fragmentShader: /* glsl */ `
            uniform vec3 uCol;
            uniform float uI;
            varying float vA;
            void main(){
              vec2 c = gl_PointCoord - 0.5;
              float r2 = dot(c, c);
              if (r2 > 0.25) discard;
              // un granello non ha bordo: e' un punto che sfuma
              float a = smoothstep(0.25, 0.0, r2);
              gl_FragColor = vec4(uCol * (a * a * vA * uI), 1.0);
            }`,
        });
        const p = new THREE.Points(g, m);
        p.frustumCulled = false;
        scene.add(p);
        return {
          mat: m,
          geo: g,
          step(dt, sun) {
            const a = g.attributes.position.array;
            for (let i = 0; i < N; i++) {
              const k = i * 3;
              a[k] += vel[k] * dt;
              a[k + 1] += vel[k + 1] * dt;
              a[k + 2] += vel[k + 2] * dt;
              // rientra dal lato opposto: la scatola e' infinita
              if (a[k] > BX) a[k] -= BX * 2;
              else if (a[k] < -BX) a[k] += BX * 2;
              if (a[k + 1] > BY) a[k + 1] = 0.02;
              else if (a[k + 1] < 0) a[k + 1] = BY;
              if (a[k + 2] > 4) a[k + 2] -= BZ;
              else if (a[k + 2] < 4 - BZ) a[k + 2] += BZ;
            }
            g.attributes.position.needsUpdate = true;
            m.uniforms.uL.value.copy(sun);
          },
        };
      })();

      // ============ IL SUOLO RAYMARCHATO (30.12) ============
      // Il terrain NATIVO di A|V nella scena dei dischi: la stessa marcia di
      // /terrain (110 passi + 6 bisezioni, index.html:3933-3939), la stessa
      // materia (avLand), la NOSTRA maschera della mensola gia' dentro H().
      // La silhouette dei monti e' scolpita PER PIXEL dalle heightmap erose:
      // quello che la mesh non poteva dare, qualunque SEG. Comprende anche la
      // banda d'orizzonte (il cielo di A|V), quindi lo skyMesh non serve piu'.
      // Colore senza profondita': la depth dei pezzi la scrive il proxy mesh.
      // Tonalita' NOSTRE: uTint/uAcc/uHaze sono l'antracite terroso di
      // omen wapta (AV.TINT in avTerrain.js), non l'Ember quasi bianco.
      const clearLin = new THREE.Color(AV.CLEAR);
      landUni.uClear = { value: new THREE.Vector3(clearLin.r, clearLin.g, clearLin.b) };
      const rayGeo = new THREE.BufferGeometry();
      rayGeo.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
      );
      const rayMat = new THREE.ShaderMaterial({
        uniforms: landUni,
        lights: true, // le ombre dei dischi si campionano al punto di colpo
        fog: false,
        defines: { OW_STEPS: coarse ? 88 : 128, OW_SHL_N: coarse ? 6 : 10 },
        vertexShader: [
          "#include <common>",
          "#include <shadowmap_pars_vertex>",
          /* glsl */ `
          uniform mat4 uInvProj, uInvView;
          varying vec3 vDir;
          void main(){
            vec2 p2 = position.xy;
            vec4 hpos = uInvProj * vec4(p2, 0., 1.);
            vDir = (uInvView * vec4(hpos.xyz / hpos.w, 0.)).xyz;
            // i varying dell'ombra li dichiara il chunk e VANNO scritti
            // (valori finti: il coord vero si rifa' nel frammento al punto
            // di colpo), o il link fallisce su driver severi
            vec3 transformedNormal = vec3(0., 1., 0.);
            vec4 worldPosition = vec4(0., 0., 0., 1.);
            vec4 mvPosition = vec4(0., 0., -1., 1.);
            #include <shadowmap_vertex>
            gl_Position = vec4(p2, 1., 1.);
          }`,
        ].join("\n"),
        fragmentShader: [
          "#include <common>",
          "#include <packing>",
          "#include <shadowmap_pars_fragment>",
          /* glsl */ `
          #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          // dichiarata anche qui: three la carica per nome, lo stage non conta
          uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
          #endif
          varying vec3 vDir;
          uniform float uMh;
          uniform vec3 uClear;`,
          OW_RELIEF_GLSL,
          AV_HEIGHT_GLSL,
          AV_LAND_GLSL,
          /* glsl */ `
          // LA MARCIA (index.html:3933-3939, come /terrain): un heightfield
          // non si marcia con la distanza di un solido — si confronta la
          // quota del raggio con quella del terreno, passo che cresce con t,
          // poi 6 bisezioni per riportare il colpo sulla superficie.
          // TM 16 e non 11: col fondale che sale l'orizzonte sta piu' in la',
          // e a 14+ unita' il fog ha gia' mangiato tutto — niente taglio.
          #define TM 16.
          bool marcia(vec3 ro, vec3 rd, out float tHit){
            float t = .004;
            float tPrev = t;
            if (ro.y > uMh && rd.y < 0.) { t = max(t, (ro.y - uMh) / (-rd.y) - .01); tPrev = t; }
            for (int i = 0; i < OW_STEPS; i++){
              vec3 p = ro + rd * t;
              if (p.y > uMh && rd.y >= 0.) break;
              float lo = log2(max(1., t * uPx * uTS));
              float d = p.y - H(p.xz * uSc, lo);
              if (d < 0.){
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
              t += max(.0015 + t * .0022, d * .55);
              if (t > TM) break;
            }
            tHit = TM;
            return false;
          }
          void main(){
            vec3 rd = normalize(vDir);
            vec3 ro = cameraPosition / uAV;   // scena -> unita' di A|V
            vec3 col;
            float t;
            if (marcia(ro, rd, t)){
              vec3 Pav = ro + rd * t;
              vec3 wp = Pav * uAV;
              float shDisc = 1.0;
              #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
                // le stesse guardie della vecchia mesh: l'ombra vale solo
                // dove la mappa copre davvero (fuori, il texel di bordo si
                // spalma per tutto il lontano) e vive vicino a chi la fa
                vec4 sc4 = directionalShadowMatrix[0] * vec4(wp, 1.0);
                vec3 owSC = sc4.xyz / sc4.w;
                vec2 owEdge = min(owSC.xy, 1.0 - owSC.xy);
                float dist = t * uAV;
                float owIn = smoothstep(0.0, 0.05, min(owEdge.x, owEdge.y))
                           * step(owSC.z, 1.0)
                           * (1.0 - smoothstep(6.0, 13.0, dist));
                if (owIn > 0.001) {
                  DirectionalLightShadow owS = directionalLightShadows[0];
                  shDisc = mix(1.0, getShadow(directionalShadowMap[0], owS.shadowMapSize,
                    owS.shadowIntensity, owS.shadowBias, owS.shadowRadius, sc4), owIn);
                }
              #endif
              AvLand L = avLand(Pav, rd, t, shDisc);
              col = L.col;
            } else {
              // index.html:3914 — niente cielo, solo la banda all'orizzonte
              // sopra il clear #020306 (mai nero puro), piu' la foschia che
              // il terreno ha al suo estremo: cosi' il cielo si RACCORDA
              // all'ultima terra fogata invece di staccarsene con un gradino
              // (il fog del raggio uscito NON si applica al clear: lo
              // schiacciava a nero pieno, il buco sopra la fila)
              // banda larga (9, non il 14 nativo) e coda lenta: in verticale
              // il FOV apre a 55 gradi e i raggi nei valichi fra due creste
              // salgono fino a +0.25 — con la banda stretta quel varco era
              // un rettangolo NERO DURO fra due pareti illuminate (visto su
              // iPhone). L'aria vera si estende qualche grado sopra l'orizzonte.
              float hz = exp(-pow(max(0., rd.y + .02) * 9., 2.)) * .06;
              float sc2 = pow(max(0., dot(rd, uL)), 5.);
              col = uClear + uHaze * hz * .5
                  + uHaze * (.03 + .08 * sc2) * exp(-max(0., rd.y) * 5.);
            }
            // LA CATENA NATIVA, FINALMENTE ANCHE QUI (30.12). I valori di
            // A|V sono GIA' da schermo (la sua LUT finale e' l'identita'),
            // ma il grading della scena fa l'encode lineare->sRGB per i
            // dischi (materiali three, lineari) e NON si puo' spegnere: il
            // suolo in questa vista e' sempre passato per un encode in piu'
            // ed usciva slavato — mai uguale a /terrain ne' ad A|V. Qui si
            // DE-codifica l'uscita: l'encode in coda la riporta esattamente
            // ai valori nativi, e i dischi restano giusti.
            col = mix(pow((col + vec3(0.055)) / 1.055, vec3(2.4)), col / 12.92,
                      vec3(lessThanEqual(col, vec3(0.04045))));
            gl_FragColor = vec4(col, 1.0);
          }`,
        ].join("\n"),
        depthTest: false,
        depthWrite: false,
      });
      const skyMesh = new THREE.Mesh(rayGeo, rayMat);
      skyMesh.frustumCulled = false;
      skyMesh.renderOrder = -10;
      scene.add(skyMesh);

      // ============ I SASSI: InstancedMesh, non texture ============
      // Sono loro a dare la SCALA e a far leggere il suolo come un luogo:
      // tanti piccoli, pochi grandi (legge di potenza), sparsi piu' fitti
      // nelle conche, affondati per meta' nella regolite e tutti con
      // rotazione propria. Una sola geometria, un solo draw call.
      {
        // SASSI SPENTI (26.11, Marco: "vedo ancora dei sassi a caso"): non
        // appartengono al terrain di A|V, che e' solo terreno. Il numero
        // resta qui perche' rimetterli e' una cifra sola.
        const ROCKS = 0;
        // detail 3 (1280 facce) invece di 1 (80): a 80 il sasso e' un poliedro
        // e si legge come un prop low-poly. Deformazione a DUE scale — una
        // larga che fa la forma e una fine che la erode — e normali LISCE:
        // la pietra lunare e' smussata dal bombardamento, non spaccata.
        const rockGeo = new THREE.IcosahedronGeometry(1, 3);
        {
          const pos = rockGeo.attributes.position;
          for (let i2 = 0; i2 < pos.count; i2++) {
            const x = pos.getX(i2), y = pos.getY(i2), z = pos.getZ(i2);
            const broad = fbm2(x * 1.3 + 11, z * 1.3 + y * 0.9);
            const fine = fbm2(x * 5.1 + 31, z * 5.1 + y * 4.3);
            const k = 0.66 + 0.30 * broad + 0.10 * fine;
            pos.setXYZ(i2, x * k, y * k * 0.72, z * k);
          }
          rockGeo.computeVertexNormals();
        }
        const rockMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(0.155, 0.152, 0.148),
          roughness: 1,
          metalness: 0,
          flatShading: false, // smussata dal bombardamento: niente spigoli
        });
        const rocks = new THREE.InstancedMesh(rockGeo, rockMat, ROCKS);
        rocks.castShadow = !coarse;
        rocks.receiveShadow = !coarse;
        const m4 = new THREE.Matrix4();
        const q = new THREE.Quaternion();
        const eu = new THREE.Euler();
        const sc3 = new THREE.Vector3();
        const pv = new THREE.Vector3();
        let rs2 = 77711;
        const rr2 = () => {
          rs2 = (rs2 * 1664525 + 1013904223) >>> 0;
          return rs2 / 4294967296;
        };
        let placed = 0;
        for (let i2 = 0; i2 < ROCKS * 4 && placed < ROCKS; i2++) {
          // piu' fitti davanti alla camera e lungo la corona dei dischi,
          // dove l'occhio va davvero
          const ang = rr2() * Math.PI * 2;
          const rad = 2.5 + Math.pow(rr2(), 0.6) * 26;
          const x = Math.sin(ang) * rad;
          const z = -ARC_R + Math.cos(ang) * rad;
          if (z > 4.2) continue;                 // dietro la camera: inutile
          const y = landHeight(x, z);
          // taglia: legge di potenza — moltissimi piccoli, pochi grandi
          // MOLTO piu' piccoli: i massi da mezzo metro accanto a una copertina
          // da 30 cm leggevano come prop sparsi, non come sassi
          const t2 = Math.pow(rr2(), 3.6);
          const size = 0.022 + t2 * 0.20;
          // affondati nella regolite: una pietra appoggiata in superficie
          // si legge come un asset incollato
          const sink = 0.30 + rr2() * 0.35;
          eu.set(rr2() * 6.283, rr2() * 6.283, rr2() * 6.283);
          q.setFromEuler(eu);
          sc3.set(size * (0.8 + rr2() * 0.5), size * (0.6 + rr2() * 0.5), size * (0.8 + rr2() * 0.5));
          pv.set(x, y + size * (0.5 - sink), z);
          m4.compose(pv, q, sc3);
          rocks.setMatrixAt(placed, m4);
          placed++;
        }
        rocks.count = placed;
        rocks.instanceMatrix.needsUpdate = true;
        scene.add(rocks);
      }

      // ---- luci: il sole di A|V -------------------------------------------
      // index.html:4096 — elevazione le = .32 + .15*sin(t*.04) (18,3 gradi
      // che respirano fra 10 e 26), azimut la = yaw + 1.9: di PURO FIANCO e
      // SEGUE la camera. La nostra camera guarda verso -z, quindi yaw = PI.
      // Chiave calda x4.1 contro un fill freddo (.78,.9,1.15) x2.6: il
      // rapporto e' quello del blocco LAND, qui in unita' di three.
      const SUN_YAW = Math.PI;
      const sunV = new THREE.Vector3();
      sunDir(0, SUN_YAW, sunV);
      const key = new THREE.DirectionalLight(0xfff4e6, 4.1);
      key.position.copy(sunV).multiplyScalar(30);
      if (!coarse) {
        key.castShadow = true;
        key.shadow.mapSize.set(2048, 2048);
        // bordo QUASI NETTO: senza atmosfera l'ombra lunare non ha penombra
        key.shadow.radius = 1;
        // bias a ZERO: nella prova isolata (src/app/shadowtest) l'ombra lunga
        // e netta compare senza bias, qui con -0.0012 + normalBias 0.02 non
        // compariva affatto. Su un sole radente il bias sposta il confronto
        // lungo la direzione della luce e puo' mangiare l'ombra intera.
        key.shadow.bias = -0.00008;
        key.shadow.normalBias = 0.012;
        const sc = key.shadow.camera;
        // a 12 gradi un disco alto 1.5 proietta ~7 unita' di ombra: il
        // frustum deve contenerle o l'ombra viene tranciata
        sc.left = -26;
        sc.right = 26;
        sc.top = 16;
        sc.bottom = -16;
        sc.near = 0.5;
        sc.far = 70;
        sc.updateProjectionMatrix();
      }
      // L'ombra non va a zero: A|V tiene un pavimento del 12% ('.12 + .88*sh',
      // index.html:3949). E' il motivo per cui il suo terreno legge "piatto e
      // sovraesposto" invece che a contrasto spezzato come il nostro 12:1.
      if (key.shadow) key.shadow.intensity = 0.88;
      scene.add(key);
      // cielo NERO: l'ambiente e' solo il rimbalzo del suolo su se stesso
      // il riempimento minimo: senza IBL i pezzi stampati resterebbero neri
      // sul lato in ombra. Resta BASSO — e' l'assenza di fill a dare la Luna.
      // FILL FREDDO dall'alto, al 18% della chiave (A|V: '(.11+.2*n.y)*ao'
      // moltiplicato per un fill (.78,.9,1.15) ×2.6 contro la chiave ×4.1).
      // Il nostro emisferico era ROVESCIATO: il colore caldo stava nel
      // groundColor, quindi schiariva le facce rivolte in giu'.
      scene.add(new THREE.AmbientLight(0xc8d8f2, 0.36));
      scene.add(new THREE.HemisphereLight(0xc8d8f2, 0x2e2a26, 0.7));

      // ---- LE COVER NON CAMBIANO COLORE (Marco, 26.11) --------------------
      // Col fill freddo (.78,.9,1.15) l'artwork virava al blu. Qui la luce
      // che arriva su un materiale che porta l'artwork viene ridotta al suo
      // VALORE: il colore resta esattamente quello della stampa, mentre
      // ombre, occlusione e modellato continuano ad agire come prima perche'
      // restano un fattore scalare. (Non 'toneMapped:false': quella
      // scollegherebbe anche le ombre.)
      const artworkSafe = (mat) => {
        mat.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace(
            "#include <opaque_fragment>",
            [
              "{ vec3 owArt = diffuseColor.rgb;",
              "  const vec3 owW = vec3(0.2126, 0.7152, 0.0722);",
              "  float owLin = dot(outgoingLight, owW);",
              "  float owAlb = max(1e-4, dot(owArt, owW));",
              // 0.62 di base: l'artwork non scende MAI sotto quella quota,
              // qualunque cosa faccia la luce. Il sole radente prendeva le
              // facce di taglio e le cover diventavano pannelli neri.
              "  float owK = min(owLin / owAlb, 2.0);",
              // 0.58 era un PAVIMENTO TROPPO BASSO: dove la luce non arriva la stampa
              // usciva al 58% di se stessa, cioe' scura e contrastata, e un
              // artwork non si guarda cosi'. Qui la cover non scende mai sotto
              // il 78% e la luce la modula per un quarto: ombre e modellato si
              // leggono ancora, ma il disegno resta quello che e'.
              "  outgoingLight = owArt * (0.78 + 0.26 * owK); }",
              "#include <opaque_fragment>",
            ].join("\n"),
          );
        };
        mat.customProgramCacheKey = () => "ow-artwork-safe";
        return mat;
      };

      // ---- materiali comuni, tutti OPACHI -------------------------------
      // IL TAGLIO DELLA BUSTA E' SCURO. A 0x8a847a il fianco prendeva la chiave
      // in pieno e usciva crema: di taglio, su un fondo nero, leggeva come un
      // filo di luce invece che come il bordo di un cartone.
      const paperSide = new THREE.MeshStandardMaterial({ color: 0x241f1b, roughness: 0.95 });
      const paperDark = new THREE.MeshStandardMaterial({ color: 0x22201e, roughness: 0.96 });

      // IL RETRO E' STAMPATO ANCHE LUI. Le coreografie girano i pezzi di tre
      // quarti: se dietro c'e' cartone scuro, il giro mostra il niente.
      // Dodici dischi hanno il retro vero su Sanity, i digitali ne hanno uno
      // tipografico generato — qui si usa quello che c'e'.
      // La faccia -Z di un box ha le uv SPECCHIATE: senza ribaltare la
      // texture la stampa uscirebbe allo specchio (e si legge subito, perche'
      // i retro hanno scritte).
      const backCache = new Map();
      const backMaterial = (r) => {
        if (!r.back) return paperDark;
        if (backCache.has(r.slug)) return backCache.get(r.slug);
        const t = lazyTex(
          `/api/cover?v=3&u=${encodeURIComponent(`${r.back}?w=1200&h=1200&fit=crop&auto=format`)}`,
        );
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 4;
        t.wrapS = THREE.RepeatWrapping;
        t.repeat.x = -1;
        t.offset.x = 1;
        const m = artworkSafe(new THREE.MeshStandardMaterial({ map: t, roughness: 0.93 }));
        backCache.set(r.slug, m);
        return m;
      };
      const blackVinyl = new THREE.MeshStandardMaterial({
        color: 0x08070a, // NERO vero: il vinile si legge per sagoma e bordo
        roughness: 0.7,
        envMapIntensity: 0.14,
      });

      // ---- gli oggetti, uno per release, su un ARCO -----------------------
      // non una fila dritta: un carosello appoggiato al suolo — il perno
      // sta dietro (z=-ARC_R) e gli estremi rientrano in profondita', come
      // la prospettiva a un punto di fuga della lista di prima
      const row = new THREE.Group();
      row.position.z = -ARC_R;
      scene.add(row);
      const items = [];

      releases.forEach((r, i) => {
        const kind = fmtKind(fmtOf(r));
        const g = new THREE.Group();
        const phi = (i * SP - ((releases.length - 1) * SP) / 2) / ARC_R;
        g.position.set(Math.sin(phi) * ARC_R, 0, Math.cos(phi) * ARC_R);
        const tex = cover(r);
        const coverMat = artworkSafe(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
        const item = { kind, release: r, group: g, idx: i, anim: null, parts: {} };

        if (kind === "vinyl") {
          const S = 1.5;
          // LA BUSTA E' UNA TASCA, NON UN PANNELLO: due falde con il disco
          // IN MEZZO. Col box unico il vinile stava appoggiato DIETRO e di
          // tre quarti si vedeva il disco intero dietro la cover; cosi' la
          // falda del retro occlude la parte ancora "dentro" e il disco
          // esce davvero dalla tasca.
          const sleeve = new THREE.Group();
          const plyFront = new THREE.Mesh(new THREE.BoxGeometry(S, S, 0.006), [
            paperSide, paperSide, paperSide, paperSide,
            coverMat,
            paperDark, // -z: interno della tasca
          ]);
          plyFront.position.z = 0.011;
          const plyBack = new THREE.Mesh(new THREE.BoxGeometry(S, S, 0.006), [
            paperSide, paperSide, paperSide, paperSide,
            paperDark, // +z: interno della tasca
            backMaterial(r), // -z: il retro stampato
          ]);
          plyBack.position.z = -0.011;
          plyFront.castShadow = plyFront.receiveShadow = !coarse;
          plyBack.castShadow = plyBack.receiveShadow = !coarse;
          sleeve.add(plyFront, plyBack);
          sleeve.position.y = S / 2 + 0.008;
          g.add(sleeve);
          // il disco: a riposo sbircia appena, nella coreografia ESCE
          const disc = new THREE.Group();
          const plate = new THREE.Mesh(
            new THREE.CylinderGeometry(0.69, 0.69, 0.006, 80),
            blackVinyl,
          );
          plate.rotation.x = Math.PI / 2;
          plate.castShadow = !coarse;
          disc.add(plate);
          // IL CENTRINO VERO quando c'e' (src/lib/labels.js: ritagliato
          // dalle foto della galleria). Prima ci finiva la cover, che sul
          // disco non c'e' mai — e si vedeva, perche' il centrino ha una
          // grafica sua, di solito tipografica.
          const lab = labelUrl(r.slug);
          const labTex = lab
            ? (() => {
                const t = lazyTex(`/api/cover?v=3&u=${encodeURIComponent(lab)}`);
                t.colorSpace = THREE.SRGBColorSpace;
                t.anisotropy = 4;
                return t;
              })()
            : tex;
          const label = new THREE.Mesh(
            new THREE.CircleGeometry(0.225, 48),
            artworkSafe(new THREE.MeshStandardMaterial({ map: labTex, roughness: 0.92 })),
          );
          label.position.z = 0.0041;
          disc.add(label);
          const hole = new THREE.Mesh(
            new THREE.CircleGeometry(0.02, 24),
            new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 1 }),
          );
          hole.position.z = 0.0052;
          disc.add(hole);
          // z=0: il disco vive NEL taglio della tasca, fra le due falde
          // (falde a ±0.011 spesse 0.006 → facce interne a ±0.008; il
          // disco con centrino e foro arriva a +0.0052, margine 0.0028)
          disc.position.set(0.12, S / 2 + 0.008, 0);
          g.add(disc);
          item.parts = { sleeve, disc, discRestX: 0.12, discOutX: 0.95 };
        } else if (kind === "cd") {
          // JEWEL CASE (reference: i render ufficiali di Decipher): custodia
          // in plastica TRASPARENTE, davanti si vede il DISCO stampato con
          // l'artwork, dietro l'inlay scuro (il retro VERO da Sanity quando
          // c'e'). Niente cover piatta incollata: quella vive solo nella
          // pagina release.
          const P = 1.0;
          const Y = P / 2 + 0.012;
          // inlay posteriore: fuori il retro stampato, dentro carta scura
          const backMat = backMaterial(r);
          const inlay = new THREE.Mesh(new THREE.BoxGeometry(P * 0.97, P * 0.97, 0.008), [
            paperDark, paperDark, paperDark, paperDark,
            paperDark,
            backMat, // -z: il retro con la tracklist
          ]);
          inlay.position.set(0, Y, -0.028);
          inlay.castShadow = !coarse;
          g.add(inlay);
          // il disco, visibile attraverso il fronte: l'artwork sta QUI
          const cd = new THREE.Mesh(
            new THREE.CylinderGeometry(0.43, 0.43, 0.004, 72),
            new THREE.MeshStandardMaterial({ color: 0x9a968f, roughness: 0.5, envMapIntensity: 0.35 }),
          );
          cd.rotation.x = Math.PI / 2;
          cd.position.set(0, Y, 0.002);
          g.add(cd);
          const face = new THREE.Mesh(new THREE.CircleGeometry(0.43, 72), coverMat);
          face.position.set(0, Y, 0.0055);
          g.add(face);
          const hub = new THREE.Mesh(
            new THREE.CircleGeometry(0.085, 40),
            new THREE.MeshStandardMaterial({ color: 0x16151a, roughness: 0.6, envMapIntensity: 0.3 }),
          );
          hub.position.set(0, Y, 0.0075);
          g.add(hub);
          // il FRONTE: solo Decipher e' un case trasparente che lascia
          // vedere il disco; gli altri CD hanno la cover intera stampata
          const clear = CLEAR_CASE.has(r.slug);
          const shell = new THREE.Mesh(
            new THREE.BoxGeometry(P, P, 0.075),
            clear
              ? new THREE.MeshStandardMaterial({
                  color: 0xb9bec4,
                  roughness: 0.22,
                  transparent: true,
                  opacity: 0.16,
                  envMapIntensity: 0.6,
                  depthWrite: false,
                })
              : [
                  paperSide, paperSide, paperSide, paperSide,
                  coverMat, // +z: la cover intera
                  paperSide,
                ],
          );
          shell.position.set(0, Y, 0);
          shell.castShadow = !coarse;
          g.add(shell);
          // cerniera: i dentelli bianchi sul fianco sinistro del case
          // NIENTE CERNIERE (27.11, Marco: "i nostri digipack sono di
          // plastica"). Erano due tasselli chiari sul dorso, e su una
          // custodia di plastica nera leggevano come cuciture appiccicate:
          // un jewel case ha un dorso liscio, il suo segno e' il riflesso.
          item.parts = {};
                } else {
          // digitale: una stampa sottile, niente supporto
          const S = 1.32;
          const card = new THREE.Mesh(new THREE.BoxGeometry(S, S, 0.008), [
            paperSide, paperSide, paperSide, paperSide,
            coverMat,
            backMaterial(r),
          ]);
          card.position.y = S / 2 + 0.006;
          card.castShadow = card.receiveShadow = !coarse;
          g.add(card);
          item.parts = { card };
        }

        // appoggio con un filo di vita: ogni pezzo ha la sua pendenza, e
        // guarda lungo il raggio dell'arco (verso la camera quando e' davanti)
        g.rotation.z = (h2(i, 17) - 0.5) * 0.05;
        g.rotation.y = phi + (h2(i, 23) - 0.5) * 0.12;
        item.basePhi = phi;
        g.userData.idx = i;
        g.traverse((o) => (o.userData.idx = i));
        row.add(g);
        items.push(item);
      });

      // ---- camera: planata d'ingresso, poi quota di lettura --------------
      let camX = 0;
      let targetX = 0;
      let vel = 0;
      let flight = reduced ? 1 : 0; // 0 = in volo, 1 = posato
      let flightT0 = 0; // il volo corre sull'OROLOGIO: a fps bassi l'accumulo
      // di dt lasciava la camera a mezz'aria per sempre
      let exitT0 = 0; // contro-planata d'uscita (cambio vista dalla pill)
      let flightAtExit = 1;
      const browsePos = new THREE.Vector3();
      const browseLook = new THREE.Vector3();
      const flyPos = new THREE.Vector3();
      const flyLook = new THREE.Vector3();
      // planata AD ARCO: parte lontana, alta e laterale, passa bassa su un
      // punto di controllo davanti alla fila (bezier quadratica) e si posa
      // in quota di lettura; un filo di rollio si raddrizza atterrando
      const ctrl = new THREE.Vector3();
      const camPose = (f, t) => {
        // camera FISSA e un po' INCLINATA (sguardo leggermente laterale e
        // verso il basso + rollio): e' l'arco che gira sotto di lei
        // CAMERA FERMA (26.11): lo sway e' stato tolto perche' il fondo
        // diventa una PLATE pre-renderizzata in Blender — con una plate la
        // camera non puo' muoversi di un pixel o il compositing si stacca.
        // I valori qui sotto sono quelli documentati in docs/camera.md:
        // se li tocchi, aggiorna quel file o il bake non combacia piu'.
        browsePos.set(0.1, 1.18, 4.6);
        // Lo sguardo torna sull'asse: con il bersaglio a 0.16 il pezzo a
        // fuoco cadeva un 4% a sinistra del centro — poco, ma il titolo
        // sopra e' centrato e il disallineamento si legge. La camera resta
        // spostata di lato (0.1), cosi' la prospettiva non e' frontale.
        browseLook.set(0.0, 0.84, 0);
        flyPos.set(-13, 7.2, 11);
        flyLook.set(2, 0.2, 0);
        ctrl.set(3.5, 2.4, 6.4);
        const e = f * f * f * (f * (6 * f - 15) + 10);
        const i1 = 1 - e;
        camera.position.set(
          flyPos.x * i1 * i1 + ctrl.x * 2 * e * i1 + browsePos.x * e * e,
          flyPos.y * i1 * i1 + ctrl.y * 2 * e * i1 + browsePos.y * e * e,
          flyPos.z * i1 * i1 + ctrl.z * 2 * e * i1 + browsePos.z * e * e,
        );
        camera.lookAt(
          flyLook.x + (browseLook.x - flyLook.x) * e,
          flyLook.y + (browseLook.y - flyLook.y) * e,
          flyLook.z + (browseLook.z - flyLook.z) * e,
        );
        // rollio: forte in volo, un filo RESTA anche posata (inclinato)
        camera.rotateZ(-0.028 - 0.085 * i1);
      };

      // ---- la COREOGRAFIA: ogni tot un oggetto si mostra da solo ----------
      // timeline 0..1 su ~4.6s: storce l'asse e si alza (0-0.2), ruota di
      // tre quarti (0.12-0.42), il contenuto esce (0.3-0.52), tiene
      // (0.52-0.62), rientra (0.62-0.82), si riposa (0.78-1).
      let animItem = null;
      let animT = 0;
      let nextShowAt = performance.now() + 2600;
      const ANIM_S = reduced ? 0 : 4.6;

      const applyAnim = (item, t) => {
        // IL DIGITALE RESTA FISSO: non ha un retro stampato (su Sanity il
        // coverBack e' vuoto per OW04, 09, 15, 16, 17), quindi un giro di
        // tre quarti mostrerebbe solo cartone scuro.
        if (item.kind === "digital") return;
        const g = item.group;
        const lift = bell(t, 0, 0.2, 0.78, 0.97);
        const turn = bell(t, 0.12, 0.42, 0.6, 0.85);
        const out = bell(t, 0.3, 0.52, 0.62, 0.82);
        g.position.y = (item.groundY || 0) + lift * 0.16;
        g.rotation.x = -lift * 0.1;
        g.rotation.z = (h2(item.idx, 17) - 0.5) * 0.05 + lift * 0.07;
        g.rotation.y =
          item.basePhi +
          (h2(item.idx, 23) - 0.5) * 0.12 +
          turn * (item.kind === "cd" ? Math.PI : 0.6); // il CD FLIPPA al retro
        if (item.kind === "vinyl") {
          const p = item.parts;
          p.disc.position.x = p.discRestX + (p.discOutX - p.discRestX) * out;
        }
      };

      // ---- interazione: drag 1:1 + inerzia + snap; click naviga -----------
      const ray = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      let drag = null;
      let dragged = false;
      const unitsPerPx = () => {
        const w = host.clientWidth || 1;
        return (2 * 4.5 * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) / w;
      };
      const down = (e) => {
        if (!visRef.current) return;
        drag = { x: e.clientX, id: e.pointerId, lastX: e.clientX, lastT: performance.now() };
        dragged = false;
        vel = 0;
      };
      const move = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.lastX;
        const dt2 = Math.max(8, performance.now() - drag.lastT);
        drag.lastX = e.clientX;
        drag.lastT = performance.now();
        if (Math.abs(e.clientX - drag.x) > 6 && !dragged) {
          dragged = true;
          try {
            host.setPointerCapture(e.pointerId);
          } catch (err) {}
        }
        if (dragged) {
          targetX -= dx * unitsPerPx();
          vel = (-dx * unitsPerPx()) / (dt2 / 1000);
        }
      };
      const up = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const wasDrag = dragged;
        drag = null;
        dragged = false;
        if (wasDrag) return; // l'inerzia e lo snap fanno il resto
        // click: raycast sull'oggetto
        const rect = host.getBoundingClientRect();
        ndc.set(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        ray.setFromCamera(ndc, camera);
        const hit = ray.intersectObjects(row.children, true)[0];
        if (!hit) return;
        const idx = hit.object.userData.idx;
        if (idx === undefined) return;
        const fx = idx * SP - ((releases.length - 1) * SP) / 2;
        if (Math.abs(fx - targetX) < SP * 0.4) {
          const slug = releases[idx]?.slug;
          if (slug) router.push(`/releases/${slug}`);
        } else {
          targetX = fx;
        }
      };
      const wheel = (e) => {
        if (!visRef.current) return;
        targetX += (e.deltaY + e.deltaX) * 0.0035;
      };
      host.addEventListener("pointerdown", down);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      host.addEventListener("wheel", wheel, { passive: true });

      // ============ OCCLUSIONE IN SCREEN SPACE (GTAO) ============
      // E' il segnale piu' forte di "render vero": scurisce il contatto fra
      // sasso e regolite, il bordo delle cover appoggiate, l'interno delle
      // conche dei crateri. Senza, ogni oggetto sembra APPOGGIATO SOPRA
      // invece che dentro la polvere — una delle ragioni del "finto".
      // Il target va dichiarato RGBA con clearAlpha 0, o il composer
      // restituisce un fondo opaco e si perde la home dietro.
      const rt = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        samples: coarse ? 0 : 2,
      });
      const composer = new EffectComposer(renderer, rt);
      const renderPass = new RenderPass(scene, camera);
      renderPass.clearAlpha = 1; // il cielo lo dipinge il quad di A|V
      composer.addPass(renderPass);
      const gtao = new GTAOPass(scene, camera, 1, 1);
      gtao.output = GTAOPass.OUTPUT.Default;
      gtao.updateGtaoMaterial({
        radius: 0.34,          // raggio corto: contatti, non ombre finte
        distanceExponent: 1.1,
        thickness: 0.5,
        scale: 1.25,
        samples: coarse ? 8 : 16,
      });
      // GTAO ridisegna la scena con un materiale di normali: il quad del
      // cielo (depthWrite off, a schermo intero) va nascosto o si prende il
      // buffer delle normali di tutta l'inquadratura
      {
        const gr = gtao.render.bind(gtao);
        gtao.render = (...a) => {
          skyMesh.visible = false;
          gr(...a);
          skyMesh.visible = true;
        };
      }
      const owQS = new URLSearchParams(location.search);
      if (!coarse && !owQS.has("noao")) composer.addPass(gtao);

      // ---- il grading di A|V, e qui dentro l'encode lineare -> sRGB -------
      // index.html:1613-1640. Saturazione tenuta a 1: A|V la abbassa, ma
      // abbassarla qui tingerebbe le cover, e il cliente le vuole fedeli.
      const gradePass = new ShaderPass({
        uniforms: avGradeUniforms(THREE, {
          // SPALLA PIU' LUNGA (27.11). Con uHl .5 la compressione comincia a
          // 0.8 e tutto cio' che sta sopra arriva comunque a 1: le creste al
          // sole e i bianchi delle cover uscivano tagliati, piatti. A .82 il
          // ginocchio scende a 0.67 e la luce ci mette il doppio ad arrivare
          // al bianco — i mezzi toni restano dove sono, si piega solo la cima.
          uHl: { value: 0.82 },
          // il contrasto resta quello di prima: a 1.14 il terreno guadagnava
          // ma le COVER si impastavano — e il grading passa su tutto
          uCon: { value: 1.08 },
        }),
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: AV_GRADE_FS,
      });
      composer.addPass(gradePass);

      const resize = () => {
        const { clientWidth: w, clientHeight: hh } = host;
        if (!w || !hh) return;
        renderer.setSize(w, hh, false);
        composer.setSize(w, hh);
        gtao.setSize(w, hh);
        const dpr = renderer.getPixelRatio();
        gradePass.uniforms.uRes.value.set(w * dpr, hh * dpr);
        camera.aspect = w / hh;
        // INQUADRATURA ORIZZONTALE BLOCCATA. Il campo 32 gradi e' tarato sul
        // 16:10 (ed e' quello che va in docs/camera.md per il bake). Su un
        // telefono in verticale l'aspetto crolla a 0.46 e con un campo
        // verticale fisso la larghezza inquadrata passa da 4.1 a 1.2 unita':
        // la cover copriva tutto lo schermo. Qui si tiene la stessa LARGHEZZA
        // e si apre il campo verticale, con un tetto a 55 gradi — oltre, la
        // prospettiva comincia a stirare i bordi.
        // Sopra il 16:10 non si tocca niente: li' vale il valore del bake.
        const FOV_REF = 32;
        const ASP_REF = 1.6;
        camera.fov =
          camera.aspect < ASP_REF
            ? Math.min(
                55,
                (2 * Math.atan((Math.tan((FOV_REF * Math.PI) / 360) * ASP_REF) / camera.aspect) *
                  180) /
                  Math.PI,
              )
            : FOV_REF;
        camera.updateProjectionMatrix();
        // index.html:3931 — px = 1.4/uRes.y, cioe' la dimensione angolare di
        // un pixel con la SUA proiezione. La nostra e' molto piu' stretta
        // (32 contro 73 gradi), quindi la formula resta ma col nostro FOV:
        // px = 2*tan(fov/2)/altezza. Con il valore nativo il LOD avrebbe
        // sfocato il terreno di 2,6 volte piu' del dovuto.
        landUni.uPx.value =
          (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, hh * dpr);
        // la taglia di un granello in pixel: deve seguire la risoluzione del
        // buffer, o su un retina la polvere e' meta'
        dust.mat.uniforms.uPxScale.value = hh * dpr * 0.012;
      };
      const ro = new ResizeObserver(resize);
      ro.observe(host);
      resize();

      const minX = -((releases.length - 1) * SP) / 2;
      const maxX = ((releases.length - 1) * SP) / 2;
      let lastFocus = -1;
      let wasVisible = false;
      let raf = 0;
      let last = performance.now();

      const frame = (now) => {
        raf = requestAnimationFrame(frame);
        if (!texArmed && visRef.current) armTex();
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        if (!visRef.current) {
          // fuori vista: si riavvolge la planata, zero lavoro
          wasVisible = false;
          if (!reduced) flight = 0;
          return;
        }
        if (!wasVisible) {
          wasVisible = true;
          nextShowAt = now + 2600;
          if (!reduced) flightT0 = now;
        }

        // uscita dalla vista: la camera RIPARTE in volo (contro-planata
        // breve), niente zoomate CSS — e' la stessa camera che se ne va
        if (exitRef.current && !reduced) {
          if (!exitT0) {
            exitT0 = now;
            flightAtExit = flight;
          }
          flight = Math.max(0, flightAtExit * (1 - (now - exitT0) / 560));
        } else {
          exitT0 = 0;
          // 1800 -> 3400 (03.12, Marco): l'ingresso e' una ripresa, non un
          // arrivo — la planata indugia e si posa piano
          if (flight < 1 && !reduced) flight = Math.min(1, (now - flightT0) / 3400);
        }

        // inerzia + snap quando la corsa muore
        if (!drag) {
          targetX += vel * dt;
          vel *= Math.exp(-dt / 0.35);
          if (Math.abs(vel) < 0.25) {
            const snapTo = Math.round((targetX - minX) / SP) * SP + minX;
            targetX += (snapTo - targetX) * Math.min(dt * 6, 1);
          }
        }
        targetX = Math.max(minX - SP * 0.4, Math.min(maxX + SP * 0.4, targetX));
        camX += (targetX - camX) * (1 - Math.exp(-dt / 0.16));
        row.rotation.y = -camX / ARC_R; // lo sfoglio e' la ROTAZIONE dell'arco
        camPose(flight, now / 1000);

        // ---- le uniform della materia di A|V -----------------------------
        const tSec = now / 1000;
        landUni.uT.value = tSec;

        // IL SUOLO CHE C'E' ADESSO, e di quanto e' scorso. Il volo e' molto
        // piu' lento di quello della pagina /terrain: li' sei in volo, qui
        // stai guardando dei dischi e il terreno e' il luogo attorno —
        // deve vivere, non viaggiare.
        {
          const g = suoli.step(dt);
          if (g) {
            suolo = g;
            landUni.uHa.value = g.A.hTex;
            landUni.uAa.value = g.A.aTex;
            landUni.uHb.value = g.B.hTex;
            landUni.uAb.value = g.B.aTex;
            landUni.uBl.value = g.e;
            landUni.uDk.value = Math.max(0.7, g.dk) * 1.35; // vedi nota su uDk
            landUni.uA.value = 0.85 * g.exp;
          }
          // 0.0016 era un centimetro al secondo: non si vedeva. Qui la
          // terra scorre di ~0.2 unita' di scena al secondo — un passo
          // d'uomo. La mensola sotto i dischi resta piana (la maschera non
          // scorre), quindi i pezzi non ballano: scorre il paesaggio.
          dust.step(dt, landUni.uL.value);
          pan.x += dt * 0.034;
          pan.y -= dt * 0.016;
          landUni.uPan.value.set(pan.x, pan.y);
        }
        // il sole respira fra 10 e 26 gradi (index.html:4096)
        sunDir(tSec, SUN_YAW, landUni.uL.value);
        key.position.copy(landUni.uL.value).multiplyScalar(30);
        key.target.position.set(0, 0, 0);
        key.target.updateMatrixWorld();
        // il piano a fuoco e' il disco centrale, in unita' di A|V
        landUni.uFoc.value = camera.position.distanceTo(browseLook) / AV_UNIT;
        // la banda d'orizzonte segue la camera
        landUni.uInvProj.value.copy(camera.projectionMatrixInverse);
        landUni.uInvView.value.copy(camera.matrixWorld);
        // rientra ogni 512: oltre, l'hash della grana esce dalla precisione
        // del float e si organizza in righe orizzontali ferme
        gradePass.uniforms.uFr.value = Math.floor(now / 16.6) % 512;

        // i pezzi POGGIANO sul terreno vero: la mensola e' quasi piana, ma
        // la quota la decide la heightmap, non uno zero per decreto
        {
          const cy = Math.cos(row.rotation.y);
          const sy = Math.sin(row.rotation.y);
          for (const it of items) {
            const lx = Math.sin(it.basePhi) * ARC_R;
            const lz = Math.cos(it.basePhi) * ARC_R;
            const wx = lx * cy + lz * sy;
            const wz = -lx * sy + lz * cy - ARC_R;
            it.groundY = landHeight(wx, wz);
            if (it !== animItem) it.group.position.y = it.groundY;
            // LA CODA DELL'ANELLO NON SI DISEGNA. I pezzi che la rotazione
            // ha portato oltre il centro del cerchio stanno dando le spalle
            // alla camera, a venti unita' di distanza: sono coriandoli che
            // non appartengono a quello che stai guardando. Il taglio cade
            // DIETRO la collina, quindi non si vede nessuno sparire.
            it.group.visible = wz > -ARC_R - 1.5;
          }
        }

        const fi = Math.max(
          0,
          Math.min(releases.length - 1, Math.round((camX - minX) / SP)),
        );
        if (fi !== lastFocus) {
          lastFocus = fi;
          setFocusIdx(fi);
        }

        // LA CODA NON SI VEDE: il carosello e' un cerchio e la meta' lontana
        // starebbe dietro le creste, ma il land e' un passaggio di sfondo e
        // non puo' occludere. Qui i pezzi oltre la quinta posizione dal
        // fuoco si spengono del tutto — la nebbia copre il passaggio.
        // niente piu' spegnimento a mano della coda: ora il TERRENO la occlude
        // davvero (il blit scrive la depth). Resta un taglio larghissimo solo
        // come rete di sicurezza sul costo.
        for (const it of items) {
          let dd = Math.abs(it.idx - fi);
          if (dd > releases.length / 2) dd = releases.length - dd;
          it.group.visible = dd <= 8;
        }

        // regia delle coreografie: una alla volta, preferendo il fuoco
        // SOLO il pezzo selezionato al centro esegue la coreografia; se e'
        // un digitale (che resta fisso) non succede niente e si riprova poi
        if (!animItem && !reduced && flight >= 1 && now >= nextShowAt) {
          if (items[fi] && items[fi].kind !== "digital") {
            animItem = items[fi];
            animT = 0;
          } else {
            nextShowAt = now + 5000;
          }
        }
        if (animItem && animItem.idx !== fi) {
          // il fuoco e' cambiato a meta': il pezzo rientra subito in sede
          applyAnim(animItem, 1);
          animItem = null;
          nextShowAt = now + 2000;
        }
        if (animItem) {
          animT += dt / ANIM_S;
          if (animT >= 1) {
            applyAnim(animItem, 1);
            animItem = null;
            nextShowAt = now + 4200 + Math.random() * 3800;
          } else {
            applyAnim(animItem, animT);
          }
        }

        // il land PRIMA della scena: passaggio a schermo intero coi suoi
        // raggi, poi i pezzi sopra (non si occludono: il corridoio e' piano)
        composer.render();
      };
      raf = requestAnimationFrame(frame);

      cleanup = () => {
        cancelAnimationFrame(raf);
        clearTimeout(texArmTimer);
        ro.disconnect();
        host.removeEventListener("pointerdown", down);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        host.removeEventListener("wheel", wheel);
        scene.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) {
            (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => {
              if (m.map) m.map.dispose();
              m.dispose();
            });
          }
        });
        composer.dispose();
        rt.dispose();
        landGeo.dispose();
        ground.hTex.dispose();
        ground.aTex.dispose();
        noiseTex.dispose();
        rayGeo.dispose();
        rayMat.dispose();
        landMat.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [releases]);

  const focused = releases?.[focusIdx];

  return (
    <div className="rt-root">
      <div className="rt-stage" ref={hostRef} />
      {focused && (
        <div className="rt-info" aria-live="polite">
          {/* la pillola: lo stesso segno del menu — dice "selezionata" */}
          <span className="rt-chip">
            {focused.catalog} — {fmtOf(focused) || "digital"}
          </span>
          <span className="rt-artist">{focused.artist}</span>
          <span className="rt-title">{focused.title}</span>
        </div>
      )}
    </div>
  );
}
