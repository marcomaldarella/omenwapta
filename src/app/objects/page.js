"use client";

import { useEffect, useRef } from "react";
import { notFound } from "next/navigation";
import "./objects.css";

/**
 * Lab /objects — mock 3D dei supporti fisici: vinile 12" che sporge dalla
 * copertina + digipack CD semiaperto. Stesso impianto di LogoExtrude
 * (import dinamico di three, ACES, ombre PCFSoft, RoomEnvironment,
 * render on demand, mouse-follow cubico), niente OrbitControls.
 *
 * Vincoli di gusto che questa scena rispetta e che NON vanno allentati:
 * materiali mai lucidi (il vinile è opaco, i "solchi" sono una normal map
 * procedurale ad anelli, non un clearcoat), il CD è grigio con env moderato
 * — NIENTE shader iridescente/arcobaleno — e la palette resta nei toni
 * cemento/osso del resto del sito.
 */

/**
 * Mappe procedurali ad anelli concentrici per vinile e CD: altezza a seno
 * sul raggio (i microsolchi), da cui normal col gradiente, più una
 * roughness che respira appena tra solco e land. Tutto in texture space
 * del cap del cilindro (UV: cerchio centrato in 0.5,0.5 di raggio 0.5).
 * `inner`/`outer` in frazione del raggio delimitano la zona incisa:
 * dentro e fuori la superficie resta liscia (specchio d'etichetta, bordo).
 */
function makeRingMaps(THREE, { size = 1024, period = 4, inner = 0.3, outer = 0.96, strength = 1.0, baseRough = 0.65, roughAmp = 0.08, bands = 0 }) {
  const S = size;
  const half = S / 2;
  const height = new Float32Array(S * S);
  const rough = new Uint8Array(S * S);
  // rumore 1D leggero lungo il raggio: i solchi veri non sono un compasso
  const jitter = (r) => Math.sin(r * 0.37) * 0.25 + Math.sin(r * 0.113 + 2.1) * 0.2;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const dx = x - half;
      const dy = y - half;
      const r = Math.hypot(dx, dy); // in pixel
      const rn = r / half; // 0..1 sul raggio del disco
      let h = 0;
      let rg = baseRough;
      if (rn > inner && rn < outer) {
        // il solco: onda radiale fine, con un filo di deriva di fase
        const groove = Math.sin((r + jitter(r)) * ((Math.PI * 2) / period));
        h = groove * 0.5 + 0.5;
        rg = baseRough + groove * roughAmp;
        // separatori di traccia: bande più larghe e leggermente infossate
        if (bands > 0) {
          const band = Math.sin(rn * Math.PI * bands);
          if (band > 0.985) {
            h *= 0.3;
            rg = Math.min(1, rg + 0.1);
          }
        }
        // dissolvenza morbida ai bordi della zona incisa
        const edge = Math.min((rn - inner) * 30, (outer - rn) * 30, 1);
        h *= Math.max(0, edge);
      }
      height[i] = h;
      rough[i] = Math.max(0, Math.min(255, rg * 255));
    }
  }

  // normal dal gradiente dell'altezza, come il cemento di LogoExtrude
  const normal = new Uint8Array(S * S * 4);
  const at = (x, y) => height[Math.min(S - 1, Math.max(0, y)) * S + Math.min(S - 1, Math.max(0, x))];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const gx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const gy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(gx, gy, 1);
      const i = (y * S + x) * 4;
      normal[i] = ((-gx / len) * 0.5 + 0.5) * 255;
      normal[i + 1] = ((-gy / len) * 0.5 + 0.5) * 255;
      normal[i + 2] = (1 / len) * 0.5 * 255 + 128;
      normal[i + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(normal, S, S, THREE.RGBAFormat);
  const roughnessMap = new THREE.DataTexture(rough, S, S, THREE.RedFormat);
  for (const t of [normalMap, roughnessMap]) {
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    // le DataTexture nascono in nearest e senza mipmap: sugli anelli fini
    // significa moiré a scintille — filtri lineari e mipmap obbligatori
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 4;
    t.needsUpdate = true;
  }
  return { normalMap, roughnessMap };
}

