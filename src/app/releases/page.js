import { client } from "@/sanity/client";
import "./releases.css";

export const metadata = {
  title: "Releases",
  description: "The Omen Wapta catalogue — OW01 to today.",
};

const QUERY = `*[_type == "release"] | order(catalog desc) {
  title,
  artist,
  catalog,
  releaseDate,
  "slug": slug.current,
  "cover": coverFront.asset->url
}`;

export default async function ReleasesPage() {
  "use cache";
  const releases = await client.fetch(QUERY);

  return (
    <main className="catalogue">
      <header className="site-header">
        <a className="wordmark" href="/">
          Omen Wapta
        </a>
        <nav className="site-nav">
          <a href="/releases">Releases</a>
          <a href="https://omenwapta.bandcamp.com" target="_blank" rel="noreferrer">
            Bandcamp
          </a>
        </nav>
      </header>

      <h1 className="catalogue-title">Releases</h1>

      <ul className="catalogue-grid">
        {releases.map((r) => (
          <li key={r.slug}>
            <a href={`/releases/${r.slug}`} className="catalogue-item">
              <img
                src={`${r.cover}?w=800&h=800&fit=crop&auto=format`}
                alt={`${r.artist} — ${r.title}`}
                loading="lazy"
              />
              <span className="catalogue-caption">
                <span>{r.catalog}</span>
                <span>
                  {r.artist} — {r.title}
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
