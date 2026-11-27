// ---------------------------------------------------------------------------
//  I tre eventi passati da Marco il 27.11.2026 (dati e locandine da RA/IG).
//
//  Le locandine stanno in ~/Downloads: lo script carica solo quelle che
//  trova e, se manca un file, crea l'evento lo stesso senza poster — la
//  pagina /events regge gli eventi senza locandina, e si riattacca dopo con
//  un secondo giro.
//
//  GOTCHA gia' pagato su questo progetto: l'_id NON deve contenere punti,
//  o il documento diventa invisibile in lettura anonima e la pagina resta
//  vuota senza dire niente (vedi reference_sanity_id_punti).
// ---------------------------------------------------------------------------
import { createClient } from "next-sanity";
import { readFileSync, createReadStream, existsSync } from "node:fs";

const token = readFileSync("/Users/marcomaldarella/omenwapta/.sanity-seed-token", "utf8").trim();
const client = createClient({
  projectId: "ki0fsfxs",
  dataset: "production",
  apiVersion: "2026-11-01",
  token,
  useCdn: false,
});

const DL = "/Users/marcomaldarella/Downloads/";

const EVENTI = [
  {
    _id: "event-omen-wapta-weekender-garage-noord-2026-03",
    title: "Omen Wapta Weekender",
    slug: "omen-wapta-weekender-2026-03",
    date: "2026-03-21",
    time: "sab 23:30 – lun 01:00",
    venue: "Garage Noord",
    city: "Amsterdam NL",
    // dalla locandina, nell'ordine in cui e' composta
    lineup: [
      "Rosa", "Hitam", "Blume", "Xenia Reaper (live)", "Cobahn", "HWA",
      "Philip Kylberg", "Scoped (live)", "Nelly", "Floid (live)", "Saumbr",
      "Suzana Benesova", "Woody92",
    ],
    about:
      "Garage Noord & Woody92 presentano: Omen Wapta Weekender.\nGedempt Hamerkanaal 40, 1012 KM Amsterdam.",
    poster: "632682654_18080582711602484_8411053981959655150_n.jpg",
  },
  {
    _id: "event-omen-wapta-garage-noord-2026-06",
    title: "Omen Wapta",
    slug: "omen-wapta-garage-noord-2026-06",
    date: "2026-06-28",
    time: "23:30 – 07:00",
    venue: "Garage Noord",
    city: "Amsterdam NL",
    lineup: ["Marco Maldarella", "Gi (live)", "Nera", "Eszaid (live)", "Woody92"],
    about: "Garage Noord.\nGedempt Hamerkanaal 40, 1012 KM Amsterdam.",
    poster: "702982606_18093040424602484_3545994470288379207_n.jpg",
  },
  {
    _id: "event-omen-wapta-saule-berlin-2026-09",
    title: "Omen Wapta × Säule",
    slug: "omen-wapta-saule-2026-09",
    date: "2026-09-03",
    time: "22:00 – 04:00",
    venue: "Berghain | Säule",
    city: "Berlin DE",
    // la locandina accorpa Woody92 e Floid in un hybrid: qui vale la
    // locandina, che e' come l'evento e' stato annunciato
    lineup: ["Laima Adelaide (live)", "Marco Maldarella", "Woody92 & Floid (hybrid)", "BLUME"],
    about:
      "OstGut GmbH presenta: Omen Wapta in Säule.\nAm Wriezener Bahnhof 70, Friedrichshain, 10243 Berlin.",
    poster: "/Users/marcomaldarella/Documents/omenwapta-saule.png",
  },
];

for (const e of EVENTI) {
  let posterRef = null;
  // il percorso puo' essere assoluto (un file gia' sistemato altrove) o il
  // solo nome, e allora si cerca in Downloads
  const path = e.poster?.startsWith("/") ? e.poster : DL + e.poster;
  if (e.poster && existsSync(path)) {
    const asset = await client.assets.upload("image", createReadStream(path), {
      filename: `${e.slug}${path.slice(path.lastIndexOf("."))}`,
    });
    posterRef = { _type: "image", asset: { _type: "reference", _ref: asset._id } };
    console.log("  locandina:", asset._id);
  } else if (e.poster) {
    console.log("  locandina NON trovata:", e.poster);
  }

  const doc = {
    _id: e._id,
    _type: "event",
    title: e.title,
    slug: { _type: "slug", current: e.slug },
    date: e.date,
    time: e.time,
    venue: e.venue,
    city: e.city,
    lineup: e.lineup,
    about: e.about,
    ...(posterRef ? { poster: posterRef } : {}),
  };
  const res = await client.createOrReplace(doc);
  console.log("evento:", res._id, "—", res.title, res.date);
}
