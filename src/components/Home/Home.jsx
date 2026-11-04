"use client";

import { useState, useCallback } from "react";
import Background from "@/components/Background/Background";
import MarkCluster from "@/components/MarkCluster/MarkCluster";
import ReleaseSlider from "@/components/ReleaseSlider/ReleaseSlider";
import "./home.css";

const SCENES = ["logo", "orbit", "cards"];

export default function Home({ releases }) {
  const [hovered, setHovered] = useState(null);
  const [scene, setScene] = useState("logo");
  const onHover = useCallback((release) => setHovered(release), []);

  const sceneIndex = SCENES.indexOf(scene);

  return (
    <>
      <Background logo={scene === "logo"} />
      <main className="home-main">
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

        <section className="hero">
          <MarkCluster
            releases={releases}
            onHover={onHover}
            view={1}
            visible={scene === "orbit"}
          />

          <div className={`cards-scene ${scene === "cards" ? "is-visible" : ""}`}>
            <ReleaseSlider releases={releases} />
          </div>

          <div className="view-switch" style={{ "--seg": sceneIndex }} role="group" aria-label="View">
            <span className="view-thumb" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={scene === "logo"}
              onClick={() => setScene("logo")}
              title="Mark"
            >
              ow
            </button>
            <button
              type="button"
              aria-pressed={scene === "orbit"}
              onClick={() => setScene("orbit")}
              title="Orbit"
            >
              ∞
            </button>
            <button
              type="button"
              aria-pressed={scene === "cards"}
              onClick={() => setScene("cards")}
              title="Cards"
            >
              ≡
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
          <p className="hero-tagline">
            Electronic music label and multidisciplinary platform, Delft NL
          </p>
        </section>
      </main>
    </>
  );
}
