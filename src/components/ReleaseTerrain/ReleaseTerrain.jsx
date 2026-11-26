"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import "./release-terrain.css";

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
      const { OutputPass } = await import("three/examples/jsm/postprocessing/OutputPass.js");

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.shadowMap.enabled = !coarse;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.setClearColor(0x000000, 0);
      host.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      // la nebbia prende il tono del terreno e CHIUDE PRESTO: oltre il
      // secondo disco il pezzo e' gia' dentro la foschia, cosi' la coda del
      // cerchio sparisce dietro la montagna invece di galleggiare in fila
      // NIENTE FOG sulla Luna: non c'e' atmosfera, il lontano resta nitido e
      // l'orizzonte taglia netto contro il nero. La profondita' la danno la
      // scala dei crateri e l'orizzonte, che sulla Luna e' vicino.
      scene.fog = null;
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
      // 700 -> 1200: a dpr 2 la cover a fuoco occupa ~1000 px fisici e a 700
      // veniva INGRANDITA (immagine molle). 1200 copre anche gli schermi
      // grandi senza pesare troppo.
      const cover = (r, size = 1200) => {
        // v=2: le risposte TRONCATE di prima restano in cache del browser con
        // Cache-Control immutable; cambiare la URL e' l'unico modo di
        // scavalcarle senza chiedere a mano uno svuotamento cache
        const t = texLoader.load(
          `/api/cover?v=2&u=${encodeURIComponent(`${r.cover}?w=${size}&h=${size}&fit=crop&auto=format`)}`,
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
      //  IL LAND = "Terra" di A|V, portato dal SORGENTE (il programma con
      //  #define LAND, index.html righe 3882-3963). NON e' una mesh e non
      //  sono scan-line (quelle sono Relic, un altro layer): e' un
      //  HEIGHTFIELD RAYMARCHATO con luce vera. Formule verbatim:
      //   - marcia: passo max(.0015+t*.0022, d*.55), LOD log2(t*px*TS) per
      //     il cone-tracing, poi 6 bisezioni fra gli ultimi due passi;
      //   - Mc(): la stessa altezza letta 9x piu' grande a LOD 5 -> creste,
      //     dirupi e pareti lontane attorno al terreno fine;
      //   - ombra morbida: 12 passi verso la luce radente, sh = min(sh,
      //     clamp((p.y-h)*12/st)), st += .006 + st*.35;
      //   - cavita' (l'occlusione vera): cav = H(lb+4.5) - H(lb), cioe' la
      //     differenza fra l'altezza sfocata e quella nitida;
      //   - blocco LAND M67: ao=clamp(1-cav*7,.3,1), difL=(nl*.8+.2nl^2)*
      //     (.12+.88*smoothstep(sh)), filL=(.11+.2*n.y)*ao, e le cime piatte
      //     piu' chiare dei fianchi ripidi: mix(.72,1.08,smoothstep(.45,.97,n.y));
      //   - chiave calda (1.05,1,.93)*4.1 + CIELO FREDDO (.78,.9,1.15)*2.6;
      //   - il pigmento vive nelle crepe: crack=smoothstep(.012,.1,cav);
      //   - foschia nelle valli a BANCHI che derivano, e prende luce quando
      //     la guardi: vm=(1-exp(-t*k))*exp(-P.y/(mh*.55))*.6, sc2=dot(rd,uL)^5.
      //  Le distanze sono scalate (DK): il mondo di A|V vive in ~11 unita',
      //  il nostro in ~33 — le CURVE restano identiche.
      // =====================================================================
      const TS = 1024; // crateri piccoli leggibili (512 li perdeva nel filtro)
      const DK = 0.33;

      // ============ IL SUOLO LUNARE: CRATERI MULTI-SCALA ============
      // I crateri NON si possono valutare dentro la marcia: servirebbero ~45
      // valutazioni per campione di altezza x 96 passi per pixel. Si
      // SPLATTANO una volta sola nella heightmap (si itera sui crateri, non
      // sui pixel: costo = somma delle loro aree, non il quadrato della
      // texture) e la marcia poi legge una texture con le mipmap.
      //
      // Distribuzione POWER-LAW come sulla Luna: pochi grandi, molti medi,
      // moltissimi piccoli, SOVRAPPOSTI. Ogni cratere ha conca + bordo
      // rialzato + ejecta che sfuma; l'eta' decide se e' netto o eroso.
      const HF = new Float32Array(TS * TS);
      {
        // rumore di base: la regolite larga su cui stanno i crateri
        for (let j = 0; j < TS; j++) {
          for (let i2 = 0; i2 < TS; i2++) {
            const u = (i2 / TS) * 28;
            const v = (j / TS) * 28;
            HF[j * TS + i2] = fbm2(u, v) * 0.22 + fbm2(u * 3.1, v * 3.1) * 0.06;
          }
        }
        let rs = 20260726;
        const rnd = () => {
          rs = (rs * 1664525 + 1013904223) >>> 0;
          return rs / 4294967296;
        };
        // sei ottave di taglia: il raggio si dimezza, il numero quadruplica
        let radius = TS * 0.21;
        let count = 3;
        for (let oct = 0; oct < 6; oct++) {
          for (let k = 0; k < count; k++) {
            const cx = rnd() * TS;
            const cy = rnd() * TS;
            const R = radius * (0.65 + 0.7 * rnd());
            // eta': 0 = fresco (netto, bordo alto, ejecta), 1 = eroso (molle)
            const age = rnd();
            const sharp = 1 - age;
            const depth = R * 0.14 * (0.45 + 0.55 * sharp);
            const rimH = depth * (0.55 + 0.5 * sharp);
            const reach = Math.ceil(R * (1 + 0.8 * sharp));
            for (let dy = -reach; dy <= reach; dy++) {
              for (let dx = -reach; dx <= reach; dx++) {
                const d = Math.hypot(dx, dy) / R;
                if (d > 1 + 0.8 * sharp) continue;
                let h;
                if (d < 1) {
                  // conca parabolica + bordo che si alza sul labbro
                  h = -depth * (1 - d * d) * (0.55 + 0.45 * sharp);
                  h += rimH * Math.exp(-Math.pow((d - 1) * (2.2 + 3 * sharp), 2));
                } else {
                  // fuori: il labbro che scende e l'ejecta che sfuma
                  const t2 = d - 1;
                  h = rimH * Math.exp(-Math.pow(t2 * (2.2 + 3 * sharp), 2));
                  h += depth * 0.16 * sharp * Math.exp(-t2 * 2.4);
                }
                const xx = ((Math.round(cx + dx) % TS) + TS) % TS;
                const yy = ((Math.round(cy + dy) % TS) + TS) % TS;
                HF[yy * TS + xx] += h / (TS * 0.1);
              }
            }
          }
          radius *= 0.5;
          count *= 4;
        }
      }
      // normalizzazione in 0..1 per gli 8 bit della texture
      let hMin = Infinity;
      let hMax = -Infinity;
      for (let i2 = 0; i2 < HF.length; i2++) {
        if (HF[i2] < hMin) hMin = HF[i2];
        if (HF[i2] > hMax) hMax = HF[i2];
      }
      // ============ IL SUOLO: MESH VERA, non raymarch ============
      // Il raymarch procedurale e' stato abbandonato (26.11): combatteva una
      // classe di bug tutta sua — spazio colore (valori lineari scritti su un
      // canvas sRGB = terreno nero), depth scritta a mano, smoothstep con
      // edge0>edge1 che la specifica GLSL lascia UNDEFINED, LOD del cone
      // tracing — e comunque non era la strada: con la camera fissa il fondo
      // diventera' una PLATE renderizzata in Blender (vedi docs/camera.md).
      // Una mesh spostata dalla stessa heightmap dei crateri invece usa la
      // pipeline di three: depth corretta di default, ombre vere dal sole,
      // tone mapping e color management del renderer. Ed e' gia' il PROXY
      // su cui monteremo la plate.
      const bilinear = (u, v) => {
        // u,v in 0..1 sulla heightmap (ripetuta)
        const x = ((u % 1) + 1) % 1 * TS;
        const y = ((v % 1) + 1) % 1 * TS;
        const x0 = Math.floor(x), y0 = Math.floor(y);
        const fx = x - x0, fy = y - y0;
        const x1 = (x0 + 1) % TS, y1 = (y0 + 1) % TS;
        const a00 = HF[y0 * TS + x0], a10 = HF[y0 * TS + x1];
        const a01 = HF[y1 * TS + x0], a11 = HF[y1 * TS + x1];
        return (a00 * (1 - fx) + a10 * fx) * (1 - fy) + (a01 * (1 - fx) + a11 * fx) * fy;
      };
      const H_SCALE = 2.2;   // quota del rilievo, in unita' di scena
      const H_UV = 0.021;    // quanto e' grande il motivo (mondo -> uv)
      const landHeight = (x, z) => {
        // la PIANA dove appoggiano i dischi: il rilievo si spegne dentro la
        // corona dell'arco e cresce fuori, verso l'orizzonte
        const r = Math.hypot(x, z + ARC_R);
        // 0 sulla PIANA (dove stanno camera e dischi, raggio grande), 1 sulle
        // creste (dentro, verso il perno). Era invertita: le colline finivano
        // addosso alla camera e seppellivano i dischi.
        // I CRATERI DEVONO ESSERCI ANCHE SULLA PIANA: prima la maschera
        // azzerava il rilievo proprio dove guarda la camera, e restavano dune
        // lisce + una texture di rumore — il motivo per cui leggeva "finto".
        // Sulla piana il rilievo resta al 42% (crateri larghi e bassi, con il
        // loro bordo), sulle creste va al 100%.
        const inner = 1 - Math.min(1, Math.max(0, (r - (ARC_R - 5.5)) / 3.9));
        const relief = 0.42 + 0.58 * inner;
        const far = Math.min(1, Math.max(0, (-z - 2) / 14));
        // CENTRATO sullo zero: il campo normalizzato ha media ~0.41, quindi
        // moltiplicarlo per il rilievo alzava tutta la piana di mezza unita'
        // e i dischi ci affondavano dentro. Cosi' invece i crateri SCAVANO e
        // i bordi SI ALZANO attorno a un piano che resta a quota zero.
        const h = (bilinear(x * H_UV, z * H_UV) - hMin) / (hMax - hMin) - 0.41;
        return h * H_SCALE * relief * (1 + far * 0.9) + 0.004;
      };

      const SEG = coarse ? 150 : 300;
      const landGeo = new THREE.PlaneGeometry(190, 120, SEG, SEG);
      landGeo.rotateX(-Math.PI / 2);
      landGeo.translate(0, 0, -28); // il grosso del suolo sta davanti alla camera
      {
        const pos = landGeo.attributes.position;
        for (let i2 = 0; i2 < pos.count; i2++) {
          pos.setY(i2, landHeight(pos.getX(i2), pos.getZ(i2)));
        }
        landGeo.computeVertexNormals();
      }

      // la NORMAL MAP del dettaglio fine (regolite + micro-crateri): e' lei a
      // dare la materia da vicino, dove i vertici della mesh non arrivano
      const NS = 512;
      const nrm = new Uint8Array(NS * NS * 4);
      {
        const fine = (x, y) => {
          const r1 = 1 - Math.abs(2 * fbm2(x * 13.0, y * 13.0) - 1);
          const r2 = 1 - Math.abs(2 * fbm2(x * 31.0 + 7, y * 31.0 + 3) - 1);
          const r3 = 1 - Math.abs(2 * fbm2(x * 67.0 + 17, y * 67.0 + 5) - 1);
          return r1 * r1 * 0.46 + r2 * r2 * 0.32 + r3 * r3 * 0.22;
        };
        const st = 1 / NS;
        for (let j = 0; j < NS; j++) {
          for (let i2 = 0; i2 < NS; i2++) {
            const u = i2 * st * 8, v = j * st * 8;
            const dx = fine(u + st * 8, v) - fine(u - st * 8, v);
            const dz = fine(u, v + st * 8) - fine(u, v - st * 8);
            const nx = -dx * 26, nz = -dz * 26;
            const len = Math.hypot(nx, nz, 1);
            const k2 = (j * NS + i2) * 4;
            nrm[k2] = ((nx / len) * 0.5 + 0.5) * 255;
            nrm[k2 + 1] = ((nz / len) * 0.5 + 0.5) * 255;
            nrm[k2 + 2] = (1 / len) * 0.5 * 255 + 128;
            nrm[k2 + 3] = 255;
          }
        }
      }
      const landNormal = new THREE.DataTexture(nrm, NS, NS, THREE.RGBAFormat);
      landNormal.wrapS = landNormal.wrapT = THREE.RepeatWrapping;
      // le DataTexture nascono con filtro NEAREST: senza questo il dettaglio
      // usciva a BLOCCHI quadrati invece che come grana
      landNormal.magFilter = THREE.LinearFilter;
      landNormal.minFilter = THREE.LinearMipmapLinearFilter;
      landNormal.generateMipmaps = true;
      landNormal.anisotropy = 4;
      landNormal.repeat.set(14, 9); // morbido e largo, mai una grana a vista
      landNormal.needsUpdate = true;

      const landMat = new THREE.MeshStandardMaterial({
        // albedo LUNARE: basso (~0.13) e neutro. La luminosita' delle foto
        // Apollo viene dall'esposizione, non da una pietra chiara.
        color: new THREE.Color(0.175, 0.172, 0.168),
        roughness: 1,
        metalness: 0,
        // NIENTE NORMAL MAP (26.11). Qualunque valore mostrava il MOIRE' del
        // tiling — un tappeto a coste che urla "texture procedurale". Nelle
        // foto Apollo la regolite e' liscia e vellutata: il dettaglio sono i
        // CRATERI (geometria) e i SASSI (istanze), e la materia la fanno le
        // ombre lunghe. Se servira' una micro-grana andra' presa dal bake
        // di Blender, non da un tile.
        envMapIntensity: 0.06, // cielo nero: quasi nessun ambiente
      });
      const landMesh = new THREE.Mesh(landGeo, landMat);
      landMesh.receiveShadow = !coarse;
      landMesh.castShadow = false;
      scene.add(landMesh);

      // ============ I SASSI: InstancedMesh, non texture ============
      // Sono loro a dare la SCALA e a far leggere il suolo come un luogo:
      // tanti piccoli, pochi grandi (legge di potenza), sparsi piu' fitti
      // nelle conche, affondati per meta' nella regolite e tutti con
      // rotazione propria. Una sola geometria, un solo draw call.
      {
        const ROCKS = coarse ? 260 : 900;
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

      // ---- luci: chiave RADENTE (ombre lunghe = 67P), stacco freddo tenue --
      // LUCE APOLLO: UN solo sole duro e radente (13 gradi sull'orizzonte,
      // la direzione documentata in docs/camera.md), ombre lunghe quasi
      // nere, fill quasi zero. E' l'assenza di riempimento a dare la
      // lettura lunare, non la quantita' di luce.
      const key = new THREE.DirectionalLight(0xfff4e6, 4.0);
      // SOLE DI LATO e BASSO (12 gradi): le ombre lunghe devono RADERE il
      // quadro da sinistra a destra. Col sole da dietro-sinistra cadevano
      // dietro i dischi e non si vedevano — ed e' l'ombra lunga, non la
      // texture, il segno piu' forte della Luna.
      // 18 gradi: abbastanza basso da dare ombre lunghe, abbastanza alto da
      // farle CADERE DENTRO il quadro invece che fuori dal bordo
      // frontale-sinistra e BASSO (~18 gradi): col sole di puro fianco le
      // facce delle cover restavano nere. Cosi' le prende di striscio e
      // l'ombra cade indietro a destra, dentro il quadro.
      key.position.set(-17.0, 7.2, 11.0);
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
      scene.add(key);
      const rim = new THREE.DirectionalLight(0xc7e0ff, 0.16);
      rim.position.set(3.4, 2.6, -3.2);
      scene.add(rim);
      // cielo NERO: l'ambiente e' solo il rimbalzo del suolo su se stesso
      // il riempimento minimo: senza IBL i pezzi stampati resterebbero neri
      // sul lato in ombra. Resta BASSO — e' l'assenza di fill a dare la Luna.
      scene.add(new THREE.AmbientLight(0x2a2724, 0.55));
      // e un emisferico appena accennato: cielo nero sopra, regolite sotto —
      // e' il solo "rimbalzo" fisicamente sensato su un suolo lunare
      scene.add(new THREE.HemisphereLight(0x0a0a0c, 0x6b6660, 0.34));

      // ---- materiali comuni, tutti OPACHI -------------------------------
      const paperSide = new THREE.MeshStandardMaterial({ color: 0x8a847a, roughness: 0.95 });
      const paperDark = new THREE.MeshStandardMaterial({ color: 0x22201e, roughness: 0.96 });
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
        const coverMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });
        const item = { kind, release: r, group: g, idx: i, anim: null, parts: {} };

        if (kind === "vinyl") {
          const S = 1.5;
          const sleeve = new THREE.Mesh(new THREE.BoxGeometry(S, S, 0.016), [
            paperSide, paperSide, paperSide, paperSide,
            coverMat,
            paperDark,
          ]);
          sleeve.position.y = S / 2 + 0.008;
          sleeve.castShadow = sleeve.receiveShadow = !coarse;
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
          const label = new THREE.Mesh(
            new THREE.CircleGeometry(0.225, 48),
            new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 }),
          );
          label.position.z = 0.0041;
          disc.add(label);
          const hole = new THREE.Mesh(
            new THREE.CircleGeometry(0.02, 24),
            new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 1 }),
          );
          hole.position.z = 0.0052;
          disc.add(hole);
          disc.position.set(0.12, S / 2 + 0.008, -0.014);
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
          const backMat = r.backSmall
            ? new THREE.MeshStandardMaterial({
                map: (() => {
                  // v=2: le risposte TRONCATE di prima restano in cache del browser con
        // Cache-Control immutable; cambiare la URL e' l'unico modo di
        // scavalcarle senza chiedere a mano uno svuotamento cache
        const t = texLoader.load(
                    `/api/cover?v=2&u=${encodeURIComponent(`${r.back}?w=1200&h=1200&fit=crop&auto=format`)}`,
                  );
                  t.colorSpace = THREE.SRGBColorSpace;
                  return t;
                })(),
                roughness: 0.92,
              })
            : paperDark;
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
          const hingeMat = new THREE.MeshStandardMaterial({ color: 0xd9dde0, roughness: 0.4 });
          for (const hy of [-0.3, 0.3]) {
            const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.22, 0.075), hingeMat);
            hinge.position.set(-P / 2 + 0.018, Y + hy, 0);
            g.add(hinge);
          }
          item.parts = {};
                } else {
          // digitale: una stampa sottile, niente supporto
          const S = 1.32;
          const card = new THREE.Mesh(new THREE.BoxGeometry(S, S, 0.008), [
            paperSide, paperSide, paperSide, paperSide,
            coverMat,
            paperDark,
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
        browseLook.set(0.16, 0.84, 0);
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
        if (item.kind === "digital") return; // il digitale RESTA FISSO
        const g = item.group;
        const lift = bell(t, 0, 0.2, 0.78, 0.97);
        const turn = bell(t, 0.12, 0.42, 0.6, 0.85);
        const out = bell(t, 0.3, 0.52, 0.62, 0.82);
        g.position.y = lift * 0.16;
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
        samples: coarse ? 0 : 4,
      });
      const composer = new EffectComposer(renderer, rt);
      const renderPass = new RenderPass(scene, camera);
      renderPass.clearAlpha = 0;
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
      if (!coarse) composer.addPass(gtao);
      composer.addPass(new OutputPass());

      const resize = () => {
        const { clientWidth: w, clientHeight: hh } = host;
        if (!w || !hh) return;
        renderer.setSize(w, hh, false);
        composer.setSize(w, hh);
        gtao.setSize(w, hh);
        camera.aspect = w / hh;
        camera.updateProjectionMatrix();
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
          if (flight < 1 && !reduced) flight = Math.min(1, (now - flightT0) / 1800);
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
        landNormal.dispose();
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
          <span className="rt-cat">
            {focused.catalog} — {fmtOf(focused) || "digital"}
          </span>
          <span className="rt-title">
            {focused.artist} — {focused.title}
          </span>
        </div>
      )}
    </div>
  );
}
