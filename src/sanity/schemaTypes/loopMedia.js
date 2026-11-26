// Media sciolti che girano nella curva infinita insieme alle cover.
// Non appartengono a nessuna release: passano nel loop e basta, senza
// didascalia e senza link — per questo non hanno titolo pubblico.
export const loopMedia = {
  name: "loopMedia",
  title: "Media extra (curva infinita)",
  type: "document",
  fields: [
    {
      name: "label",
      title: "Nome interno",
      type: "string",
      description: "Serve solo a te per ritrovarlo qui dentro: non si vede sul sito.",
      validation: (r) => r.required(),
    },
    {
      name: "image",
      title: "Immagine",
      type: "image",
      description: "Se carichi anche un video, questa fa da fermo immagine.",
    },
    {
      name: "video",
      title: "Video",
      type: "file",
      options: { accept: "video/*" },
      description: "Muto e in loop. Tienilo corto e leggero (lato lungo 800px).",
    },
    {
      name: "order",
      title: "Ordine",
      type: "number",
      description: "Più basso = più vicino all'inizio del giro. Vuoto = in fondo.",
    },
  ],
  orderings: [{ title: "Ordine", name: "orderAsc", by: [{ field: "order", direction: "asc" }] }],
  preview: {
    select: { title: "label", media: "image", order: "order" },
    prepare({ title, media, order }) {
      return { title, subtitle: order != null ? `#${order}` : "in fondo", media };
    },
  },
};
