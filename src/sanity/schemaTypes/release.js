import { event } from "./event";
import { loopMedia } from "./loopMedia";

export const release = {
  name: "release",
  title: "Release",
  type: "document",
  fields: [
    { name: "title", title: "Titolo", type: "string", validation: (r) => r.required() },
    { name: "artist", title: "Artista", type: "string", validation: (r) => r.required() },
    {
      name: "slug",
      title: "Slug",
      type: "slug",
      options: { source: "title" },
      validation: (r) => r.required(),
    },
    {
      name: "catalog",
      title: "Numero di catalogo",
      type: "string",
      description: "Es. OW16",
      validation: (r) => r.required(),
    },
    { name: "releaseDate", title: "Data di uscita", type: "date" },
    {
      name: "format",
      title: "Formato",
      type: "string",
      description: 'Come esce davvero: es. 12" vinyl, 2x CD, Digital EP.',
      options: {
        list: [
          { title: "Digital EP", value: "Digital EP" },
          { title: "Digital album", value: "Digital album" },
          { title: '12" vinyl', value: '12" vinyl' },
          { title: '2x 12" vinyl', value: '2x 12" vinyl' },
          { title: '7" vinyl', value: '7" vinyl' },
          { title: "CD", value: "CD" },
          { title: "2x CD", value: "2x CD" },
          { title: "Cassette", value: "Cassette" },
        ],
      },
    },
    { name: "bandcampUrl", title: "Link Bandcamp", type: "url" },
    { name: "about", title: "About", type: "text", rows: 10 },
    { name: "credits", title: "Crediti", type: "text", rows: 6 },
    {
      name: "tracks",
      title: "Tracklist",
      type: "array",
      of: [
        {
          type: "object",
          fields: [
            { name: "title", title: "Titolo", type: "string" },
            { name: "duration", title: "Durata", type: "string" },
          ],
          preview: {
            select: { title: "title", subtitle: "duration" },
          },
        },
      ],
    },
    { name: "coverFront", title: "Cover (fronte)", type: "image" },
    {
      name: "coverBack",
      title: "Cover (retro)",
      type: "image",
      description: "Solo release fisiche: retro reale. Se vuoto, il retro della card viene generato.",
    },
    {
      name: "gallery",
      title: "Gallery (foto vinile / mockup)",
      type: "array",
      of: [{ type: "image" }],
      description: "Visibili solo dentro la pagina del disco.",
    },
    {
      name: "clips",
      title: "Video (curva infinita)",
      type: "array",
      of: [
        {
          type: "file",
          options: { accept: "video/*" },
          fields: [
            {
              name: "poster",
              title: "Fermo immagine",
              type: "image",
              description: "Si vede finché il video non è pronto. Consigliato.",
            },
          ],
        },
      ],
      description:
        "Compaiono nella curva infinita in home, in sequenza accanto alla cover di questo disco. Muti, in loop: tienili corti e leggeri (mp4 o webm, lato lungo 800px).",
    },
  ],
  orderings: [
    {
      title: "Catalogo, decrescente",
      name: "catalogDesc",
      by: [{ field: "catalog", direction: "desc" }],
    },
  ],
  preview: {
    select: { title: "title", subtitle: "artist", media: "coverFront", catalog: "catalog" },
    prepare({ title, subtitle, media, catalog }) {
      return { title: `${catalog} — ${title}`, subtitle, media };
    },
  },
};

export const schemaTypes = [release, event, loopMedia];
