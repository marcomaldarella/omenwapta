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
  format,
  "slug": slug.current,
  "cover": coverFront.asset->url
}`;

export default async function ReleasesPage() {
  "use cache";
  const releases = await client.fetch(QUERY);

  return (
    <main className="catalogue">
      <header className="site-header">
        <a className="wordmark" href="/" aria-label="Omen Wapta">
            <span className="wordmark-art" aria-hidden="true" />
          </a>
        <nav className="site-nav">
          <a href="/releases">Releases</a>
          <a href="/events">Events</a>
          <a
            href="https://omenwapta.bandcamp.com"
            target="_blank"
            rel="noreferrer"
          >
            Bandcamp
          </a>
        </nav>
      </header>

      {/* niente marchio 3D qui (27.11): teneva 420 px di altezza solo per
          stare dietro a una parola, e il catalogo cominciava sotto la piega.
          Il marchio e' la home; questa e' una lista, e una lista comincia
          subito. */}
      <header className="catalogue-head">
        <h1 className="catalogue-title">Releases</h1>
      </header>

      <ul className="catalogue-grid">
        {releases.map((r) => (
          <li key={r.slug}>
            <a href={`/releases/${r.slug}`} className="catalogue-item">
              <img
                src={`${r.cover}?w=800&fit=max&auto=format`}
                alt={`${r.artist} — ${r.title}`}
                loading="lazy"
              />
              {/* riga di servizio: catalogo e formato a sinistra (il formato
                  subordinato, è un dato tecnico), nome a destra */}
              <span className="catalogue-caption">
                <span className="cc-id">
                  {/* la stessa pillola della vista cards: catalogo e
                      formato INSIEME, dentro un contenitore solo */}
                  <span className="cc-cat">
                    {r.catalog}
                    {r.format ? ` — ${r.format}` : ""}
                  </span>
                </span>
                <span className="cc-name">
                  <span className="cc-artist">{r.artist}</span> — {r.title}
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
