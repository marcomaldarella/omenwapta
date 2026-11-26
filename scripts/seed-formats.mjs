// Primo valore per il campo "format": dedotto, non inventato.
// Chi ha un retro reale o le foto del vinile è uscito fisico -> 12" vinyl
// (i doppi si riconoscono dal numero di tracce). Gli altri sono digitali,
// EP o album secondo la lunghezza. Marco corregge dal pannello dove serve.
import { createClient } from "next-sanity";
import { readFileSync } from "node:fs";

const token = readFileSync(new URL("../.sanity-seed-token", import.meta.url), "utf8").trim();
const client = createClient({
  projectId: "ki0fsfxs",
  dataset: "production",
  apiVersion: "2026-11-01",
  token,
  useCdn: false,
});

const rs = await client.fetch(`*[_type=="release"]{
  _id, catalog, artist, title, format,
  "physical": defined(coverBack) || count(gallery) > 0,
  "n": count(tracks)
} | order(catalog asc)`);

const tx = client.transaction();
for (const r of rs) {
  if (r.format) continue; // mai sovrascrivere una scelta già fatta a mano
  const format = r.physical
    ? r.n >= 12
      ? '2x 12" vinyl'
      : '12" vinyl'
    : r.n >= 8
      ? "Digital album"
      : "Digital EP";
  tx.patch(r._id, { set: { format } });
  console.log(`${r.catalog} ${r.artist} — ${r.title}: ${r.n} tracce -> ${format}`);
}
await tx.commit();
console.log("fatto");
