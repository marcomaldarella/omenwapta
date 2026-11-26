import { Suspense } from "react";
import { notFound } from "next/navigation";
import { client } from "@/sanity/client";
import "./release.css";

const QUERY = `*[_type == "release" && slug.current == $slug][0]{
  title,
  artist,
  catalog,
  releaseDate,
  format,
  bandcampUrl,
  about,
  credits,
  tracks,
  "slug": slug.current,
  "cover": coverFront.asset->url,
  "back": coverBack.asset->url,
  "gallery": gallery[].asset->url,
  "clips": clips[]{ "url": asset->url, "poster": poster.asset->url }
}`;

const SLUGS = `*[_type == "release"].slug.current`;

const INDEX = `*[_type == "release"]|order(catalog asc){
  catalog,
  title,
  artist,
  "slug": slug.current
}`;

export async function generateStaticParams() {
  const slugs = await client.fetch(SLUGS);
  return slugs.map((slug) => ({ slug }));
}

async function getRelease(slug) {
  "use cache";
  return client.fetch(QUERY, { slug });
}

async function getIndex() {
  "use cache";
  return client.fetch(INDEX);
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

// Le figure sono SLOT: se la foto non c'è resta il riquadro, così
// l'impaginato si legge anche a catalogo incompleto.
const FIGURE_PLAN = ["1 / 1", "4 / 5", "16 / 10", "1 / 1"];

/* ---------------------------------------------------------------------------
   Il testo Bandcamp finisce sempre con una coda di righe di servizio: data,
   chi ha scritto/masterizzato/distribuito, il formato, il copyright. Non è
   prosa, è il colofone, e va impaginato come tale. Il campo credits di Sanity
   è quasi sempre vuoto: il colofone si ricava dalla coda di about.
   --------------------------------------------------------------------------- */

// una riga di servizio: ruolo + nome, oppure etichetta + valore
const SERVICE_LINE =
  /^(releases?d?\s*date\b|release\b|written\b|produced\b|mastered\b|master(ing|ed)?\s+by\b|mixed\b|mix(ed)?\s+by\b|recorded\b|distributed\b|sleeve\b|artwork\b|art\s+direction\b|design(ed)?\b|front\b|graphic\b|photo\w*\b|words\s+by\b|text\s+by\b|cut\s+(at|by)\b|lacquer\b|(limited\s+)?edition\b|digital\b|vinyl\b|compact\s+disc\b|cd\b|cassette\b|all\s+rights\b|©|\(c\)|www\.|https?:\/\/)/i;

// la firma dell'etichetta chiude il colofone e sta per conto suo
const IMPRINT_LINE = /^(©|\(c\)|www\.|https?:\/\/|delft\b)/i;

function lines(block) {
  return block
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

// un capoverso è di servizio se ha almeno una riga riconosciuta e nessuna
// riga lunga: la prosa arriva in blocchi unici da 150 caratteri in su
function isServicePara(p) {
  const ls = lines(p);
  if (!ls.length || ls.some((l) => l.length > 90)) return false;
  return ls.some((l) => SERVICE_LINE.test(l));
}

// I testi Bandcamp scrivono la data come capita ("June 03, 2025" accanto a
// "March 4, 2026"): dentro il colofone la forma dev'essere una sola. Si
// riscrive solo la forma "Mese giorno, anno", il resto resta com'è.
const DATE_SHAPE = /^[A-Za-z]+\.?\s+\d{1,2},?\s+\d{4}$/;

function tidyDate(value) {
  if (!DATE_SHAPE.test(value)) return value;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

// "Mastered by X" / "Release date: X" → etichetta a sinistra, valore a destra.
// Quello che non si riconosce resta una riga intera incolonnata coi valori.
function colophonRow(line) {
  const labelled = line.match(/^([^:]{3,28}):\s*(.+)$/);
  if (labelled) {
    const label = labelled[1].trim();
    const value = labelled[2].trim();
    return {
      label,
      value: /^release\s*date$/i.test(label) ? tidyDate(value) : value,
    };
  }
  const role = line.match(/^(.{3,44}?\bby)\s+(.+)$/i);
  if (role) return { label: role[1].trim(), value: role[2].trim() };
  return { label: null, value: line };
}

/* ---------------------------------------------------------------------------
   Vedove. In colonna giustificata un capoverso che finisce con una parola
   sola su una riga è un buco: si legano le ultime due parole con uno spazio
   unificatore, e una terza solo se le due stanno in nove battute: legarne
   tre più lunghe allenta troppo la riga sopra, e il rimedio si vede più del
   difetto. La sillabazione resta possibile dentro le parole legate, quindi
   non si sborda mai.
   --------------------------------------------------------------------------- */
const NB = "\u00A0";

function bindTail(text) {
  const t = text.trimEnd();
  const one = t.match(/[ \t](\S+)$/);
  if (!one || one[1].length > 14) return text;
  let out = t.slice(0, one.index) + NB + one[1];
  const two = out.match(/[ \t](\S+\u00A0\S+)$/);
  if (two && two[1].length <= 9) out = out.slice(0, two.index) + NB + two[1];
  return out;
}

/* Il sommario. Se il capoverso d'apertura è già corto fa da sommario tutto
   intero; se è un lenzuolo se ne stacca l'attacco a frasi intere e il resto
   scende nel corpo. Così la gerarchia è la stessa su tutte le release: non
   c'è una pagina che parte da un grado grande e un'altra che parte dal corpo. */
const LEAD_FULL = 340; // sopra questa misura l'intero capoverso non fa sommario
const LEAD_PULL = 200; // quando si stacca l'attacco, è questa la misura buona

function splitLead(para) {
  if (para.length <= LEAD_FULL) return { lead: para, rest: "" };
  const parts = para.match(/[^.!?]+(?:[.!?]+["'”’)\]]*\s*|$)/g);
  if (!parts) return null;
  let take = 0;
  let len = 0;
  for (const s of parts) {
    if (take && len + s.length > LEAD_PULL) break;
    len += s.length;
    take += 1;
  }
  const lead = parts.slice(0, take).join("").trim();
  const rest = parts.slice(take).join("").trim();
  // una frase unica lunghissima non è un sommario: meglio nessuno
  if (!rest || lead.length > LEAD_FULL) return null;
  return { lead, rest };
}

function readText(about, credits, title) {
  const source = (about || "").trim() ? about : credits || "";
  // se about c'è e credits è pieno comunque, credits è colofone in più
  const extra =
    (about || "").trim() && (credits || "").trim() ? credits : "";

  const paras = (source || "")
    // i testi Bandcamp arrivano con CRLF
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    // la prima riga ripete "OW14 Artista - Titolo": in pagina è già la testata
    .filter(
      (p, n) =>
        !(
          n === 0 &&
          p.length < 90 &&
          (/^OW\s?\d+\b/i.test(p) || (title && p.includes(title)))
        ),
    );

  // si risale dal fondo finché i capoversi sono di servizio: così una riga
  // di prosa che per caso inizia con "Digital" non spezza il testo a metà
  let cut = paras.length;
  while (cut > 0 && isServicePara(paras[cut - 1])) cut -= 1;

  // se non resta prosa il riconoscimento ha sbagliato: tutto torna prosa
  const prose = cut > 0 ? paras.slice(0, cut) : paras;
  const tail = cut > 0 ? paras.slice(cut) : [];

  const colophon = [];
  const imprint = [];
  for (const line of [...tail, extra].flatMap((b) => (b ? lines(b) : []))) {
    if (IMPRINT_LINE.test(line)) imprint.push(line);
    else colophon.push(colophonRow(line));
  }

  // il sommario c'è sempre che ci sia del testo dopo: o è il capoverso
  // d'apertura intero, o è il suo attacco staccato a frasi intere
  const split = prose.length ? splitLead(prose[0]) : null;
  let lead = null;
  let body = prose;
  if (split) {
    const rest = split.rest ? [split.rest, ...prose.slice(1)] : prose.slice(1);
    if (rest.length) {
      lead = split.lead;
      body = rest;
    }
  }

  return {
    lead: lead ? bindTail(lead) : null,
    body: body.map(bindTail),
    colophon,
    imprint,
  };
}

function Figure({ src, ratio }) {
  return (
    <figure className="fig" style={{ "--ratio": ratio }}>
      <div className={`fig-frame ${src ? "" : "is-empty"}`}>
        {src ? (
          <img src={`${src}?w=1600&auto=format`} alt="" loading="lazy" />
        ) : (
          <span className="fig-slot">{ratio.replace(" / ", ":")}</span>
        )}
      </div>
    </figure>
  );
}

// params letto solo qui dentro, sotto Suspense: la shell resta istantanea
async function ReleaseBody({ params }) {
  const { slug } = await params;
  const [r, index] = await Promise.all([getRelease(slug), getIndex()]);
  if (!r) notFound();

  const { lead, body, colophon, imprint } = readText(
    r.about,
    r.credits,
    r.title,
  );

  const date = r.releaseDate
    ? new Date(r.releaseDate).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "";
  // il formato è un campo vero; la deduzione dalle foto resta solo da riserva
  const format =
    r.format || (r.gallery?.length || r.back ? "Vinyl / digital" : "Digital");

  // Le foto disponibili riempiono gli slot in ordine. Gli slot VUOTI hanno
  // senso solo per un disco fisico, dove la foto prima o poi arriverà: una
  // release digitale non ha un dorso né un vinile da fotografare, quindi
  // niente riquadri in attesa. Lì c'è spazio solo per i video, e solo se
  // sono stati caricati.
  const pool = [r.back, ...(r.gallery || [])].filter(Boolean);
  const isPhysical = pool.length > 0;
  const figures = isPhysical
    ? FIGURE_PLAN.map((ratio, n) => ({ ratio, src: pool[n] || null }))
    : [];
  const clips = (r.clips || []).filter((c) => c.url);

  const i = index.findIndex((x) => x.slug === r.slug);
  const prev = i > 0 ? index[i - 1] : index[index.length - 1];
  const next = i < index.length - 1 ? index[i + 1] : index[0];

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
      <header className="rel-head">
        <div className="rel-slug">
          <span className="rel-cat">{r.catalog}</span>
          <span>{format}</span>
          {date && <span>{date}</span>}
          {r.tracks?.length > 0 && <span>{r.tracks.length} tracks</span>}
        </div>
        <h1 className="rel-title">{r.title}</h1>
        <p className="rel-artist">{r.artist}</p>
      </header>

      {/* apertura a colonne: cover e colofone incolonnati a sinistra, il
          testo in una misura da rivista sulla destra */}
      <section className="rel-open">
        <div className="rel-cover">
          <img
            src={`${r.cover}?w=1600&auto=format`}
            alt={`${r.artist} — ${r.title}`}
            fetchPriority="high"
          />
        </div>

        <div className="rel-read">
          <h2 className="rel-rubric">About</h2>
          {lead && <p className="rel-lead">{lead}</p>}
          {body.length > 0 && (
            <div className="rel-copy">
              {body.map((p, n) => (
                <p key={n}>{p}</p>
              ))}
            </div>
          )}
          {r.bandcampUrl && (
            <a
              className="rel-listen"
              href={r.bandcampUrl}
              target="_blank"
              rel="noreferrer"
            >
              Listen on Bandcamp
            </a>
          )}
        </div>

        {(colophon.length > 0 || imprint.length > 0) && (
          <aside className="rel-colophon">
            <h2 className="rel-rubric">Colophon</h2>
            {colophon.length > 0 && (
              <dl className="col-list">
                {colophon.map((row, n) => (
                  <div className="col-row" key={n}>
                    {row.label ? <dt>{row.label}</dt> : null}
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {imprint.length > 0 && (
              <p className="col-imprint">
                {imprint.map((l, n) => (
                  <span key={n}>{l}</span>
                ))}
              </p>
            )}
          </aside>
        )}
      </section>

      {r.tracks?.length > 0 && (
        <section className="rel-index">
          <h2 className="rel-rubric">Tracklist</h2>
          {/* in linea e sempre su due righe: i brani si dividono a metà */}
          <div className="rel-rows">
            {[
              r.tracks.slice(0, Math.ceil(r.tracks.length / 2)),
              r.tracks.slice(Math.ceil(r.tracks.length / 2)),
            ].map((row, ri) => (
              <ol className="rel-row" key={ri}>
                {row.map((t, n) => {
                  const num =
                    ri === 0 ? n + 1 : n + 1 + Math.ceil(r.tracks.length / 2);
                  return (
                    <li key={n}>
                      <span className="t-n">
                        {String(num).padStart(2, "0")}
                      </span>
                      <span className="t-title">{t.title}</span>
                    </li>
                  );
                })}
              </ol>
            ))}
          </div>
        </section>
      )}

      {/* due fasce uguali: ogni coppia pari altezza, da bordo a bordo.
          Sulle digitali non c'è: restano i video, se caricati. */}
      {figures.length > 0 && (
        <section className="rel-figures">
          {[figures.slice(0, 2), figures.slice(2, 4)].map((pair, pi) => (
            <div className="fig-pair" key={pi}>
              {pair.map((f, n) => (
                <Figure key={n} src={f.src} ratio={f.ratio} />
              ))}
            </div>
          ))}
        </section>
      )}

      {clips.length > 0 && (
        <section className="rel-clips">
          {clips.map((c, n) => (
            <video
              key={n}
              className="rel-clip"
              src={c.url}
              poster={c.poster || undefined}
              muted
              loop
              playsInline
              autoPlay
              preload="metadata"
            />
          ))}
        </section>
      )}

      <nav className="rel-foot">
        <a className="rel-jump" href={`/releases/${prev.slug}`}>
          <i>Previous</i>
          <b>
            <span className="rel-cat">{prev.catalog}</span>
            {prev.title}
          </b>
        </a>
        <a className="rel-jump rel-jump--next" href={`/releases/${next.slug}`}>
          <i>Next</i>
          <b>
            <span className="rel-cat">{next.catalog}</span>
            {next.title}
          </b>
        </a>
      </nav>
    </>
  );
}

export default function ReleasePage({ params }) {
  return (
    <main className="release">
      <header className="site-header release-header">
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

      <Suspense fallback={null}>
        <ReleaseBody params={params} />
      </Suspense>
    </main>
  );
}
