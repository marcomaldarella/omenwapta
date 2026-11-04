import { Suspense } from "react";
import { notFound } from "next/navigation";
import { client } from "@/sanity/client";
import "./release.css";

const QUERY = `*[_type == "release" && slug.current == $slug][0]{
  title,
  artist,
  catalog,
  releaseDate,
  bandcampUrl,
  about,
  credits,
  tracks,
  "slug": slug.current,
  "cover": coverFront.asset->url,
  "back": coverBack.asset->url,
  "gallery": gallery[].asset->url
}`;

const SLUGS = `*[_type == "release"].slug.current`;

export async function generateStaticParams() {
  const slugs = await client.fetch(SLUGS);
  return slugs.map((slug) => ({ slug }));
}

async function getRelease(slug) {
  "use cache";
  return client.fetch(QUERY, { slug });
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const r = await getRelease(slug);
  if (!r) return {};
  return {
    title: `${r.artist} — ${r.title}`,
    description: (r.about || "").slice(0, 160),
    openGraph: {
      title: `${r.artist} — ${r.title} (${r.catalog})`,
      images: [{ url: `${r.cover}?w=1200&h=1200&fit=crop` }],
      type: "music.album",
    },
  };
}

// params letto solo qui dentro, sotto Suspense: la shell resta istantanea
async function ReleaseBody({ params }) {
  const { slug } = await params;
  const r = await getRelease(slug);
  if (!r) notFound();

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "MusicAlbum",
    name: r.title,
    byArtist: { "@type": "MusicGroup", name: r.artist },
    datePublished: r.releaseDate,
    image: r.cover,
    url: r.bandcampUrl,
    recordLabel: { "@type": "Organization", name: "Omen Wapta" },
    track: (r.tracks || []).map((t, i) => ({
      "@type": "MusicRecording",
      position: i + 1,
      name: t.title,
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <section className="release-hero">
        <div className="release-art">
          <img src={`${r.cover}?w=1400&auto=format`} alt={`${r.artist} — ${r.title}`} />
          {r.back && <img src={`${r.back}?w=1400&auto=format`} alt="" loading="lazy" />}
        </div>

        <div className="release-meta">
          <p className="release-catalog">{r.catalog}</p>
          <h1 className="release-title">
            {r.artist}
            <br />
            {r.title}
          </h1>
          {r.releaseDate && (
            <p className="release-date">
              {new Date(r.releaseDate).toLocaleDateString("en-GB", {
                day: "2-digit",
                month: "short",
                year: "numeric",
              })}
            </p>
          )}

          {r.tracks?.length > 0 && (
            <ol className="release-tracks">
              {r.tracks.map((t, i) => (
                <li key={i}>
                  <span className="track-n">{String(i + 1).padStart(2, "0")}</span>
                  <span className="track-title">{t.title}</span>
                  {t.duration && <span className="track-dur">{t.duration}</span>}
                </li>
              ))}
            </ol>
          )}

          {r.bandcampUrl && (
            <a className="release-buy" href={r.bandcampUrl} target="_blank" rel="noreferrer">
              Listen / buy on Bandcamp
            </a>
          )}
        </div>
      </section>

      {(r.about || r.credits) && (
        <section className="release-texts">
          {r.about && <p className="release-about">{r.about}</p>}
          {r.credits && <p className="release-credits">{r.credits}</p>}
        </section>
      )}

      {r.gallery?.length > 0 && (
        <section className="release-gallery">
          {r.gallery.map((src, i) => (
            <img key={i} src={`${src}?w=1200&auto=format`} alt="" loading="lazy" />
          ))}
        </section>
      )}
    </>
  );
}

export default function ReleasePage({ params }) {
  return (
    <main className="release">
      <header className="site-header release-header">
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

      <Suspense fallback={null}>
        <ReleaseBody params={params} />
      </Suspense>
    </main>
  );
}