export default function ObjectsPage() {
  // lab di sviluppo: in produzione non esiste (e i suoi asset non si
  // deployano, vedi .vercelignore)
  if (process.env.NODE_ENV === "production") notFound();
  const hostRef = useRef(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      const { RoomEnvironment } = await import(
        "three/examples/jsm/environments/RoomEnvironment.js"
      );
      if (disposed) return;

      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const coarse = window.matchMedia("(pointer: coarse)").matches;

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.0;
      renderer.shadowMap.enabled = true;
      // in three 0.187 PCFSoft non esiste più: PCF con radius fa lo stesso
      renderer.shadowMap.type = THREE.PCFShadowMap;
      // il fondo lo fa la pagina (#060607): il canvas resta trasparente
      // NIENTE fade d'ingresso: qualunque opacity animata (CSS o JS) viene
      // congelata al primo frame dagli screenshot headless in virtual-time
      // e la verifica esce buia. Il canvas appare a scena pronta e basta.
      renderer.setClearColor(0x000000, 0);
      host.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
      camera.position.set(0, 1.15, 5.3);
      camera.lookAt(0, 0.58, 0);

      // --- texture delle copertine ---
      const loader = new THREE.TextureLoader();
      const loadTex = (url) =>
        new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));
      const [coverSL, backSL, coverCL] = await Promise.all([
        loadTex("/lab/silent-logic-cover.jpg"),
        loadTex("/lab/silent-logic-back.jpg"),
        loadTex("/lab/clinamen-cover.jpg"),
      ]);
      if (disposed) {
        renderer.dispose();
        renderer.domElement.remove();
        return;
      }
      const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      for (const t of [coverSL, backSL, coverCL]) {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = aniso;
      }
      // il retro è sulla faccia -z del box: senza flip orizzontale
      // risulterebbe specchiato per chi gira attorno all'oggetto
      backSL.wrapS = THREE.RepeatWrapping;
      backSL.repeat.x = -1;
      // crop centrale della cover per le etichette (label vinile e CD):
      // la texture clonata condivide l'immagine, basta repeat/offset
      const cropOf = (tex, zoom) => {
        const t = tex.clone();
        t.repeat.set(zoom, zoom);
        t.offset.set((1 - zoom) / 2, (1 - zoom) / 2);
        t.needsUpdate = true;
        return t;
      };
      const labelSL = cropOf(coverSL, 0.38);
      const labelCL = cropOf(coverCL, 0.42);

      // carta e cartone: opachi pieni, da palette osso/ombra del sito
      // (osso spento, non bianco: sotto la chiave il bianco acceca)
      const paper = new THREE.MeshStandardMaterial({ color: 0xa8a295, roughness: 0.95 });
      const paperDark = new THREE.MeshStandardMaterial({ color: 0x232120, roughness: 0.96 });
      const slot = new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 1 });

      const root = new THREE.Group();
      scene.add(root);

      // ================= VINILE 12" =================
      // copertina = scatola sottilissima; il disco sporge dal lato destro
      // (l'apertura), leggermente DIETRO la copertina sull'asse z
      const vinyl = new THREE.Group();
      vinyl.position.set(-1.02, 0, 0.05);
      vinyl.rotation.y = 0.2;
      root.add(vinyl);

      const SLEEVE = 1.4;
      const sleeveGeo = new THREE.BoxGeometry(SLEEVE, SLEEVE, 0.012);
      const sleeve = new THREE.Mesh(sleeveGeo, [
        slot, // +x: l'apertura, un taglio scuro
        paper, // -x: la costa
        paper, // +y
        paper, // -y
        new THREE.MeshStandardMaterial({ map: coverSL, roughness: 0.88 }), // fronte
        new THREE.MeshStandardMaterial({ map: backSL, roughness: 0.88 }), // retro
      ]);
      sleeve.position.y = SLEEVE / 2 + 0.002;
      sleeve.castShadow = true;
      sleeve.receiveShadow = true;
      vinyl.add(sleeve);

      // il disco: cilindro nero OPACO, i solchi sono solo micro-rilievo.
      // Sporge dal bordo destro di ~22% del diametro.
      const R = 0.68;
      const overhang = 0.22 * (R * 2);
      const discMaps = makeRingMaps(THREE, {
        period: 4,
        inner: 0.32,
        outer: 0.965,
        strength: 0.9,
        baseRough: 0.58,
        roughAmp: 0.07,
        bands: 5,
      });
      const vinylMat = new THREE.MeshStandardMaterial({
        color: 0x27272b,
        roughness: 0.65,
        roughnessMap: discMaps.roughnessMap,
        normalMap: discMaps.normalMap,
        normalScale: new THREE.Vector2(0.55, 0.55),
        metalness: 0,
        // l'env qui non è lucido: è l'unica cosa che stacca il nero del
        // disco dal fondo nero, i solchi la spezzano in sheen radiale
        envMapIntensity: 1.6,
      });
      const discSide = new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 0.8 });
      const discGeo = new THREE.CylinderGeometry(R, R, 0.004, 96);
      const disc = new THREE.Mesh(discGeo, [discSide, vinylMat, vinylMat]);
      disc.rotation.x = Math.PI / 2; // il cap guarda la camera
      // bordo destro della copertina a x=+0.7: il centro del disco sta a
      // (bordo + sporgenza - raggio), così fuoriesce esattamente di overhang
      disc.position.set(SLEEVE / 2 + overhang - R, SLEEVE / 2 + 0.002, -0.014);
      disc.castShadow = true;
      disc.receiveShadow = true;
      vinyl.add(disc);

      // etichetta centrale + foro: due circle appena sopra la faccia
      const labelMat = new THREE.MeshStandardMaterial({ map: labelSL, roughness: 0.9 });
      const label = new THREE.Mesh(new THREE.CircleGeometry(R * 0.31, 64), labelMat);
      label.position.set(disc.position.x, disc.position.y, disc.position.z + 0.0025);
      vinyl.add(label);
      const hole = new THREE.Mesh(
        new THREE.CircleGeometry(0.02, 32),
        new THREE.MeshStandardMaterial({ color: 0x060607, roughness: 1 }),
      );
      hole.position.set(disc.position.x, disc.position.y, disc.position.z + 0.0032);
      vinyl.add(hole);

      // ================= DIGIPACK CD =================
      // due pannelli di cartone incernierati sul lato in fondo: la base
      // appoggiata col vassoio e il CD, il pannello di copertina sollevato
      // a ~35° dalla verticale — il digipack colto a metà apertura
      const digi = new THREE.Group();
      digi.position.set(0.86, 0, 0.32);
      digi.rotation.y = -0.38;
      root.add(digi);

      // edizione DOPPIA (2 CD): pannelli piu' grandi del 12" in proporzione
      // reale no, ma presenza SI' — cartone spesso da multi-pannello e un
      // secondo vassoio nel coperchio, cosi' si legge subito "2 dischi"
      const P = 1.08;
      const TH = 0.02;
      // base: box in piano XZ, interno (faccia +y) in carta scura
      const base = new THREE.Mesh(new THREE.BoxGeometry(P, TH, P), [
        paper,
        paper,
        paperDark, // interno, dove vive il vassoio
        new THREE.MeshStandardMaterial({ color: 0x8f8a80, roughness: 0.95 }), // dorso esterno
        paper,
        paper,
      ]);
      base.position.y = TH / 2;
      base.castShadow = true;
      base.receiveShadow = true;
      digi.add(base);

      // vassoio "scavato": cilindro piatto scuro incassato nel pannello
      const tray = new THREE.Mesh(
        new THREE.CylinderGeometry(0.46, 0.46, 0.012, 72),
        new THREE.MeshStandardMaterial({ color: 0x16161a, roughness: 0.92 }),
      );
      tray.position.set(0, TH + 0.005, 0.02);
      tray.receiveShadow = true;
      digi.add(tray);

      // il CD: grigio chiaro, env moderato e anelli sottilissimi — la
      // lettura "disco stampato", MAI l'arcobaleno (bocciato in partenza)
      const cdMaps = makeRingMaps(THREE, {
        period: 6,
        inner: 0.28,
        outer: 0.97,
        strength: 0.5,
        baseRough: 0.42,
        roughAmp: 0.05,
      });
      const cdMat = new THREE.MeshStandardMaterial({
        color: 0x87837c,
        metalness: 0.45,
        roughness: 0.52,
        roughnessMap: cdMaps.roughnessMap,
        normalMap: cdMaps.normalMap,
        normalScale: new THREE.Vector2(0.15, 0.15),
        envMapIntensity: 0.35,
      });
      const cdSide = new THREE.MeshStandardMaterial({ color: 0x8c8880, roughness: 0.6 });
      const cd = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.004, 96), [
        cdSide,
        cdMat,
        cdMat,
      ]);
      cd.position.set(0, TH + 0.014, 0.02);
      cd.castShadow = true;
      cd.receiveShadow = true;
      digi.add(cd);

      // etichetta del CD con la cover + mozzo trasparente reso come anello scuro
      const cdLabel = new THREE.Mesh(
        new THREE.CircleGeometry(0.2, 64),
        new THREE.MeshStandardMaterial({ map: labelCL, roughness: 0.85 }),
      );
      cdLabel.rotation.x = -Math.PI / 2;
      cdLabel.position.set(0, cd.position.y + 0.0025, 0.02);
      digi.add(cdLabel);
      const cdHole = new THREE.Mesh(
        new THREE.CircleGeometry(0.028, 32),
        new THREE.MeshStandardMaterial({ color: 0x111113, roughness: 0.9 }),
      );
      cdHole.rotation.x = -Math.PI / 2;
      cdHole.position.set(0, cd.position.y + 0.0032, 0.02);
      digi.add(cdHole);

      // coperchio incernierato sul lato z=-0.5: fuori la cover, dentro
      // carta scura. Il pivot ruota su x: 0 = in piedi, -π/2 = aperto piatto
      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, TH, -P / 2);
      digi.add(lidPivot);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(P, P, TH), [
        paper,
        paper,
        paper,
        paper,
        paperDark, // +z: la faccia che guarda il CD (interno)
        new THREE.MeshStandardMaterial({ map: coverCL, roughness: 0.88 }), // -z: la cover
      ]);
      lid.position.y = P / 2;
      lid.castShadow = true;
      lid.receiveShadow = true;
      lidPivot.add(lid);

      // il SECONDO CD vive nel coperchio: vassoio e disco sulla faccia
      // interna (+z del box), e' questo che fa leggere l'edizione doppia
      const tray2 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.46, 0.46, 0.012, 72),
        new THREE.MeshStandardMaterial({ color: 0x16161a, roughness: 0.92 }),
      );
      tray2.rotation.x = Math.PI / 2;
      tray2.position.set(0, 0, TH / 2 + 0.005);
      lid.add(tray2);
      const cd2 = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.004, 96), [
        cdSide,
        cdMat,
        cdMat,
      ]);
      cd2.rotation.x = Math.PI / 2;
      cd2.position.set(0, 0, TH / 2 + 0.014);
      cd2.castShadow = true;
      lid.add(cd2);
      const cdLabel2 = new THREE.Mesh(
        new THREE.CircleGeometry(0.2, 64),
        new THREE.MeshStandardMaterial({ map: labelCL, roughness: 0.85 }),
      );
      cdLabel2.position.set(0, 0, TH / 2 + 0.0185);
      lid.add(cdLabel2);

      // sollevato: 35° oltre la verticale, all'indietro — si leggono il
      // vassoio nel coperchio, il CD in base e la cover di scorcio
      lidPivot.rotation.x = -THREE.MathUtils.degToRad(35);

      // ================= pavimento ombre + luci =================
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(14, 14),
        new THREE.ShadowMaterial({ opacity: 0.45 }),
      );
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      scene.add(floor);

      // chiave calda morbida da sinistra-alto, rim freddo tenue da dietro
      const key = new THREE.DirectionalLight(0xffeedd, 1.9);
      key.position.set(-2.2, 3.2, 2.6);
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.radius = 4;
      key.shadow.bias = -0.0012;
      key.shadow.normalBias = 0.015;
      const sc = key.shadow.camera;
      sc.left = -3;
      sc.right = 3;
      sc.top = 3;
      sc.bottom = -3;
      sc.near = 0.5;
      sc.far = 14;
      sc.updateProjectionMatrix();
      scene.add(key);
      const rim = new THREE.DirectionalLight(0x9aa4ae, 0.9);
      rim.position.set(2.4, 1.4, -2.2);
      scene.add(rim);
      // fill frontale freddo e basso: serve solo a non far sparire il
      // vinile nero sul fondo nero, niente ombre
      const fill = new THREE.DirectionalLight(0xcfd6dd, 1.0);
      fill.position.set(2.4, 0.9, 2.4);
      scene.add(fill);
      // spot dedicato alla mezzaluna di vinile che sporge: senza, il nero
      // del disco si fonde col fondo e la sporgenza non si legge
      const discWorld = new THREE.Vector3();
      disc.getWorldPosition(discWorld);
      const spot = new THREE.SpotLight(0xdfe6ee, 3.2, 0, 0.38, 0.65, 0);
      spot.position.set(0.3, 1.7, 2.1);
      spot.target.position.copy(discWorld);
      scene.add(spot);
      scene.add(spot.target);

      const pmrem = new THREE.PMREMGenerator(renderer);
      const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = env;
      scene.environmentIntensity = 0.6;

      // --- mouse-follow cubico come LogoExtrude, ampiezza da still-life ---
      const target = { x: 0, y: 0 };
      const current = { x: 0, y: 0 };
      let spin = 0;
      let needsRender = true;

      const onPointer = (e) => {
        const nx = (e.clientX / window.innerWidth) * 2 - 1;
        const ny = (e.clientY / window.innerHeight) * 2 - 1;
        target.y = Math.pow(nx, 3) * 0.5;
        target.x = Math.pow(ny, 3) * 0.14;
        needsRender = true;
      };
      if (!coarse) window.addEventListener("pointermove", onPointer, { passive: true });

      const resize = () => {
        const { clientWidth: w, clientHeight: h } = host;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        needsRender = true;
      };
      const ro = new ResizeObserver(resize);
      ro.observe(host);
      resize();

      let visible = true;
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
        if (!visible) return;

        if (coarse && !reduced) {
          // senza mouse: una deriva lentissima, da vetrina
          spin += dt * 0.15;
          target.y = Math.sin(spin) * 0.3;
          target.x = Math.sin(spin * 0.6) * 0.08;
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
        root.rotation.x = current.x;
        root.rotation.y = current.y;
        renderer.render(scene, camera);
      };
      raf = requestAnimationFrame(frame);
      host.classList.add("is-ready");

      cleanup = () => {
        cancelAnimationFrame(raf);
        window.removeEventListener("pointermove", onPointer);
        document.removeEventListener("visibilitychange", onVisibility);
        ro.disconnect();
        scene.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
          for (const m of mats) {
            for (const k of ["map", "normalMap", "roughnessMap"]) m[k]?.dispose?.();
            m.dispose();
          }
        });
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

  return (
    <main className="objects">
      <p className="objects__label">
        omen wapta
        <br />
        objects — lab
      </p>
      <div className="objects__stage" ref={hostRef} aria-hidden="true" />
    </main>
  );
}
