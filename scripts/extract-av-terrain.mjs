#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  Estrae le heightmap VERE di A|V (le cinque "grounds" scolpite da una
//  simulazione di erosione idraulica) e le riscrive in file che il browser
//  puo' leggere senza perdere i 16 bit di altezza.
//
//  SORGENTE: ~/Library/Application Support/AV Installer/build/materials/g0..g4.js
//  Ogni file e' una sola chiamata 'grData(i, name, b64)'. Il contenitore e'
//  descritto in index.html:4036-4050 ('window.grData' + 'grPump'):
//     b64  -> atob -> stream deflate (DecompressionStream('deflate') = zlib)
//     buf  -> [0 .. 1024*1024*2)        Uint16  altezza (0..65535)
//             [1024*1024*2 .. +1024*1024) Uint8 mappa di tono (albedo)
//  A|V carica l'altezza in una R16F 1024x1024 e costruisce A MANO gli 11
//  livelli di mip con un box filter 2x2 (index.html:4044).
//
//  FORMATO D'USCITA (public/terrain/gN.png): un PNG RGBA 8 bit 1024x1024
//     R = byte alto dell'altezza      -> h16 = (R*256 + G) / 65535
//     G = byte basso dell'altezza
//     B = mappa di tono (l'albedo di A|V)
//     A = 255 (obbligatorio: con alpha < 255 il canvas premoltiplica e i
//         byte tornano ARROTONDATI, cioe' i 16 bit si perdono)
//  Perche' non un PNG a 16 bit: <img>/ImageBitmap li TRONCA a 8 bit, e con 8
//  bit le normali prese per differenze finite terrazzano sui pendii dolci.
//  Metadati in public/terrain/grounds.json (nomi, dk di A|V, min/max).
//
//  Scrive anche scripts/terrain-preview/preview-gN.png: un rilievo illuminato
//  (la stessa formula di index.html:4047, luce da sinistra in alto) per
//  guardare a occhio che quello che e' uscito sia davvero un terreno.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const SRC = "/Users/marcomaldarella/Library/Application Support/AV Installer/build/materials";
const OUT = path.resolve(import.meta.dirname, "..", "public", "terrain");
// le anteprime NON vanno in public: sono 700 KB l'una e servono solo a noi
const PREV = path.resolve(import.meta.dirname, "terrain-preview");
fs.mkdirSync(PREV, { recursive: true });
const N = 1024;

