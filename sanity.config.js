"use client";

import { defineConfig } from "sanity";
import { structureTool } from "sanity/structure";
import { schemaTypes } from "./src/sanity/schemaTypes/release";

export default defineConfig({
  name: "omenwapta",
  title: "Omen Wapta",
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET,
  basePath: "/admin",
  plugins: [structureTool()],
  schema: { types: schemaTypes },
});
