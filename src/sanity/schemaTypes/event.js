export const event = {
  name: "event",
  title: "Event",
  type: "document",
  fields: [
    { name: "title", title: "Titolo", type: "string", validation: (r) => r.required() },
    {
      name: "slug",
      title: "Slug",
      type: "slug",
      options: { source: "title" },
      validation: (r) => r.required(),
    },
    { name: "date", title: "Data", type: "date", validation: (r) => r.required() },
    {
      name: "time",
      title: "Orario",
      type: "string",
      description: "Es. 23:30 – 01:00",
    },
    { name: "venue", title: "Luogo", type: "string", description: "Es. Het Lab" },
    { name: "city", title: "Città", type: "string", description: "Es. Delft NL" },
    {
      name: "lineup",
      title: "Lineup",
      type: "array",
      of: [{ type: "string" }],
      options: { layout: "tags" },
    },
    { name: "about", title: "About", type: "text", rows: 6 },
    { name: "ticketUrl", title: "Link biglietti / evento", type: "url" },
    {
      name: "poster",
      title: "Locandina",
      type: "image",
      description: "Se manca, in archivio resta lo slot col nome della serata.",
    },
    {
      name: "gallery",
      title: "Foto della serata",
      type: "array",
      of: [{ type: "image" }],
    },
  ],
  orderings: [
    { title: "Data, decrescente", name: "dateDesc", by: [{ field: "date", direction: "desc" }] },
  ],
  preview: {
    select: { title: "title", date: "date", venue: "venue", media: "poster" },
    prepare({ title, date, venue, media }) {
      const year = date ? date.slice(0, 4) : "—";
      return { title, subtitle: [year, venue].filter(Boolean).join(" · "), media };
    },
  },
};
