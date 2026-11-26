// Assemblaggio dello shader. L'ORDINE conta: ogni blocco puo' usare solo
// quello che e' stato dichiarato prima di lui.
import { HEADER, UTILS, MAP, RENDER, MAIN, VERT } from "./core.js";
import { PROFILE } from "../sdf/profile.js";
import { VOLUME } from "../sdf/volume.js";
import { CRUST } from "../sdf/crust.js";
import { STAGE } from "./stage.js";
import { POST } from "./post.js";

export const fragmentShader = [
  HEADER, // uniform e costanti
  UTILS, // hash, noise, fbm, primitive sdf
  PROFILE, // sdMarkFlat
  VOLUME, // sdMarkVolume
  CRUST, // crustDisplace, sculptField
  MAP, // mapSolid, calcNormal, softShadow, calcAO
  STAGE, // KEY_DIR, surfaceColor
  RENDER, // march, renderSolid, renderScene
  POST, // postProcess
  MAIN, // main()
].join("\n");

export const vertexShader = VERT;
