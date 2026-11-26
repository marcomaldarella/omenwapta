// Shader delle locandine: carta appesa che svolazza.
//
// La deformazione NON viene da sinusoidi — quelle danno l'onda regolare da
// bandiera finta, e si legge subito come un loop. Qui il campo è simplex
// noise 3D campionato sulla posizione del vertice più il tempo (la tecnica
// standard del "wind displacement": webgl-noise di Ashima/Gustavson), così
// le pieghe nascono e muoiono dove capita, come la carta vera.
//
// La luce non è dipinta: la normale si ricava campionando il campo di
// deformazione nei due assi, quindi creste e valli si illuminano da soli.

const SIMPLEX = `
// simplex noise 3D — Ashima Arts / Stefan Gustavson (webgl-noise), MIT
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = mod289(i);
  vec4 p = permute(permute(permute(
             i.z + vec4(0.0, i1.z, i2.z, 1.0))
           + i.y + vec4(0.0, i1.y, i2.y, 1.0))
           + i.x + vec4(0.0, i1.x, i2.x, 1.0));

  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;

  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`;

export const posterVertexShader = `
precision mediump float;

attribute vec3 aVertexPosition;
attribute vec2 aTextureCoord;

uniform mat4 uMVMatrix;
uniform mat4 uPMatrix;

uniform vec2  uMouse;
uniform float uHover;
uniform float uScroll;
uniform float uDepth;
uniform float uTime;
uniform float uWind;

varying vec3 vVertexPosition;
varying vec2 vTextureCoord;
varying float vBend;
varying float vShade; // luce della carta, dalla normale del campo
varying float vFold;  // quanto il punto è piegato: serve alle ombre di contatto

${SIMPLEX}

// quanto si deforma un punto della carta. Ancorata in alto: in cima vale
// zero, scendendo cresce, e cresce ancora verso i fianchi — gli angoli
// inferiori sono i più lontani dai due chiodi.
float papery(vec2 q, float t) {
  float along = (1.0 - q.y) * 0.5;
  float grip = along * along * (3.0 - 2.0 * along) * along;
  grip *= 1.0 + abs(q.x) * 0.26;

  // CURVE, non stropicciature. L'alta frequenza della seconda ottava
  // accartocciava la carta: qui le frequenze scendono e la seconda pesa
  // pochissimo, così restano poche pieghe larghe e ben disegnate.
  float big = snoise(vec3(q.x * 0.80, q.y * 1.15, t * 0.28));
  float fine = snoise(vec3(q.x * 1.9 + 11.0, q.y * 2.3, t * 0.42));
  return (big * 0.90 + fine * 0.10) * grip;
}

// il campo completo: vento piu' il dito che preme. Il tocco sta QUI dentro,
// non nel fragment: se lo si applica alle uv si ottiene una lente ottica,
// che e' una distorsione dell'immagine, non una reazione della carta.
// Mettendolo nel campo, la conca entra anche nel calcolo della normale e
// quindi nella luce: si vede l'avvallamento, non uno stiramento.
float field(vec2 q, float t) {
  float d = papery(q, t) * uWind;
  float r = length(q - uMouse);
  float press = 1.0 - smoothstep(0.0, 0.85, r);
  return d - press * press * uHover * 0.5;
}

void main() {
  vec3 p = aVertexPosition;
  float t = uTime;

  float d = field(p.xy, t);

  // normale per differenze finite: si campiona il campo appena a lato e
  // appena sopra, e la pendenza fra i tre punti dice da che parte guarda
  // la carta. È questo che fa leggere le pieghe, non un gradiente dipinto.
  float e = 0.10;
  float dx = (field(p.xy + vec2(e, 0.0), t) - d) / e;
  float dy = (field(p.xy + vec2(0.0, e), t) - d) / e;
  vec3 n = normalize(vec3(-dx, -dy, 1.0));

  // luce da sinistra-alto, come il resto del sito
  vShade = dot(n, normalize(vec3(-0.45, 0.55, 1.0)));
  vFold = abs(dx) + abs(dy);

  // La carta si sposta POCO: il noise con l'ampiezza alta la accartoccia e
  // il lockup di testo in fondo diventa illeggibile. Il movimento serve solo
  // a far vivere le pieghe; a raccontarle è la luce qui sotto.
  p.z += d * 0.050;
  p.x += d * 0.004 * p.x;
  p.y += d * 0.002;

  // scroll: la lastra si imbarca tenendo i bordi al loro posto
  float bow = cos(p.x * 1.5707963) * cos(p.y * 1.5707963);
  p.z += bow * uScroll * uDepth;

  vBend = bow * uScroll;
  vTextureCoord = aTextureCoord;
  vVertexPosition = p;

  gl_Position = uPMatrix * uMVMatrix * vec4(p, 1.0);
}
`;

export const posterFragmentShader = `
precision mediump float;

varying vec3 vVertexPosition;
varying vec2 vTextureCoord;
varying float vBend;
varying float vShade;
varying float vFold;

uniform sampler2D uTexture;
uniform mat4 uTextureMatrix;

uniform vec2  uMouse;
uniform float uHover;
uniform float uDrag;
uniform vec2  uDragDir;

uniform float uAmount;
uniform float uFlip;

void main() {
  vec2 uv = vTextureCoord;
  vec2 p = vVertexPosition.xy;

  // niente lente e niente strascico sulle uv: erano una distorsione
  // dell'immagine, non della carta, e si leggevano come un'interpolazione
  // appiccicata sopra. Il dito ora preme davvero il foglio (vedi il vertex).

  // scroll: la bombatura fa scorrere le righe centrali
  uv.y += vBend * 0.014 * uAmount * uFlip;

  uv = clamp(uv, 0.0, 1.0);
  vec4 color = texture2D(uTexture, (uTextureMatrix * vec4(uv, 0.0, 1.0)).xy);

  // la carta prende luce dove è girata verso la sorgente e si spegne dove
  // si allontana: è il contrasto fra le due facce della piega a renderla
  // carta invece che un'immagine storta
  float light = (vShade - 0.72) * 0.44;
  color.rgb *= 1.0 + clamp(light, -0.13, 0.13) * uAmount;

  // nelle pieghe strette la luce rimbalza meno: un filo di ombra di contatto
  color.rgb *= 1.0 - clamp(vFold * 0.022, 0.0, 0.032) * uAmount;

  gl_FragColor = color;
}
`;
