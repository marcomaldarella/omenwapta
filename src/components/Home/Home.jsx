"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import Background, { CONFIG } from "@/components/Background/Background";
import MarkSolid from "@/components/MarkSolid/MarkSolid";
import MarkCluster from "@/components/MarkCluster/MarkCluster";
import ReleaseTerrain from "@/components/ReleaseTerrain/ReleaseTerrain";
import { useLookDrift } from "@/lib/useLookDrift";
import "./home.css";

// l'ordine della pill (27.11): marchio, LISTA, curva. La lista e' il
// catalogo — e' quello che uno cerca — e sta accanto al marchio; la curva
// e' il giro lungo, e chiude.
const SCENES = ["logo", "cards", "orbit"];
const TAGLINE =
  "Electronic music label and multidisciplinary platform, Delft, The Netherlands";

export default function Home({ releases, extraMedia = [] }) {
  const [hovered, setHovered] = useState(null);
  // il menu aperto a tocco (solo telefono: sul desktop lo fa l'hover)
  const [navOpen, setNavOpen] = useState(false);
  // LA LUCE DELLO SWITCH SEGUE LA MANO. Il pill e' un pezzo di metallo in
  // una stanza buia: il riflesso non puo' stare fermo mentre tu ti muovi.
  // Due variabili CSS (--mx/--my) scritte dal puntatore, in coordinate del
  // pill e non clampate allo 0..1: cosi' la lama di luce comincia a
  // spostarsi gia' quando la mano si avvicina, non solo quando ci passa
  // sopra. Si scrive una volta per fotogramma — un setState a 60Hz qui
  // sarebbe un massacro.
  const switchRef = useRef(null);
  useEffect(() => {
    const el = switchRef.current;
    if (!el || matchMedia("(pointer: coarse)").matches) return;
    let raf = 0;
    let px = 0.5;
    let py = 0.5;
    const scrivi = () => {
      raf = 0;
      el.style.setProperty("--mx", px.toFixed(3));
      el.style.setProperty("--my", py.toFixed(3));
    };
    const onMove = (e) => {
      const r = el.getBoundingClientRect();
      // fuori dal pill la coordinata continua, ma si ferma a due larghezze:
      // oltre, il riflesso sarebbe gia' uscito di scena
      px = Math.max(-1, Math.min(2, (e.clientX - r.left) / r.width));
      py = Math.max(-1, Math.min(2, (e.clientY - r.top) / r.height));
      if (!raf) raf = requestAnimationFrame(scrivi);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  // Ogni vista ha il suo indirizzo (26.11): ?view=logo | ?view=orbit |
  // ?view=cards, cosi' si apre direttamente quella che serve invece di
  // passare dalla pill — comodo per le verifiche e per mandare un link.
  // Valgono anche i nomi parlanti: curve = orbit, land/lista = cards.
  const [scene, setScene] = useState("logo");
  // PRIMA SI LEGGE, POI SI SCRIVE. I due effetti qui sotto lavorano sulla
  // stessa query: uno la legge al montaggio, l'altro la riscrive a ogni
  // cambio di scena. In sviluppo React monta DUE VOLTE, e capitava che la
  // riscrittura partisse mentre lo stato era ancora "logo" — cancellando il
  // ?view= prima che l'altro l'avesse letto. Risultato: un link alla lista
  // apriva il marchio, ma solo a volte. Questo flag tiene la scrittura
  // ferma finche' la lettura non e' avvenuta.
  const letto = useRef(false);
  useEffect(() => {
    const alias = { curve: "orbit", land: "cards", lista: "cards", marchio: "logo" };
    const q = new URLSearchParams(location.search).get("view");
    const voluta = alias[q] || q;
    if (voluta && SCENES.includes(voluta)) setScene(voluta);
    letto.current = true;
  }, []);
  useEffect(() => {
    if (!letto.current) return;
    const u = new URL(location.href);
    if (scene === "logo") u.searchParams.delete("view");
    else u.searchParams.set("view", scene);
    // replace e non push: le viste sono stati della stessa pagina, non
    // passi di navigazione da ripercorrere col tasto indietro
    history.replaceState(null, "", u);
  }, [scene]);
  // true per la durata della corsa del tasto: pilota lo squash del fluido
  const [moving, setMoving] = useState(false);
  const moveTimer = useRef(null);
  const onHover = useCallback((release) => setHovered(release), []);

  // la deriva dei look: CONFIG e' lo stesso oggetto che l'engine tiene, il
  // morph scrive li' dentro e refreshLook lo raccoglie; markApi porta la
  // stessa deriva nella materia del monolite
  const bgEngineRef = useRef(null);
  const markApi = useRef(null);
  const bgElRef = useRef(null);
  // deriva e rotella agiscono solo nella scena di apertura: in ∞ la rotella
  // resta allo scroll di MarkCluster (il path della curva)
  const enabledRef = useRef(true);
  useEffect(() => {
    enabledRef.current = scene === "logo";
  }, [scene]);
  const markWrapRef = useRef(null);
  const driftApi = useLookDrift({
    cfg: CONFIG,
    engineRef: bgEngineRef,
    markApiRef: markApi,
    enabledRef,
    bgElRef,
    markElRef: markWrapRef,
  });

  // il cambio pagina dal menu e' un TAGLIO DI SCENA, come in A|V: la camera
  // spinge dentro il land (bg che scala e sale, monolite che viene incontro
  // e sfuma) e solo a corsa quasi finita parte la route. Niente overlay:
  // e' il mondo che si muove, non una tendina.
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef(null);
  const onNav = useCallback(
    (e, href) => {
      // LINK VERI: cmd/ctrl/shift+click e tasto centrale restano al browser
      // (nuova tab, ecc.) — il volo intercetta solo il click semplice
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      if (leaveTimer.current) return;
      leaveTimer.current = 1;
      setLeaving(true); // la UI si leva; il MONDO lo porta via la camera
      driftApi.current.flyOut(() => router.push(href));
      // rete di sicurezza: se il volo non arriva, la route parte comunque
      leaveTimer.current = setTimeout(() => router.push(href), 1600);
    },
    [router, driftApi],
  );
  useEffect(() => {
    // Next 16 tiene la home MONTATA durante la navigazione (Activity, per
    // il back istantaneo): tornando indietro non c'è un nuovo mount, ma
    // gli effetti ripartono — ed è qui che la scena uscita col taglio va
    // riarmata, altrimenti resta congelata in is-leaving con la UI via
    // e il timer di sicurezza armato blocca ogni navigazione successiva.
    clearTimeout(leaveTimer.current);
    leaveTimer.current = null;
    setLeaving(false);
    driftApi.current?.reset?.();
    return () => clearTimeout(leaveTimer.current);
  }, [driftApi]);

  // il click sul piano a fuoco dell'orbita: stessa uscita di scena del menu
  const onOrbitSelect = useCallback(
    (release) => {
      if (!release?.slug || leaveTimer.current) return;
      const href = `/releases/${release.slug}`;
      leaveTimer.current = 1;
      setLeaving(true);
      driftApi.current.flyOut(() => router.push(href));
      leaveTimer.current = setTimeout(() => router.push(href), 1600);
    },
    [router, driftApi],
  );

  // il cambio vista e' un VOLO DI CAMERA, non un crossfade: la scena che
  // lascia fa zoom-out con una rotazione, quella che arriva entra con lo
  // zoom opposto (il land ha in piu' la sua planata interna). Due fasi:
  // "out" (0.42s), poi lo swap di scena e "in" (0.6s).
  const [transit, setTransit] = useState(null);
  const transitTimers = useRef([]);
  const switchScene = useCallback((next) => {
    setScene((prev) => {
      if (prev === next) return prev;
      setMoving(true);
      clearTimeout(moveTimer.current);
      moveTimer.current = setTimeout(() => setMoving(false), 260);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return next;
      }
      transitTimers.current.forEach(clearTimeout);
      setTransit("out");
      transitTimers.current = [
        setTimeout(() => {
          setScene(next);
          setTransit("in");
        }, 400),
        setTimeout(() => setTransit(null), 1050),
      ];
      return prev; // lo swap vero avviene a fine fase "out"
    });
  }, []);
  useEffect(() => () => transitTimers.current.forEach(clearTimeout), []);

  const sceneIndex = SCENES.indexOf(scene);

  return (
    <>
      {/* il wrapper prende il fixed E il transform della parallasse (il drag
          della deriva): il canvas dentro torna in flusso a tutto riquadro.
          Il liquido non va dietro al monolite 3D: nella scena di apertura si
          spegne in dissolvenza, nelle altre viste resta. */}
      <div
        className={`bg-drift ${leaving ? "is-leaving" : ""}`}
        data-transit={transit || undefined}
        ref={bgElRef}
      >
        {/* IL MARCHIO LIQUIDO STA SOLO IN ORBIT (01.12).
            Era stato riacceso in apertura il 26.11 perche' il velo nero di
            MarkSolid lo copriva comunque e il quadro, senza, restava una
            stanza vuota. Ora che il velo si e' riaperto per far vedere
            Sanguis, quella sagoma e' tornata a galla: dietro alla pietra
            c'era UN SECONDO marchio, grande e sfocato — due volte la stessa
            forma nella stessa inquadratura. Il motivo per cui si poteva
            tenere e' sparito insieme al velo che lo nascondeva, e il vuoto
            che doveva riempire adesso lo riempie la pittura. */}
        <Background
          logo={false}
          liquid={scene === "orbit"}
          engineRef={bgEngineRef}
        />
      </div>
      <main className={`home-main ${leaving ? "is-leaving" : ""}`}>
        {/* Da TELEFONO il lettering non e' un link alla home (ci sei gia'):
            e' il tasto che APRE il menu. Sul desktop resta un link e le voci
            escono sull'hover, come prima. */}
        <header className="site-header" data-open={navOpen || undefined}>
          <a
            className="wordmark"
            href="/"
            aria-label="Omen Wapta"
            aria-expanded={navOpen}
            onClick={(e) => {
              if (!matchMedia("(pointer: coarse)").matches) return;
              e.preventDefault();
              setNavOpen((v) => !v);
            }}
          >
            <span className="wordmark-art" aria-hidden="true" />
          </a>
          <nav className="site-nav">
            <a href="/releases" onClick={(e) => onNav(e, "/releases")}>
              Releases
            </a>
            <a href="/events" onClick={(e) => onNav(e, "/events")}>
              Events
            </a>
            <a
              href="https://omenwapta.bandcamp.com"
              target="_blank"
              rel="noreferrer"
            >
              Bandcamp
            </a>
          </nav>
        </header>

        <section className="hero" data-transit={transit || undefined}>
          {/* il monolite della scena di apertura: sempre montato (il WebGL
              non si ricrea a ogni switch), la scena lo mostra in dissolvenza.
              Il wrapper ha dimensioni esplicite: .logo3d{height:100%} ignora
              top/bottom e collasserebbe */}
          <div
            ref={markWrapRef}
            className={`hero-monolith ${scene === "logo" ? "is-visible" : ""}`}
          >
            {/* la stessa luce: il monolite legge a ogni fotogramma dove sta
                l'entita' del fondo e se ne serve come lampada, cosi' le due
                cose non sono due scene sovrapposte ma un unico ambiente */}
            <MarkSolid
              apiRef={markApi}
              visible={scene === "logo"}
              lamp={() => bgEngineRef.current?.getLamp?.()}
            />
          </div>

          <MarkCluster
            releases={releases}
            extraMedia={extraMedia}
            onHover={onHover}
            onSelect={onOrbitSelect}
            view={1}
            visible={scene === "orbit"}
          />

          <div
            className={`cards-scene ${scene === "cards" ? "is-visible" : ""}`}
          >
            <ReleaseTerrain
              releases={releases}
              visible={scene === "cards"}
              exiting={transit === "out" && scene === "cards"}
            />
          </div>

          <div
            ref={switchRef}
            className="view-switch"
            style={{ "--seg": sceneIndex }}
            data-moving={moving || undefined}
            role="group"
            aria-label="View"
          >
            <span className="view-thumb" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={scene === "logo"}
              onClick={() => switchScene("logo")}
              title="Mark"
              aria-label="Mark"
            >
              <span className="ow-glyph" aria-hidden="true"><i /></span>
            </button>
            <button
              type="button"
              aria-pressed={scene === "cards"}
              onClick={() => switchScene("cards")}
              title="Cards"
              aria-label="Cards"
            >
              <span className="ow-lines" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={scene === "orbit"}
              onClick={() => switchScene("orbit")}
              title="Orbit"
              aria-label="Orbit"
            >
              <span className="ow-star" aria-hidden="true"><i /></span>
            </button>
          </div>

          <div
            className={`hero-info ${scene === "orbit" && hovered ? "is-visible" : ""}`}
            aria-live="polite"
          >
            {hovered && (
              <>
                <span className="hero-info-catalog">{hovered.catalog}</span>
                <span className="hero-info-title">
                  {hovered.artist} — {hovered.title}
                </span>
              </>
            )}
          </div>
          {/* la frase scorre in verticale lungo il lato destro, mascherata
              in cima e in fondo: entra ed esce dal buio invece di comparire */}
          <div className="hero-tagline" aria-label={TAGLINE}>
            {/* il nastro deve essere più largo del doppio dello schermo:
                con due sole copie resta un buco a destra e il ciclo si vede */}
            <div className="hero-tagline-track" aria-hidden="true">
              {Array.from({ length: 12 }).map((_, i) => (
                <span key={i}>{TAGLINE}</span>
              ))}
            </div>
          </div>
        </section>
      </main>
    </>
  );
}
