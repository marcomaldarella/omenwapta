"use client";

import { useEffect, useRef } from "react";
import "./logo-extrude.css";

/**
 * Il marchio OW estruso in 3D: metallo brunito che gira seguendo il mouse.
 *
 * La sagoma arriva già pulita da `public/ow-shape.json`
 * (vedi scripts/bake-logo-shape.py). Come sulla hero di Powerhouse Lab:
 * calotte piatte e fianchi smussati sono material group separati, perché
 * smoothare le normali su tutto piegherebbe le facce frontali in striature.
 */
/**
 * Mappe procedurali del cemento: la grana viene da rumore a più ottave, i
 * pori da picchi isolati dello stesso rumore (elevati a potenza restano
 * pochi e piccoli). Dal rilievo si ricava la normal col gradiente; colore e
 * rugosità variano a chiazze larghe, così nessuna faccia è piatta uguale.
 */
async function makeConcreteMaps(THREE) {
  // 1024: il doppio di risoluzione per leggere aggregato, spilli e
  // cavillature da vicino. Il calcolo e' ~4x: si cede il thread ogni blocco
  // di righe, la dissolvenza di .logo3d copre l'attesa.
  const S = 1024;
  // hash intero (iq): ~10x di Math.sin — a 1024² la differenza e' il
  // monolite che appare subito invece che dopo secondi di "solo shader"
  const hash = (x, y) => {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const valueNoise = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi);
    const b = hash(xi + 1, yi);
    const c = hash(xi, yi + 1);
    const d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x, y, octaves) => {
    let value = 0;
    let amp = 0.5;
    let freq = 1;
    for (let o = 0; o < octaves; o++) {
      value += amp * valueNoise(x * freq, y * freq);
      freq *= 2.07;
      amp *= 0.5;
    }
    return value;
  };

  const height = new Float32Array(S * S);
  // RGBA, NON RedFormat: three legge la rugosita' dal canale VERDE — con una
  // texture solo-R il sample torna g=0 e il materiale diventa uno specchio
  // (era questo il lucido che il cliente ha bocciato due volte)
  const rough = new Uint8Array(S * S * 4);
  const albedo = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    if ((y & 127) === 127) await new Promise((r) => setTimeout(r, 0));
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const u = (x / S) * 26;
      const v = (y / S) * 26;

      // INTONACO FRATTAZZATO A SPIRALI (la texture di riferimento): vortici
      // di creste concentriche attorno a centri sparsi, che si incontrano
      // come impronte. Niente pori a graniglia (puntinavano come un dither,
      // bocciato) e niente lucido: il frattazzo e' materia opaca.
      const grain = fbm(u * 4.2, v * 4.2, 3); // sabbia fine, pesa pochissimo
      const blotch = fbm(u * 0.4, v * 0.4, 3); // chiazze larghe di posa

      // coordinate deformate: le spirali non sono compassi, sono mano
      const wq = fbm(u * 0.7 + 31.7, v * 0.7 + 11.3, 3);
      const wr = fbm(u * 0.7 + 3.9, v * 0.7 + 27.1, 3);
      const uw = u + (wq - 0.5) * 1.6;
      const vw = v + (wr - 0.5) * 1.6;
      // i due vortici piu' vicini (griglia jitterata), ognuno con verso,
      // fase e una leggera spirale propria; al confine si fondono
      const CELL = 3.4;
      const ci = Math.floor(uw / CELL);
      const cj = Math.floor(vw / CELL);
      let d1 = 1e9, d2 = 1e9, p1 = 0, p2 = 0;
      for (let oj = -1; oj <= 1; oj++) {
        for (let oi = -1; oi <= 1; oi++) {
          const gi = ci + oi;
          const gj = cj + oj;
          const cx = (gi + hash(gi * 3 + 1, gj * 7 + 2)) * CELL;
          const cy = (gj + hash(gi * 5 + 4, gj * 11 + 6)) * CELL;
          const ddx = uw - cx;
          const ddy = vw - cy;
          const d = Math.hypot(ddx, ddy);
          const dir = hash(gi * 13 + 7, gj * 17 + 9) < 0.5 ? -1 : 1;
          const ph = hash(gi * 19 + 3, gj * 23 + 5) * 6.2832;
          const phase = d * 19 + dir * Math.atan2(ddy, ddx) * 2 + ph;
          if (d < d1) { d2 = d1; p2 = p1; d1 = d; p1 = phase; }
          else if (d < d2) { d2 = d; p2 = phase; }
        }
      }
      const wgt = d1 + d2 > 1e-6 ? d2 / (d1 + d2) : 1;
      const ridge = (Math.sin(p1) * wgt + Math.sin(p2) * (1 - wgt)) * 0.5 + 0.5;

      // la crosta bruciata (reference: il marchio in pietra carbonizzata e
      // il suolo di 67P): rumore ridged eroso, che fa le croste e i colmi
      // che prendono la luce radente
      const crust = 1 - Math.abs(2 * fbm(u * 2.2 + 17.3, v * 2.2 + 41.9, 4) - 1);

      height[i] =
        ridge * 0.3 + crust * crust * 0.42 + blotch * 0.22 + grain * 0.06;
      // MAI lucido: rugosita' sempre piena, nei solchi ancora piu' spenta
      const rv = Math.max(
        0,
        Math.min(255, (0.9 + blotch * 0.06 + (1 - ridge) * 0.04) * 255),
      );
      rough[i * 4] = rv;
      rough[i * 4 + 1] = rv; // il canale che three campiona davvero
      rough[i * 4 + 2] = rv;
      rough[i * 4 + 3] = 255;

      // tono basso: pietra scura quasi carbonizzata, il chiaro lo fanno
      // solo i colmi sotto la luce radente
      const tone =
        0.52 +
        (blotch - 0.5) * 0.1 +
        (ridge - 0.5) * 0.08 +
        (crust - 0.5) * 0.12 +
        (grain - 0.5) * 0.02;
      const c = Math.max(0, Math.min(1, tone));
      const j = i * 4;
      albedo[j] = c * 253;
      albedo[j + 1] = c * 250;
      albedo[j + 2] = c * 243;
      albedo[j + 3] = 255;
    }
  }

  // normal map dal gradiente dell'altezza (Sobel ridotto ai vicini)
  const normal = new Uint8Array(S * S * 4);
  const at = (x, y) => height[((y + S) % S) * S + ((x + S) % S)];
  // tenuta bassa: con la crosta ridged un gradiente forte fa la pelle
  // martellata che brilla — e il marchio non e' MAI lucido (da 3.2 a 2.0
  // dopo il secondo richiamo del cliente: le micro-facce erano speculari)
  const strength = 2.0;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * S + x) * 4;
      normal[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      normal[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
      normal[i + 2] = (1 / len) * 0.5 * 255 + 128;
      normal[i + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(normal, S, S, THREE.RGBAFormat);
  const roughnessMap = new THREE.DataTexture(rough, S, S, THREE.RGBAFormat);
  const map = new THREE.DataTexture(albedo, S, S, THREE.RGBAFormat);
  map.colorSpace = THREE.SRGBColorSpace;
  for (const t of [normalMap, roughnessMap, map]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    // ripetizione bassa: i granelli restano grandi e leggibili, non rumore
    t.repeat.set(1.0, 1.0);
    t.needsUpdate = true;
  }
  return { map, normalMap, roughnessMap };
}

// `apiRef`: chi lo passa riceve { setMark } e puo' far MORFARE la materia
// (colore, rugosita', rilievo, luci) insieme al look — il metodo di A|V
// esteso al monolite. Senza apiRef il componente resta identico a prima.
export default function LogoExtrude({ className = "", apiRef = null }) {
  const hostRef = useRef(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      const { toCreasedNormals, mergeGeometries } = await import(
        "three/examples/jsm/utils/BufferGeometryUtils.js"
      );
      const { TessellateModifier } = await import(
        "three/examples/jsm/modifiers/TessellateModifier.js"
      );
      const { RoomEnvironment } = await import(
        "three/examples/jsm/environments/RoomEnvironment.js"
      );
      const { EffectComposer } = await import(
        "three/examples/jsm/postprocessing/EffectComposer.js"
      );
      const { RenderPass } = await import("three/examples/jsm/postprocessing/RenderPass.js");
      const { GTAOPass } = await import("three/examples/jsm/postprocessing/GTAOPass.js");
      const { OutputPass } = await import("three/examples/jsm/postprocessing/OutputPass.js");
      const shapeData = await fetch("/ow-shape.json").then((r) => r.json());
      // le mappe si calcolano PRIMA di creare renderer e scena: la funzione
      // cede il thread a blocchi di righe e un unmount qui non lascia nulla
      const maps = await makeConcreteMaps(THREE);
      if (disposed) return;

      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const coarse = window.matchMedia("(pointer: coarse)").matches;

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.9;
      // le ombre portate (anche quelle che il marchio getta su se stesso negli
      // incavi) sono metà del volume: senza, la forma resta una decalcomania
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      // il canvas sta SOPRA lo shader di sfondo: deve restare trasparente
      renderer.setClearColor(0x000000, 0);
      host.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
      camera.position.set(0, 0, 2.5);

      // --- sagoma -> estrusione ---
      const shapes = shapeData.groups.map(({ outer, holes }) => {
        const shape = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)));
        shape.holes = holes.map(
          (h) => new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))),
        );
        return shape;
      });

      // spigoli netti come un getto in casseforma: lo smusso è solo un filo
      const extruded = new THREE.ExtrudeGeometry(shapes, {
        depth: 0.24,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.006,
        bevelSegments: 2,
        curveSegments: 2,
      });
      extruded.center();

      // gruppo 0 = calotte, gruppo 1 = fianchi e smusso. Le normali si
      // smoothano SOLO sui fianchi: farlo anche sulle calotte piegherebbe i
      // loro triangoli lunghi in striature diagonali.
      const slice = (src, group) => {
        const out = new THREE.BufferGeometry();
        for (const name of Object.keys(src.attributes)) {
          const a = src.attributes[name];
          out.setAttribute(
            name,
            new THREE.BufferAttribute(
              a.array.slice(group.start * a.itemSize, (group.start + group.count) * a.itemSize),
              a.itemSize,
            ),
          );
        }
        return out;
      };
      const capGroup = extruded.groups.find((g) => g.materialIndex === 0);
      const sideGroup = extruded.groups.find((g) => g.materialIndex === 1);
      const geo =
        capGroup && sideGroup
          ? mergeGeometries([
              slice(extruded, capGroup),
              toCreasedNormals(slice(extruded, sideGroup), Math.PI / 5),
            ])
          : extruded;

      // cemento: opaco, nessun riflesso speculare da metallo
      const { map, normalMap, roughnessMap } = maps;
      const material = new THREE.MeshStandardMaterial({
        color: 0x5f5c57,
        map,
        metalness: 0,
        roughness: 1,
        roughnessMap,
        normalMap,
        normalScale: new THREE.Vector2(0.22, 0.22),
        // l'ambiente serve solo a non far chiudere le ombre: la forma la
        // disegna la luce chiave. Tenuto bassissimo: sopra ~0.15 le creste
        // della crosta prendono uno sheen da plastica (bocciato due volte)
        envMapIntensity: 0.1,
      });

      // ------------------------------------------------------------------
      //  LA GEOMETRIA MORFA: da getto pulito a pietra erosa (reference: il
      //  marchio carbonizzato). I triangoli lunghi delle calotte vengono
      //  tessellati a grana fine, poi l'erosione — rumore ridged 3D lungo la
      //  normale — vive in un MORPH TARGET relativo: l'influenza e' una
      //  manopola continua (api.setMark({displace})), zero costo per frame.
      //  Il rumore dipende SOLO dalla posizione: i vertici doppi sulle
      //  cuciture calotta/fianco si spostano insieme e il solido resta chiuso.
      // ------------------------------------------------------------------
      const geoT = new TessellateModifier(0.035, 8).modify(geo);
      {
        const h3 = (x, y, z) => {
          let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
        };
        const n3 = (x, y, z) => {
          const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
          const xf = x - xi, yf = y - yi, zf = z - zi;
          const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
          let acc = 0;
          for (let dz = 0; dz <= 1; dz++)
            for (let dy = 0; dy <= 1; dy++)
              for (let dx = 0; dx <= 1; dx++)
                acc +=
                  h3(xi + dx, yi + dy, zi + dz) *
                  (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
          return acc;
        };
        const fbm3 = (x, y, z) =>
          n3(x, y, z) * 0.55 + n3(x * 2.13 + 7, y * 2.13 + 3, z * 2.13 + 9) * 0.3 +
          n3(x * 4.4 + 17, y * 4.4 + 11, z * 4.4 + 5) * 0.15;
        const pos = geoT.attributes.position;
        const nor = geoT.attributes.normal;
        // la DIREZIONE va mediata per posizione: la tessellazione e' non
        // indicizzata (normali per faccia), e spostare ogni copia lungo la
        // SUA normale strappava il solido in schegge volanti ai crease.
        // Con la normale media i vertici coincidenti viaggiano insieme.
        const avg = new Map();
        const keyOf = (i) =>
          Math.round(pos.getX(i) * 1e4) + "," +
          Math.round(pos.getY(i) * 1e4) + "," +
          Math.round(pos.getZ(i) * 1e4);
        for (let i = 0; i < pos.count; i++) {
          const k = keyOf(i);
          let n = avg.get(k);
          if (!n) avg.set(k, (n = [0, 0, 0]));
          n[0] += nor.getX(i);
          n[1] += nor.getY(i);
          n[2] += nor.getZ(i);
        }
        const delta = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          const crest = 1 - Math.abs(2 * fbm3(x * 5.2, y * 5.2, z * 5.2) - 1);
          const a =
            crest * crest * 0.1 + (fbm3(x * 11, y * 11, z * 11) - 0.5) * 0.05;
          const n = avg.get(keyOf(i));
          const len = Math.hypot(n[0], n[1], n[2]) || 1;
          delta[i * 3] = (n[0] / len) * a;
          delta[i * 3 + 1] = (n[1] / len) * a;
          delta[i * 3 + 2] = (n[2] / len) * a;
        }
        // NORMALI DEL TARGET: senza, il morph spostava la pelle ma la luce
        // restava quella della forma liscia — riflessi "bagnati" che
        // inseguivano le bozze. Si rifanno le normali della forma erosa
        // (per faccia sulle posizioni spostate, mediate per posizione) e
        // nel morph viaggia il loro DELTA rispetto a quelle di partenza.
        const dpos = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          dpos[i * 3] = pos.getX(i) + delta[i * 3];
          dpos[i * 3 + 1] = pos.getY(i) + delta[i * 3 + 1];
          dpos[i * 3 + 2] = pos.getZ(i) + delta[i * 3 + 2];
        }
        const nacc = new Map();
        for (let t = 0; t < pos.count; t += 3) {
          const ax = dpos[t * 3], ay = dpos[t * 3 + 1], az = dpos[t * 3 + 2];
          const bx = dpos[(t + 1) * 3], by = dpos[(t + 1) * 3 + 1], bz = dpos[(t + 1) * 3 + 2];
          const cx = dpos[(t + 2) * 3], cy = dpos[(t + 2) * 3 + 1], cz = dpos[(t + 2) * 3 + 2];
          const ux = bx - ax, uy = by - ay, uz = bz - az;
          const vx = cx - ax, vy = cy - ay, vz = cz - az;
          // non normalizzata: il peso d'area tiene quiete le facce minuscole
          const fx = uy * vz - uz * vy;
          const fy = uz * vx - ux * vz;
          const fz = ux * vy - uy * vx;
          for (let v = t; v < t + 3; v++) {
            const k = keyOf(v);
            let n = nacc.get(k);
            if (!n) nacc.set(k, (n = [0, 0, 0]));
            n[0] += fx;
            n[1] += fy;
            n[2] += fz;
          }
        }
        const ndelta = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          const n = nacc.get(keyOf(i));
          const len = Math.hypot(n[0], n[1], n[2]) || 1;
          ndelta[i * 3] = n[0] / len - nor.getX(i);
          ndelta[i * 3 + 1] = n[1] / len - nor.getY(i);
          ndelta[i * 3 + 2] = n[2] / len - nor.getZ(i);
        }
        geoT.morphTargetsRelative = true;
        geoT.morphAttributes.position = [new THREE.BufferAttribute(delta, 3)];
        geoT.morphAttributes.normal = [new THREE.BufferAttribute(ndelta, 3)];
      }

      const mesh = new THREE.Mesh(geoT, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);

      // piano invisibile dietro: esiste solo per raccogliere l'ombra portata
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(12, 12),
        new THREE.ShadowMaterial({ opacity: 0.42 }),
      );
      floor.position.z = -0.55;
      floor.receiveShadow = true;
      scene.add(floor);

      // --- luci: una chiave che taglia dall'alto, una fredda di stacco ---
      const key = new THREE.DirectionalLight(0xfff6e8, 2.0);
      // abbastanza di lato da scolpire il volume, abbastanza davanti da non
      // allungare l'ombra fino al bordo del canvas (dove verrebbe tranciata)
      key.position.set(-1.7, 2.0, 2.3);
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.radius = 3;
      key.shadow.bias = -0.0012;
      key.shadow.normalBias = 0.012;
      // il frustum deve coprire TUTTA l'area dove l'ombra può cadere: se è
      // stretto, al suo bordo la shadow map si clampa e stampa un rettangolo
      const sc = key.shadow.camera;
      sc.left = -2.4;
      sc.right = 2.4;
      sc.top = 2.4;
      sc.bottom = -2.4;
      sc.near = 0.5;
      sc.far = 12;
      sc.updateProjectionMatrix();
      scene.add(key);
      const rim = new THREE.DirectionalLight(0x9fa6ac, 0.9);
      rim.position.set(2.2, -1.2, -1.6);
      scene.add(rim);

      // la materia in mano a chi naviga i look: ogni set e' un frame nuovo
      if (apiRef)
        apiRef.current = {
          setMark(p) {
            if (p.color) material.color.setRGB(p.color[0], p.color[1], p.color[2], THREE.SRGBColorSpace);
            // mai lucido: qualunque look chieda, la pietra resta opaca
            if (p.roughness !== undefined) material.roughness = Math.max(0.9, p.roughness);
            if (p.normalScale !== undefined) material.normalScale.setScalar(p.normalScale);
            // stesso tetto del default: l'ambiente non puo' riaccendere la pietra
            if (p.env !== undefined) material.envMapIntensity = Math.min(0.18, p.env);
            // l'erosione e' il morph target 0: l'influenza E' la manopola.
            // Il costruttore di Mesh la inizializza da morphAttributes, ma se
            // un refactor spostasse l'api prima della mesh il guard la crea.
            if (p.displace !== undefined) {
              if (!mesh.morphTargetInfluences) mesh.morphTargetInfluences = [0];
              mesh.morphTargetInfluences[0] = p.displace;
            }
            if (p.keyColor) key.color.setRGB(p.keyColor[0], p.keyColor[1], p.keyColor[2], THREE.SRGBColorSpace);
            if (p.keyIntensity !== undefined) key.intensity = p.keyIntensity;
            if (p.rimIntensity !== undefined) rim.intensity = p.rimIntensity;
            needsRender = true;
          },
        };

      // luce d'ambiente da studio: pareti e softbox veri, non sfere colorate
      const pmrem = new THREE.PMREMGenerator(renderer);
      const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = env;

      // --- interazione: mappatura cubica, dolce al centro e decisa ai bordi ---
      const target = { x: 0, y: 0 };
      const current = { x: 0, y: 0 };
      let spin = 0;
      let needsRender = true;

      const onPointer = (e) => {
        const nx = (e.clientX / window.innerWidth) * 2 - 1;
        const ny = (e.clientY / window.innerHeight) * 2 - 1;
        target.y = Math.pow(nx, 3) * Math.PI;
        target.x = Math.pow(ny, 3) * 0.9;
        needsRender = true;
      };
      if (!coarse) window.addEventListener("pointermove", onPointer, { passive: true });

      // --- post: l'occlusione ambientale è ciò che fa leggere gli incavi ---
      // il target va dichiarato con alpha, altrimenti il composer restituisce
      // un fondo opaco e il canvas stampa un rettangolo nero sullo sfondo
      const rt = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        samples: 4,
      });
      const composer = new EffectComposer(renderer, rt);
      const renderPass = new RenderPass(scene, camera);
      renderPass.clearAlpha = 0;
      composer.addPass(renderPass);
      const gtao = new GTAOPass(scene, camera, 1, 1);
      gtao.output = GTAOPass.OUTPUT.Default;
      gtao.updateGtaoMaterial({
        radius: 0.12,
        distanceExponent: 1.2,
        thickness: 0.4,
        scale: 1.1,
        samples: 12,
      });
      // l'occlusione è il passaggio costoso: su telefono si rinuncia
      if (!coarse) composer.addPass(gtao);
      composer.addPass(new OutputPass());

      const resize = () => {
        const { clientWidth: w, clientHeight: h } = host;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        composer.setSize(w, h);
        gtao.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        needsRender = true;
      };
      const ro = new ResizeObserver(resize);
      ro.observe(host);
      resize();

      // si ferma quando non è in viewport o la scheda è nascosta
      let visible = true;
      const io = new IntersectionObserver(([e]) => {
        visible = e.isIntersecting;
        needsRender = true;
      });
      io.observe(host);
      const onVisibility = () => {
        visible = !document.hidden;
        needsRender = true;
      };
      document.addEventListener("visibilitychange", onVisibility);

      let raf = 0;
      let last = performance.now();
      const frame = (now) => {
        raf = requestAnimationFrame(frame);
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        if (!visible || document.hidden) return;

        if (coarse && !reduced) {
          // da telefono non c'è mouse: gira da solo, lentissimo
          spin += dt * 0.18;
          target.y = Math.sin(spin) * 0.9;
          target.x = Math.sin(spin * 0.6) * 0.18;
          needsRender = true;
        }

        const ease = reduced ? 1 : 1 - Math.pow(0.0016, dt);
        const dx = (target.x - current.x) * ease;
        const dy = (target.y - current.y) * ease;
        current.x += dx;
        current.y += dy;
        if (Math.abs(dx) > 1e-5 || Math.abs(dy) > 1e-5) needsRender = true;

        if (!needsRender) return;
        needsRender = false;
        mesh.rotation.x = current.x;
        mesh.rotation.y = current.y;
        composer.render();
      };
      raf = requestAnimationFrame(frame);
      host.classList.add("is-ready");

      cleanup = () => {
        if (apiRef) apiRef.current = null;
        cancelAnimationFrame(raf);
        window.removeEventListener("pointermove", onPointer);
        document.removeEventListener("visibilitychange", onVisibility);
        ro.disconnect();
        io.disconnect();
        geo.dispose();
        extruded.dispose();
        floor.geometry.dispose();
        floor.material.dispose();
        composer.dispose();
        rt.dispose();
        map.dispose();
        normalMap.dispose();
        roughnessMap.dispose();
        material.dispose();
        env.dispose();
        pmrem.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return <div className={`logo3d ${className}`} ref={hostRef} aria-hidden="true" />;
}
