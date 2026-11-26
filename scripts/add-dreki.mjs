// OW17 Achrdt — Dreki: release digitale (niente foto vinile, niente retro/gallery).
// Dati presi da https://omenwapta.bandcamp.com/album/dreki il 25/11/2026 (pre-release:
// Bandcamp espone la durata solo della traccia in streaming, le altre arrivano a null).
import { createClient } from "next-sanity";
import { readFileSync, createReadStream } from "node:fs";

const token = readFileSync("/Users/marcomaldarella/omenwapta/.sanity-seed-token", "utf8").trim();
const client = createClient({
  projectId: "ki0fsfxs",
  dataset: "production",
  apiVersion: "2026-11-01",
  token,
  useCdn: false,
});

// Stessa conversione di seed.mjs: le durate Bandcamp arrivano come "P00H03M42S"
function parseDuration(iso) {
  if (!iso) return null;
  const m = iso.match(/(\d+)H(\d+)M(\d+)S/);
  if (!m) return null;
  const h = parseInt(m[1]), min = parseInt(m[2]), s = parseInt(m[3]);
  const mm = h * 60 + min;
  return `${mm}:${String(s).padStart(2, "0")}`;
}

// About Bandcamp: CRLF da normalizzare e prima riga che ripete "OW17 Achrdt - Dreki" da scartare
function cleanAbout(raw) {
  const lines = raw.replace(/\r/g, "").split("\n");
  if (/^OW\d+\s/.test(lines[0] || "")) lines.shift();
  return lines.join("\n").trim();
}

const RAW_ABOUT =
  "OW17 Achrdt - Dreki\r\n\r\nAchrdt kneads frequency into form. For his debut on Omen Wapta, the artist otherwise known as DYL meticulously balances positive and negative space. ‘Dreki’ evolves along a mythologically charged arc where the ghosts in the machines haunt the arrangements. It wraps around and folds in on itself, eternally returning with every listen.\r\n\r\n‘Dreki’ emerges from the celestial depths. It materialises out of a vacuum, pulling cosmic microsound into a seismic chug. Ur destabilises and restabilises – it explores different scenarios before imploding, then maneuvering into one decisive flux. Kern cascades over you as if it’s showering particle clusters. In between subtly marked phrases, Thren skates across the surface to its next halftime evolution. Aun’s staggering low end maneuvers the experience into a strong centrifugal force. The cycle’s brought to its renewal with On, which features the project’s most glorious display of tension. It dissolves a cycle that feels like a subtle but significant repositioning of your aesthetic building blocks.\r\n\r\nWith ‘Dreki’ Achrdt reveals an artisanal approach to worldbuilding. Longstanding dedication to the discipline of sound has unlocked the full potential of intuition. Deep mastery of the tools has yielded the insight to let the tools themselves steer the course. It all compounds into the type of spatial manipulation that will set the biomatter between your ears in motion. Perhaps that’s why ‘Dreki’ ultimately strikes as a sonic manifestation of the physical form mirroring the spiritual. A temporary surge amidst an ongoing process of becoming.\r\n\r\nRelease date: December 15, 2026\r\n\r\nWritten and produced by Eduard Costea\r\nMastered by Stephan Mathieu at Schwebung Mastering\r\nDesign by Ryan Thomas Ormsby\r\nWords by Kos van Erp\r\n\r\nDigital format via Omen Wapta Bandcamp\r\n\r\n© Omen Wapta\r\nDelft, The Netherlands est. 2021";

// Tracklist dal data-tralbum/ld+json (solo Thren ha la durata, le altre sono pre-release)
const TRACKS = [
  { name: "Dreki", duration: null },
  { name: "Ur", duration: null },
  { name: "Kern", duration: null },
  { name: "Thren", duration: "P00H06M58S" },
  { name: "Aun", duration: null },
  { name: "Or", duration: null },
];

const COVER = "/Users/marcomaldarella/omenwapta-raw/covers/dreki.jpg";

const coverAsset = await client.assets.upload("image", createReadStream(COVER), {
  filename: "dreki.jpg",
});
console.log("cover:", coverAsset._id);

const doc = {
  // niente punti nell'_id: un documento con il punto non si legge in anonimo
  _id: "release-dreki",
  _type: "release",
  title: "Dreki",
  artist: "Achrdt",
  slug: { _type: "slug", current: "dreki" },
  catalog: "OW17",
  releaseDate: "2026-12-05", // album_release_date Bandcamp (l'about dice Dec 15, il campo dice Dec 5)
  bandcampUrl: "https://omenwapta.bandcamp.com/album/dreki",
  about: cleanAbout(RAW_ABOUT),
  credits: "",
  tracks: TRACKS.map((t, i) => ({
    _type: "object",
    _key: `t${i}`,
    title: t.name,
    duration: parseDuration(t.duration),
  })),
  coverFront: { _type: "image", asset: { _type: "reference", _ref: coverAsset._id } },
};

const res = await client.createOrReplace(doc);
console.log("release:", res._id, res.catalog, res.artist, "—", res.title, res.releaseDate);
