// Patcha solo il campo tracks dei documenti già seedati (niente ri-upload immagini)
import { createClient } from "next-sanity";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const token = readFileSync(new URL("../.sanity-seed-token", import.meta.url), "utf8").trim();
const client = createClient({
  projectId: "ki0fsfxs",
  dataset: "production",
  apiVersion: "2026-11-01",
  token,
  useCdn: false,
});

function parseDuration(iso) {
  const m = (iso || "").match(/(\d+)H(\d+)M(\d+)S/);
  if (!m) return null;
  const mm = parseInt(m[1]) * 60 + parseInt(m[2]);
  return `${mm}:${m[3].padStart(2, "0")}`;
}

const releases = JSON.parse(readFileSync(join(homedir(), "omenwapta-raw", "releases.json"), "utf8"));

for (const r of releases) {
  const tracks = (r.tracks || []).map((t, i) => ({
    _type: "object",
    _key: `t${i}`,
    title: t.name,
    duration: parseDuration(t.duration),
  }));
  await client.patch(`release-${r.slug}`).set({ tracks }).commit();
  console.log(r.slug, tracks[0]?.duration);
}
console.log("fatto");
