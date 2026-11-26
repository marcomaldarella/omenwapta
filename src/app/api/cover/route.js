// Proxy same-origin per le texture WebGL: il CDN Sanity risponde 403 a
// qualunque richiesta CON header Origin (hotlink protection), quindi le
// texture three.js (che viaggiano in CORS-mode) non possono leggerlo
// direttamente. Dal server l'Origin non parte e il CDN serve normale.
// Solo immagini del NOSTRO progetto: tutto il resto e' rifiutato.
const ALLOWED = /^https:\/\/cdn\.sanity\.io\/images\/ki0fsfxs\/production\//;

export async function GET(request) {
  const u = new URL(request.url).searchParams.get("u");
  if (!u || !ALLOWED.test(u)) {
    return new Response("forbidden", { status: 403 });
  }
  const upstream = await fetch(u, { cache: "force-cache" });
  if (!upstream.ok) {
    return new Response("upstream " + upstream.status, { status: 502 });
  }
  // BUFFERIZZATO, non in streaming (26.11): col body passato avanti cosi'
  // com'e' la risposta poteva arrivare TRONCATA, e un JPEG troncato si
  // decodifica a meta' — la cover usciva con la parte bassa sbavata in
  // verticale ("il cd glitcha"). Qui si legge tutto e si dichiara la
  // lunghezza, cosi' il browser sa quando l'immagine e' davvero finita.
  const buf = await upstream.arrayBuffer();
  return new Response(buf, {
    headers: {
      "Content-Type": upstream.headers.get("content-type") || "image/jpeg",
      "Content-Length": String(buf.byteLength),
      // gli asset Sanity sono content-addressed: immutabili per sempre
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
