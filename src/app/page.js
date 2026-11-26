import { client } from "@/sanity/client";
import Home from "@/components/Home/Home";

const QUERY = `*[_type == "release"] | order(catalog desc) {
  title,
  artist,
  catalog,
  releaseDate,
  format,
  bandcampUrl,
  "slug": slug.current,
  "cover": coverFront.asset->url,
  "back": coverBack.asset->url,
  "clips": clips[]{
    "url": asset->url,
    "poster": poster.asset->url
  },
  tracks
}`;

// i media sciolti della curva: girano nel loop senza didascalia e senza link
const LOOP_MEDIA = `*[_type == "loopMedia" && (defined(image) || defined(video))]
  | order(coalesce(order, 999) asc) {
  "image": image.asset->url,
  "video": video.asset->url
}`;

export default async function Page() {
  "use cache";
  const [docs, loop] = await Promise.all([
    client.fetch(QUERY),
    client.fetch(LOOP_MEDIA),
  ]);

  const releases = docs.map((r) => ({
    ...r,
    coverSmall: `${r.cover}?w=400&h=400&fit=crop&auto=format`,
    backSmall: r.back ? `${r.back}?w=400&h=400&fit=crop&auto=format` : null,
    coverCard: `${r.cover}?w=900&h=900&fit=crop&auto=format`,
    backCard: r.back ? `${r.back}?w=900&h=900&fit=crop&auto=format` : null,
    // i video arrivano come file veri: niente trasformazioni, solo il
    // fermo immagine passa dal CDN alla misura della curva
    clips: (r.clips || [])
      .filter((c) => c.url)
      .map((c) => ({
        url: c.url,
        poster: c.poster ? `${c.poster}?w=400&h=400&fit=crop&auto=format` : null,
      })),
  }));

  const extraMedia = (loop || []).map((m) => ({
    image: m.image ? `${m.image}?w=400&auto=format` : null,
    video: m.video || null,
  }));

  return <Home releases={releases} extraMedia={extraMedia} />;
}
