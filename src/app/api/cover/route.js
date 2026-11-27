// Proxy same-origin per le texture WebGL: il CDN Sanity risponde 403 a
// qualunque richiesta CON header Origin (hotlink protection), quindi le
// texture three.js (che viaggiano in CORS-mode) non possono leggerlo
// direttamente. Dal server l'Origin non parte e il CDN serve normale.
// Solo immagini del NOSTRO progetto: tutto il resto e' rifiutato.
const ALLOWED = /^https:\/\/cdn\.sanity\.io\/images\/ki0fsfxs\/production\//;

// Un'immagine TRONCATA si decodifica lo stesso, a meta': la cover esce
// sbavata in verticale dalla riga dove i byte finiscono. Qui si controlla
// che il file sia finito davvero — ogni formato ha il suo fine-file.
function intera(buf, tipo) {
  const b = new Uint8Array(buf);
  if (b.length < 16) return false;
  if (tipo.includes("jpeg") || tipo.includes("jpg")) {
    return b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9; // EOI
  }
  if (tipo.includes("png")) {
    // IEND: gli ultimi 8 byte sono 49 45 4e 44 ae 42 60 82
    return (
      b[b.length - 8] === 0x49 &&
      b[b.length - 7] === 0x45 &&
      b[b.length - 6] === 0x4e &&
      b[b.length - 5] === 0x44
    );
  }
  if (tipo.includes("webp")) {
    // il RIFF dichiara la sua lunghezza: deve tornare col totale
    const len = b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24);
    return b.length >= len + 8;
  }
  return true;
}

async function prendi(u, cache, accept) {
  // L'ACCEPT DEL BROWSER VA INOLTRATO. 'auto=format' su Sanity decide il
  // formato dall'header Accept: dal server il nostro fetch non lo manda e
  // il CDN ci restituiva il PNG ORIGINALE — tre megabyte per una locandina
  // che in webp ne pesa duecento. Il poster arrivava cosi' tardi che il
  // piano WebGL veniva misurato su una <img> ancora alta zero e usciva una
  // sbavatura al posto della bandiera.
  const upstream = await fetch(u, { cache, headers: accept ? { accept } : {} });
  if (!upstream.ok) return { stato: upstream.status };
  const tipo = upstream.headers.get("content-type") || "image/jpeg";
  const dichiarata = Number(upstream.headers.get("content-length") || 0);
  const buf = await upstream.arrayBuffer();
  const ok =
    (!dichiarata || dichiarata === buf.byteLength) && intera(buf, tipo);
  return { buf, tipo, ok };
}

export async function GET(request) {
  const u = new URL(request.url).searchParams.get("u");
  if (!u || !ALLOWED.test(u)) {
    return new Response("forbidden", { status: 403 });
  }

  // BUFFERIZZATO, non in streaming (26.11): col body passato avanti cosi'
  // com'e' la risposta poteva arrivare TRONCATA. Ma non bastava: con
  // force-cache i byte rotti restano nella cache di Next PER SEMPRE, e la
  // cover continuava a sfarfallare anche a proxy sistemato. Quindi si
  // VERIFICA che il file sia finito e, se non lo e', si rifa' la richiesta
  // scavalcando la cache — quella cattiva viene scartata invece di essere
  // servita a vita.
  const accept =
    request.headers.get("accept") ||
    "image/avif,image/webp,image/apng,image/*,*/*;q=0.8";
  let r = await prendi(u, "force-cache", accept);
  if (r.stato) return new Response("upstream " + r.stato, { status: 502 });
  if (!r.ok) {
    const fresca = await prendi(u, "no-store", accept);
    if (!fresca.stato && fresca.ok) r = fresca;
    else if (!fresca.stato) r = fresca; // meglio l'ultima che la vecchia rotta
  }

  return new Response(r.buf, {
    headers: {
      "Content-Type": r.tipo,
      "Content-Length": String(r.buf.byteLength),
      // gli asset Sanity sono content-addressed: immutabili per sempre.
      // Ma un file INCOMPLETO non va mai messo in cache a vita, o il
      // browser se lo tiene e non c'e' piu' modo di correggerlo.
      "Cache-Control": r.ok
        ? "public, max-age=31536000, immutable"
        : "no-store",
      // la risposta dipende da cosa il browser sa leggere
      Vary: "Accept",
    },
  });
}
