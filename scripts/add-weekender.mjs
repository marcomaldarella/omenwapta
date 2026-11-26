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

const POSTER = "/Users/marcomaldarella/Downloads/547e40abfef0b7d986448df0e3b731e5d4c4bf6b.webp";

const asset = await client.assets.upload("image", createReadStream(POSTER), {
  filename: "omen-wapta-weekender-2026.webp",
});
console.log("poster:", asset._id);

const doc = {
  // niente punti nell_id: un documento con il punto non si legge in anonimo
  _id: "event-omen-wapta-weekender-2026",
  _type: "event",
  title: "Omen Wapta Weekender",
  slug: { _type: "slug", current: "omen-wapta-weekender-2026" },
  date: "2026-11-21",
  time: "23:30 – 01:00 (+1)",
  venue: "Garage Noord",
  city: "Amsterdam NL",
  lineup: [
    "GUI (PT)", "Apsaya", "Ut Ur (live)", "Sarah Wreath", "Mimu",
    "Innersha (live)", "TT_", "Raär (live)", "Gan D", "Emika Elena",
    "Moss M", "Property", "bipolar", "Woody92",
  ],
  about: "Garage Noord & Woody92 present: Omen Wapta Weekender.\nGedempt Hamerkanaal 40, 1021 KM Amsterdam.",
  poster: { _type: "image", asset: { _type: "reference", _ref: asset._id } },
};

const res = await client.createOrReplace(doc);
console.log("evento:", res._id, res.title, res.date);
