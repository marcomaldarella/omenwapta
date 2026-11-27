// I CENTRINI DEI DISCHI.
//
// Il centrino non e' la cover: e' un'altra grafica, e sul vinile della vista
// lista ci andava la cover solo perche' non avevamo altro. Quelli veri sono
// gia' sul sito — stanno dentro le FOTO della galleria, quelle del disco
// appoggiato — e da li' si ritagliano.
//
// Come sono stati trovati (27.11): per ogni foto della galleria si confronta
// la luminosita' del CENTRO con quella della corona esterna. Un disco
// fotografato ha il centrino chiaro dentro una ceralacca quasi nera, quindi
// quel rapporto lo riconosce da solo; poi, sul profilo radiale, il bordo del
// centrino cade dove la luminosita' scende a meta' strada fra le due. Su
// tutte le foto buone e' uscito lo stesso numero — raggio 0.323 della
// semiampiezza, cioe' un ritaglio centrale del 34% — perche' sono scattate
// tutte alla stessa distanza, e un 12" ha il centrino a 100 mm su 302.
//
// Clinamen e' l'unico forzato a mano: ha il centrino SCURO su vinile scuro e
// il rapporto di luminosita' non lo distingue, ma l'inquadratura e' la stessa.
//
// Chi non e' in questa tabella (i CD, i digitali, e i dischi la cui galleria
// non ha uno scatto frontale) tiene la cover sul centrino, come prima.
const LABELS = {
  "mode-cleaner": "2cc3edc6fc0ebb6e24a77c51106591d23cefdf5f-3000x3000.jpg",
  an: "65957baec3e242aedab5ce0a57a5693d540cad02-3000x3000.jpg",
  "add-interaction": "851911bf97a9e0a076a7ac7a56aa2b206caff7cd-3000x3000.jpg",
  skudd: "ecc6f87558cdba24dd2772bc9cb80673f1784c62-3000x3000.jpg",
  clinamen: "9fc0dc92b966c39fc60159b29666c9f04b2e98d1-3000x3000.jpg",
  dookuzot: "4bde860478249569e966c47876071ffe44525b2f-3000x3000.jpg",
  "nayan-2": "4f82aad85b28dfb8ec1bf6b8f15942abf512d771-3000x3000.jpg",
  "vesturgata-gaze": "20379fcccf690f8740462689babf8055644a174b-3000x3000.jpg",
};

// il ritaglio: quadrato centrale, 34% del lato. Le foto sono tutte 3000x3000.
const RECT = "rect=990,990,1020,1020";

// null se quel disco non ha un centrino suo
export function labelUrl(slug, size = 700) {
  const f = LABELS[slug];
  if (!f) return null;
  return `https://cdn.sanity.io/images/ki0fsfxs/production/${f}?${RECT}&w=${size}&h=${size}&fit=crop&auto=format`;
}