// --- un encoder PNG minimo (niente dipendenze) -----------------------------
const CRCT = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRCT[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
// px: Uint8Array di w*h*ch; ch 1 (grigio) o 4 (RGBA)
const png = (px, w, h, ch) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = ch === 1 ? 0 : 6; // colorType: 0 grigio, 6 RGBA
  const raw = Buffer.alloc(h * (1 + w * ch));
  for (let y = 0; y < h; y++) {
    const o = y * (1 + w * ch);
    raw[o] = 1; // filtro Sub: il byte alto e la mappa di tono sono lisci
    const row = y * w * ch;
    for (let x = 0; x < w * ch; x++) {
      raw[o + 1 + x] = (px[row + x] - (x >= ch ? px[row + x - ch] : 0)) & 0xff;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

// --- A|V: GRD.dk, quanto il dettaglio scansionato pesa su ogni suolo -------
//     index.html:4034
const DK = [1, 0.8, 1.15, 0.75, 0.4];

const meta = [];
for (let i = 0; i < 5; i++) {
  const src = fs.readFileSync(path.join(SRC, `g${i}.js`), "utf8");
  const m = src.match(/grData\((\d+),'([^']+)','([A-Za-z0-9+/=]+)'\)/);
  if (!m) throw new Error(`g${i}.js: non riconosco la chiamata grData`);
  const [, idx, name, b64] = m;
  const buf = zlib.inflateSync(Buffer.from(b64, "base64"));
  if (buf.length !== N * N * 3) {
    throw new Error(`g${i}: attesi ${N * N * 3} byte, trovati ${buf.length}`);
  }
  const h16 = new Uint16Array(buf.buffer, buf.byteOffset, N * N);
  const tone = new Uint8Array(buf.buffer, buf.byteOffset + N * N * 2, N * N);

  let hmin = 65535,
    hmax = 0,
    hsum = 0;
  for (let k = 0; k < h16.length; k++) {
    const v = h16[k];
    if (v < hmin) hmin = v;
    if (v > hmax) hmax = v;
    hsum += v;
  }

  // il PNG di lavoro: hi/lo dell'altezza + tono
  const rgba = new Uint8Array(N * N * 4);
  for (let k = 0; k < N * N; k++) {
    const v = h16[k];
    rgba[k * 4] = v >> 8;
    rgba[k * 4 + 1] = v & 0xff;
    rgba[k * 4 + 2] = tone[k];
    rgba[k * 4 + 3] = 255;
  }
  const file = `g${i}.png`;
  fs.writeFileSync(path.join(OUT, file), png(rgba, N, N, 4));

  // --- la versione a META' RISOLUZIONE, per la PELLE DEL MARCHIO ---------
  // Il marchio legge queste mappe a mip 1.5 su un glifo alto 800 px: il
  // livello 0 non lo vede nessuno, e cinque mappe intere sarebbero 12 MB
  // sulla home. A 512 il dettaglio che serve c'e' tutto e pesano un quarto.
  // Il box 2x2 va fatto sull'altezza a 16 bit, non sui due byte separati:
  // la media dei byte ALTI non e' la media dell'altezza.
  {
    const M = N >> 1;
    const small = new Uint8Array(M * M * 4);
    for (let y = 0; y < M; y++) {
      for (let x = 0; x < M; x++) {
        const o = y * 2 * N + x * 2;
        const h =
          (h16[o] + h16[o + 1] + h16[o + N] + h16[o + N + 1] + 2) >> 2;
        const tv = (tone[o] + tone[o + 1] + tone[o + N] + tone[o + N + 1] + 2) >> 2;
        const k = (y * M + x) * 4;
        small[k] = h >> 8;
        small[k + 1] = h & 0xff;
        small[k + 2] = tv;
        small[k + 3] = 255;
      }
    }
    fs.writeFileSync(path.join(OUT, `g${i}-512.png`), png(small, M, M, 4));
  }

  // l'anteprima illuminata (index.html:4047): non e' un dato, serve a
  // GUARDARE che sia un rilievo e non rumore
  const prev = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) {
    const r = y * N,
      ru = ((y + N - 1) % N) * N,
      rd = ((y + 1) % N) * N;
    for (let x = 0; x < N; x++) {
      const xl = (x + N - 1) % N,
        xr = (x + 1) % N;
      const sx = (h16[r + xr] - h16[r + xl]) / 65535;
      const sy = (h16[rd + x] - h16[ru + x]) / 65535;
      const v = Math.max(
        0,
        Math.min(1, 0.62 - (sx + sy) * 38 + (h16[r + x] / 65535 - 0.5) * 0.25),
      );
      prev[r + x] = (v * 255) | 0;
    }
  }
  fs.writeFileSync(path.join(PREV, `preview-g${i}.png`), png(prev, N, N, 1));

  // somme di controllo sui tre canali: il loader le riverifica dopo il
  // decode del browser, cosi' un eventuale color management che tocca i
  // byte (= 16 bit persi) si vede subito invece di terrazzare in silenzio
  let sr = 0,
    sg = 0,
    sb = 0;
  for (let k = 0; k < N * N; k++) {
    sr += rgba[k * 4];
    sg += rgba[k * 4 + 1];
    sb += rgba[k * 4 + 2];
  }

  const st = fs.statSync(path.join(OUT, file));
  meta.push({
    i: +idx,
    name,
    file,
    small: `g${i}-512.png`,
    size: N,
    dk: DK[i],
    h16: { min: hmin, max: hmax, mean: Math.round(hsum / h16.length) },
    sum: [sr, sg, sb],
    bytes: st.size,
  });
  console.log(
    `g${i} ${name.padEnd(9)} h16 min ${hmin} max ${hmax} mean ${Math.round(hsum / h16.length)}  -> ${file} ${(st.size / 1048576).toFixed(2)} MB`,
  );
}

fs.writeFileSync(
  path.join(OUT, "grounds.json"),
  JSON.stringify(
    {
      source: "AV Installer/build/materials/g0..g4.js (grData)",
      layout: "PNG RGBA8: R=h16>>8, G=h16&255, B=tone, A=255 ; h = (R*256+G)/65535",
      note: "A|V legge l'altezza in R16F 1024^2 e costruisce 11 mip con box filter 2x2 (index.html:4044)",
      grounds: meta,
    },
    null,
    2,
  ) + "\n",
);
console.log("grounds.json scritto");
