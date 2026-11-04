"use client";

import { useEffect, useRef } from "react";
import { BackgroundEngine } from "@/lib/webgl/BackgroundEngine";

const CONFIG = {
  ambient: "#0e0d0b",
  keyLight: "#3b352c",
  rim: "#5a5248",
  exposure: 1.25,
  speed: 0.55,
  maxPixelRatio: 2,
  logoSrc: "/ow-mask-soft.png",
  logoAmount: 1, // in apertura il logo è estruso nel campo
  // dream mode: a ogni flash la shade cambia (sepia → giada → chrome → ember)
  palettes: [
    { ambient: "#0e0d0b", keyLight: "#3b352c", rim: "#5a5248" },
    { ambient: "#161b17", keyLight: "#6f7f72", rim: "#a7b5a6" },
    { ambient: "#131417", keyLight: "#636973", rim: "#b7bcc4" },
    { ambient: "#0b0705", keyLight: "#45291a", rim: "#8e5c36" },
  ],
  flashEvery: [6000, 14000], // ms min/max tra i flash
  flashStrength: 1,
  burnStrength: 1,
  surface: { roughness: 0.25, samples: 1, blend: 0.08, resolution: 1 },
  grain: { amount: 0.055, size: 1.1, fps: 24, shadows: 0.35, chroma: 0 },
  fluid: {
    brushSize: 28,
    brushStrength: 0.55,
    distortion: 2.8,
    decay: 0.982,
    trail: 0.82,
    stopDecay: 0.86,
    resolution: 0.5,
  },
};

export default function Background({ logo = true }) {
  const ref = useRef(null);
  const engineRef = useRef(null);

  useEffect(() => {
    const engine = new BackgroundEngine(ref.current, CONFIG);
    engineRef.current = engine;
    return () => {
      engineRef.current = null;
      engine.dispose();
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setLogo(logo ? 1 : 0);
  }, [logo]);

  return <canvas className="bg-canvas" ref={ref} aria-hidden="true" />;
}
