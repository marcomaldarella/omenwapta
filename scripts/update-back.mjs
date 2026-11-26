// Sostituisce il retro di una release: upload del file + patch del documento.
//   node scripts/update-back.mjs <slug> <path-immagine>
import { createClient } from "next-sanity";
import { readFileSync, createReadStream } from "node:fs";
import { basename } from "node:path";

const [slug, file] = process.argv.slice(2);
if (!slug || !file) {
  console.error("uso: node scripts/update-back.mjs <slug> <file>");
  process.exit(1);
}

const token = readFileSync(new URL("../.sanity-seed-token", import.meta.url), "utf8").trim();
const client = createClient({
  projectId: "ki0fsfxs",
  dataset: "production",
  apiVersion: "2026-11-01",
  token,
  useCdn: false,
});

const doc = await client.fetch(`*[_type=="release" && slug.current==$slug][0]{_id,catalog,artist,title}`, { slug });
if (!doc) {
  console.error("release non trovata:", slug);
  process.exit(1);
}

const asset = await client.assets.upload("image", createReadStream(file), { filename: basename(file) });
await client
  .patch(doc._id)
  .set({ coverBack: { _type: "image", asset: { _type: "reference", _ref: asset._id } } })
  .commit();

console.log(`${doc.catalog} ${doc.artist} — ${doc.title}: retro aggiornato (${asset._id})`);
