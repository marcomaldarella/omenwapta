import { client } from "@/sanity/client";

const BASE = "https://omenwapta.com";

export default async function sitemap() {
  const slugs = await client.fetch(`*[_type == "release"].slug.current`);
  return [
    { url: BASE, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/releases`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${BASE}/events`, changeFrequency: "weekly", priority: 0.8 },
    ...slugs.map((slug) => ({
      url: `${BASE}/releases/${slug}`,
      changeFrequency: "monthly",
      priority: 0.7,
    })),
  ];
}
