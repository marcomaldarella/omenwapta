# Vista ≡ — parametri camera per il bake in Blender

Estratti dal codice vivo (`src/components/ReleaseTerrain/ReleaseTerrain.jsx`,
funzione `camPose`). Servono a ricostruire in Blender **la stessa identica
camera** del sito: se i valori combaciano al decimale l'occlusione dietro la
cresta è perfetta al pixel, se ballano di poco le cover sembrano incollate
sopra il render.

## 1. Camera

| cosa | valore (three.js, Y-up) |
|---|---|
| posizione | `(0.10, 1.18, 4.60)` |
| punto guardato | `(0.16, 0.84, 0.00)` |
| FOV **verticale** | `32°` |
| roll attorno all'asse di vista | `-1.604°` (`-0.028 rad`) |
| near / far | `0.1` / `120` |
| proiezione | prospettica, nessuno shift |

La camera è **ferma**: lo sway che c'era è stato tolto apposta per questo
flusso (con una plate la camera non può muoversi di un pixel). Resta libera
solo la rotazione del carosello allo scroll.

### Conversione a Blender (Z-up)

Blender usa Z verso l'alto, three.js Y. La mappatura è
**`(Xb, Yb, Zb) = (Xt, −Zt, Yt)`**:

| cosa | valore (Blender, Z-up) |
|---|---|
| posizione camera | `(0.10, −4.60, 1.18)` |
| target (empty da "track to") | `(0.16, 0.00, 0.84)` |
| lente | **FOV verticale 32°** — in Blender imposta *Field of View* con
  **Sensor Fit = Vertical**, altrimenti con sensore orizzontale il valore
  cambia col formato |
| roll | ruota la camera di `−1.604°` sul proprio asse locale Z dopo il track-to |

Il modo più sicuro: metti un Empty al target, dai alla camera un vincolo
*Track To* (−Z su target, Y up), poi applica il roll.

## 2. FOV orizzontale per formato

Il FOV **verticale resta 32° sempre**; l'orizzontale dipende dal viewport —
è per questo che la plate va renderizzata larga e poi ritagliata:

| formato | aspect | FOV orizzontale |
|---|---|---|
| 1440×900 | 1.600 | 49.29° |
| 1920×1080 | 1.778 | 54.02° |
| **2560×1080 (21:9)** | 2.370 | **68.41°** |
| 390×844 (mobile) | 0.462 | 15.10° |

**Plate desktop**: renderizza a **21:9 (es. 3840×1646)**, FOV verticale 32°.
Il sito la ritaglia al centro mantenendo l'altezza: qualunque viewport più
stretto di 21:9 è coperto.

**Plate mobile**: il verticale (0.46 di aspect) è un taglio talmente diverso
che conviene una **seconda plate**, es. 1200×2600, sempre FOV verticale 32°
dalla stessa posizione. Dimmi se la vuoi e aggiorno il loader.

## 3. Sole

Direzione **verso cui guarda la luce** (cioè il versore dalla superficie
verso il sole), già normalizzata:

| cosa | valore |
|---|---|
| three.js (Y-up) | `(−0.8838, 0.2263, 0.4096)` |
| Blender (Z-up) | `(−0.8838, −0.4096, 0.2263)` |
| elevazione sull'orizzonte | **13.08°** (radente, dentro i 10–20° del brief) |
| azimut | **−65.14°** misurato da +Z verso −X |

In Blender: Sun lamp, *Angle* piccolo (0.5–1.5°) per ombre quasi nette;
orientala con quel vettore (una Sun punta lungo il suo −Z locale, quindi
ruotala finché il suo −Z coincide con **l'opposto** del vettore qui sopra).

## 4. Cosa esportare

1. **Plate (beauty)** — Cycles, AgX, 3840×1646, AVIF + fallback WebP.
   Niente alpha, niente denoise aggressivo sui neri (il banding nei gradienti
   scuri è il nemico numero uno di questo fondo).
2. **`terrain_proxy.glb`** — versione low-poly del suolo e della cresta,
   **nelle stesse coordinate three.js** (Y-up: esporta da Blender con
   *+Y up*). Serve solo a scrivere depth e a ricevere le ombre: poche migliaia
   di triangoli bastano, ma il **profilo della cresta** deve essere fedele,
   è quello che taglia le cover.
3. **Direzione del sole** — se la cambi in Blender, riscrivila qui.

## 5. Dove sta la scena

Il carosello delle cover è un arco di **raggio 9.5** con il perno in
`(0, 0, −9.5)`: i pezzi passano per l'origine e il pezzo a fuoco sta lì
davanti, alto ~1.5 unità. La camera dista 4.6 dall'origine e guarda un filo verso l'alto, cosi' i
dischi siedono piu' in basso nel quadro (richiesta del 26.11). Costruisci il
suolo attorno a questo: la buca piana dove appoggiano i dischi è la corona
circolare di raggio 9.5 ± 2, i rilievi cominciano oltre.
