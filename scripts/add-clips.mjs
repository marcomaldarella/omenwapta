// Carica i video sulla curva infinita.
//   node scripts/add-clips.mjs <cartella>
// I file si chiamano come lo slug della release (es. yayomia.mp4) e vanno
// nel suo campo `clips`; quelli che non corrispondono a nessuno slug
// diventano "media extra" (loopMedia), che girano senza didascalia.
import { createClient } from "next-sanity";
import { readFileSync, createReadStream, readdirSync, existsSync } from "node:fs";
import { basename, extname, join } from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("uso: node scripts/add-clips.mjs <cartella>");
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

const releases = await client.fetch(
  `*[_type=="release"]{_id, catalog, title, "slug": slug.current, "clips": count(clips)}`,
);
const bySlug = new Map(releases.map((r) => [r.slug, r]));

for (const file of readdirSync(dir).filter((f) => f.endsWith(".mp4")).sort()) {
  const slug = basename(file, extname(file));
  const path = join(dir, file);
  const still = join(dir, `${slug}-still.jpg`);

  const video = await client.assets.upload("file", createReadStream(path), { filename: file });
  const poster = existsSync(still)
    ? await client.assets.upload("image", createReadStream(still), { filename: `${slug}-still.jpg` })
    : null;

  const target = bySlug.get(slug);
  if (target) {
    // append: non si sovrascrivono i video già caricati a mano
    await client
      .patch(target._id)
      .setIfMissing({ clips: [] })
      .append("clips", [
        {
          _type: "file",
          _key: `clip-${slug}-${video._id.slice(-6)}`,
          asset: { _type: "reference", _ref: video._id },
          ...(poster
            ? { poster: { _type: "image", asset: { _type: "reference", _ref: poster._id } } }
            : {}),
        },
      ])
      .commit();
    console.log(`${target.catalog} ${target.title}: + ${file}`);
  } else {
    await client.createOrReplace({
      _id: `loop-${slug}`,
      _type: "loopMedia",
      label: slug,
      video: { _type: "file", asset: { _type: "reference", _ref: video._id } },
      ...(poster
        ? { image: { _type: "image", asset: { _type: "reference", _ref: poster._id } } }
        : {}),
    });
    console.log(`media extra: ${file}`);
  }
}
