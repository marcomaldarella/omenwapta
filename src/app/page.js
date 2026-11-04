import { client } from "@/sanity/client";
import Home from "@/components/Home/Home";

const QUERY = `*[_type == "release"] | order(catalog desc) {
  title,
  artist,
  catalog,
  releaseDate,
  bandcampUrl,
  "slug": slug.current,
  "cover": coverFront.asset->url,
  "back": coverBack.asset->url,
  tracks
}`;

export default async function Page() {
  "use cache";
  const docs = await client.fetch(QUERY);
  const releases = docs.map((r) => ({
    ...r,
    coverSmall: `${r.cover}?w=400&h=400&fit=crop&auto=format`,
    backSmall: r.back ? `${r.back}?w=400&h=400&fit=crop&auto=format` : null,
    coverCard: `${r.cover}?w=900&h=900&fit=crop&auto=format`,
    backCard: r.back ? `${r.back}?w=900&h=900&fit=crop&auto=format` : null,
  }));

  return <Home releases={releases} />;
}
