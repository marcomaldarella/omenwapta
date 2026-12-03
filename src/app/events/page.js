import { client } from "@/sanity/client";
import EventPosters from "@/components/EventPosters/EventPosters";
import "./events.css";

export const metadata = {
  title: "Events",
  description: "Omen Wapta nights, shows and label events — the archive.",
};

const QUERY = `*[_type == "event"] | order(date desc) {
  title,
  date,
  venue,
  city,
  lineup,
  ticketUrl,
  "slug": slug.current,
  "poster": poster.asset->url
}`;

// quanti slot tenere comunque in archivio: anche a zero eventi la pagina
// si legge, come le figure delle release
const MIN_SLOTS = 3;

function formatDate(d) {
  if (!d) return "";
  return new Date(d).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
  });
}

export default async function EventsPage() {
  "use cache";
  const events = await client.fetch(QUERY);

  const today = new Date().toISOString().slice(0, 10);
  const upcoming = events.filter((e) => e.date >= today).reverse();
  const past = events.filter((e) => e.date < today);

  const years = [];
  for (const e of past) {
    const y = e.date.slice(0, 4);
    const last = years[years.length - 1];
    if (last?.year === y) last.items.push(e);
    else years.push({ year: y, items: [e] });
  }

  // le locandine arrivano da tutto il programma, non solo dall'archivio
  const posters = [...upcoming, ...past]
    .filter((e) => e.poster)
    .slice(0, 6)
    // la didascalia vuole anche la data: titolo a sinistra, data a destra
    .map((e) => ({ ...e, dateLabel: formatDate(e.date) }));
  const slots = Math.max(MIN_SLOTS - posters.length, 0);

  return (
    <main className="events">
      <header className="site-header">
        <a className="wordmark" href="/" aria-label="Omen Wapta">
            <span className="wordmark-art" aria-hidden="true" />
          </a>
        <nav className="site-nav">
          <a href="/releases">Releases</a>
          <a href="/events">Events</a>
          <a href="https://omenwapta.bandcamp.com" target="_blank" rel="noreferrer">
            Bandcamp
          </a>
        </nav>
      </header>

      <header className="ev-head">
        <p className="ev-slug">
          <span className="ev-tag">Archive</span>
          <span>
            {events.length} {events.length === 1 ? "event" : "events"}
          </span>
        </p>
        <h1 className="ev-title">Events</h1>
        <p className="ev-sub">Nights, shows and label events</p>
      </header>

      {/* 03.12, Marco: prima le LOCANDINE, la lista sta sotto le immagini.
          Restano <img> native nel markup: il client component ci costruisce
          sopra i piani curtains.js, e se non ci riesce resta la griglia */}
      <EventPosters posters={posters} slots={slots} />

      {upcoming.length > 0 && (
        <section className="ev-group">
          <h2 className="ev-rubric">Next</h2>
          <ol className="ev-list">
            {upcoming.map((e) => (
              <EventRow key={e.slug} e={e} next />
            ))}
          </ol>
        </section>
      )}

      {years.map(({ year, items }) => (
        <section className="ev-group" key={year}>
          <h2 className="ev-rubric">{year}</h2>
          <ol className="ev-list">
            {items.map((e) => (
              <EventRow key={e.slug} e={e} />
            ))}
          </ol>
        </section>
      ))}

      {events.length === 0 && (
        <section className="ev-group">
          <h2 className="ev-rubric">Archive</h2>
          <ol className="ev-list">
            {Array.from({ length: MIN_SLOTS }).map((_, n) => (
              <li className="ev-row is-empty" key={n}>
                <span className="ev-date">—</span>
                <span className="ev-name">Event slot</span>
                <span className="ev-place">to be announced</span>
              </li>
            ))}
          </ol>
        </section>
      )}

    </main>
  );
}

function EventRow({ e, next = false }) {
  const place = [e.venue, e.city].filter(Boolean).join(", ");
  const inner = (
    <>
      <span className="ev-date">{formatDate(e.date)}</span>
      <span className="ev-name">{e.title}</span>
      {e.lineup?.length > 0 && <span className="ev-lineup">{e.lineup.join(", ")}</span>}
      {place && <span className="ev-place">{place}</span>}
    </>
  );

  return (
    <li className={`ev-row ${next ? "is-next" : ""}`}>
      {e.ticketUrl ? (
        <a href={e.ticketUrl} target="_blank" rel="noreferrer">
          {inner}
        </a>
      ) : (
        inner
      )}
    </li>
  );
}
