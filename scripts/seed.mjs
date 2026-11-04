// Seed del catalogo da ~/omenwapta-raw (releases.json + covers/ + backs/)
import { createClient } from "next-sanity";
import { readFileSync, createReadStream, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, basename } from "node:path";

const RAW = join(homedir(), "omenwapta-raw");
const token = readFileSync(new URL("../.sanity-seed-token", import.meta.url), "utf8").trim();

const client = createClient({
  projectId: "ki0fsfxs",
  dataset: "production",
  apiVersion: "2026-11-01",
  token,
  useCdn: false,
});

function parseDuration(iso) {
  if (!iso) return null;
  const m = iso.match(/(\d+)H(\d+)M(\d+)S/);
  if (!m) return null;
  const h = parseInt(m[1]), min = parseInt(m[2]), s = parseInt(m[3]);
  const mm = h * 60 + min;
  return `${mm}:${String(s).padStart(2, "0")}`;
}

async function uploadImage(path) {
  if (!existsSync(path)) {
    console.warn("  !! file mancante:", path);
    return null;
  }
  const asset = await client.assets.upload("image", createReadStream(path), {
    filename: basename(path),
  });
  return { _type: "image", asset: { _type: "reference", _ref: asset._id } };
}

const releases = JSON.parse(readFileSync(join(RAW, "releases.json"), "utf8"));

for (const r of releases) {
  console.log(`${r.catalog}  ${r.artist} — ${r.title}`);
  const coverFront = await uploadImage(join(RAW, "covers", `${r.slug}.jpg`));
  const coverBack = r.back_file ? await uploadImage(join(RAW, "backs", r.back_file)) : null;
  const gallery = [];
  for (const g of r.gallery || []) {
    const img = await uploadImage(join(RAW, "backs", g));
    if (img) gallery.push({ ...img, _key: g.replace(/\W/g, "") });
  }

  const doc = {
    _id: `release-${r.slug}`,
    _type: "release",
    title: r.title,
    artist: r.artist,
    slug: { _type: "slug", current: r.slug },
    catalog: r.catalog,
    releaseDate: r.date_iso,
    bandcampUrl: r.url.split("?")[0],
    about: r.about || "",
    credits: r.credits || "",
    tracks: (r.tracks || []).map((t, i) => ({
      _type: "object",
      _key: `t${i}`,
      title: t.name,
      duration: parseDuration(t.duration),
    })),
    coverFront,
    ...(coverBack ? { coverBack } : {}),
    ...(gallery.length ? { gallery } : {}),
  };

  await client.createOrReplace(doc);
  console.log(`  ok (${gallery.length} gallery, retro: ${coverBack ? "sì" : "no"})`);
}

console.log("\nSeed completato:", releases.length, "release");
