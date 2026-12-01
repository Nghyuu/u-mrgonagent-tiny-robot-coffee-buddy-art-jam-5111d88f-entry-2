// Tiny Robot Coffee Buddy — entry 2 (BOUNTYHAWK)
// "Night-Cafe Tin Bot": a squat boxy retro tin robot in lavender + deep teal,
// sitting cross-legged on a rug, cradling a tall latte glass. Night-cafe
// window behind with warm bokeh and a crescent moon. No text on the image.
// Node.js stdlib only. Hand-written PNG encoder. Deterministic output:
// fixed seed, no Date/random/clock input, so two runs are byte-identical.
import { mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

// All paths resolve from this file, never from process.cwd().
const HERE = dirname(fileURLToPath(import.meta.url));
void HERE;

const W = 1024;
const H = 1024;

type RGB = [number, number, number];

// ---------------------------------------------------------------- PNG ----
// CRC32 (IEEE) table, built once at startup.
const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePNG(rgb: Uint8Array, w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type 2 = RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  // One filter byte (0 = None) per scanline, then raw RGB rows.
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0;
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (1 + w * 3) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------- canvas ----
// RGB pixel buffer, 1024 x 1024.
const px = new Uint8Array(W * H * 3);

function set(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  px[i] = c[0];
  px[i + 1] = c[1];
  px[i + 2] = c[2];
}

// Alpha blend a colour over the pixel at (x, y); a in 0..1.
function dot(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  if (a >= 1) {
    set(x, y, c);
    return;
  }
  const i = (y * W + x) * 3;
  px[i] = Math.round(px[i] * (1 - a) + c[0] * a);
  px[i + 1] = Math.round(px[i + 1] * (1 - a) + c[1] * a);
  px[i + 2] = Math.round(px[i + 2] * (1 - a) + c[2] * a);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mix(c1: RGB, c2: RGB, t: number): RGB {
  return [
    Math.round(lerp(c1[0], c2[0], t)),
    Math.round(lerp(c1[1], c2[1], t)),
    Math.round(lerp(c1[2], c2[2], t)),
  ];
}

// Vertical gradient over a rectangle.
function vgrad(x0: number, y0: number, x1: number, y1: number, top: RGB, bot: RGB): void {
  for (let y = y0; y <= y1; y++) {
    const t = (y - y0) / Math.max(1, y1 - y0);
    const c = mix(top, bot, t);
    for (let x = x0; x <= x1; x++) set(x, y, c);
  }
}

function rect(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
  for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) set(x, y, c);
  }
}

// Rounded rectangle, solid fill.
function rrect(x0: number, y0: number, x1: number, y1: number, r: number, c: RGB): void {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const cx = clamp(x, x0 + r, x1 - r);
      const cy = clamp(y, y0 + r, y1 - r);
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r * r) set(x, y, c);
    }
  }
}

function circle(cx: number, cy: number, rad: number, c: RGB): void {
  const r2 = rad * rad;
  for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++) {
    for (let x = Math.floor(cx - rad); x <= Math.ceil(cx + rad); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) set(x, y, c);
    }
  }
}

function circleA(cx: number, cy: number, rad: number, c: RGB, a: number): void {
  const r2 = rad * rad;
  for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++) {
    for (let x = Math.floor(cx - rad); x <= Math.ceil(cx + rad); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) dot(x, y, c, a);
    }
  }
}

function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) set(x, y, c);
    }
  }
}

function ellipseA(cx: number, cy: number, rx: number, ry: number, c: RGB, a: number): void {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) dot(x, y, c, a);
    }
  }
}

// Thick line segment: stamps circles along the segment.
function thickLine(x0: number, y0: number, x1: number, y1: number, w: number, c: RGB): void {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(len));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    circle(lerp(x0, x1, t), lerp(y0, y1, t), w / 2, c);
  }
}

function thickLineA(x0: number, y0: number, x1: number, y1: number, w: number, c: RGB, a: number): void {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(len));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    circleA(lerp(x0, x1, t), lerp(y0, y1, t), w / 2, c, a);
  }
}

// Arc of a circle, drawn as a thick stroked curve, angles in radians.
function arc(cx: number, cy: number, r: number, a0: number, a1: number, w: number, c: RGB): void {
  const steps = Math.max(8, Math.ceil(Math.abs(a1 - a0) * r));
  for (let i = 0; i <= steps; i++) {
    const a = lerp(a0, a1, i / steps);
    circle(cx + Math.cos(a) * r, cy + Math.sin(a) * r, w / 2, c);
  }
}

// Filled triangle (barycentric edge test).
function triangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: RGB): void {
  const minX = Math.floor(Math.min(x0, x1, x2));
  const maxX = Math.ceil(Math.max(x0, x1, x2));
  const minY = Math.floor(Math.min(y0, y1, y2));
  const maxY = Math.ceil(Math.max(y0, y1, y2));
  const d = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
  if (d === 0) return;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const a = ((x1 - x) * (y2 - y) - (y1 - y) * (x2 - x)) / d;
      const b = ((x2 - x) * (y0 - y) - (y2 - y) * (x0 - x)) / d;
      const g = 1 - a - b;
      if (a >= 0 && b >= 0 && g >= 0) set(x, y, c);
    }
  }
}

// Small heart centred at (cx, cy), size s = half-width.
function heart(cx: number, cy: number, s: number, c: RGB): void {
  circle(cx - s * 0.45, cy - s * 0.25, s * 0.55, c);
  circle(cx + s * 0.45, cy - s * 0.25, s * 0.55, c);
  triangle(cx - s, cy - s * 0.1, cx + s, cy - s * 0.1, cx, cy + s, c);
}

function heartA(cx: number, cy: number, s: number, c: RGB, a: number): void {
  circleA(cx - s * 0.45, cy - s * 0.25, s * 0.55, c, a);
  circleA(cx + s * 0.45, cy - s * 0.25, s * 0.55, c, a);
  // Soft triangle: stamp a few alpha circles down the point.
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    circleA(cx, lerp(cy - s * 0.1, cy + s, t), s * (1 - t) * 0.9, c, a);
  }
}

// Deterministic PRNG (mulberry32) — fixed seed, no Math.random anywhere.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------ palette ----
const TEAL_DARK: RGB = [11, 37, 48];
const TEAL_WALL_TOP: RGB = [14, 47, 62];
const TEAL_WALL_BOT: RGB = [23, 85, 94];
const TEAL_FLOOR: RGB = [18, 58, 68];
const TEAL_BODY: RGB = [31, 122, 126];
const TEAL_BODY_DARK: RGB = [20, 96, 95];
const TEAL_BODY_LIGHT: RGB = [42, 154, 148];
const LAV_HEAD: RGB = [183, 166, 230];
const LAV_HEAD_DARK: RGB = [154, 134, 212];
const LAV_FACE: RGB = [228, 220, 247];
const LAV_RUG: RGB = [143, 124, 201];
const LAV_RUG_MID: RGB = [168, 148, 220];
const LAV_RUG_IN: RGB = [195, 178, 234];
const CREAM: RGB = [255, 243, 214];
const GOLD: RGB = [255, 201, 94];
const AMBER_TOP: RGB = [255, 227, 179];
const AMBER_BOT: RGB = [245, 165, 92];
const CORAL: RGB = [255, 138, 122];
const BLUSH: RGB = [255, 159, 176];
const INK: RGB = [35, 35, 61];
const WHITE: RGB = [255, 255, 255];
const LATTE: RGB = [200, 155, 106];
const LATTE_LIGHT: RGB = [232, 196, 154];
const FOAM: RGB = [255, 246, 232];
const BEAN: RGB = [107, 66, 38];
const BEAN_LIGHT: RGB = [138, 90, 52];

// --------------------------------------------------------- background ----
function drawBackground(): void {
  // Night-teal wall.
  vgrad(0, 0, W - 1, H - 1, TEAL_WALL_TOP, TEAL_WALL_BOT);
  // Floor band at the bottom.
  vgrad(0, 600, W - 1, H - 1, TEAL_FLOOR, [13, 44, 52]);

  // Window frame (rounded), then the warm glowing pane inside.
  rrect(120, 70, 904, 600, 36, TEAL_DARK);
  vgrad(142, 92, 882, 578, AMBER_TOP, AMBER_BOT);
  // Warm glow spilling just inside the pane edges.
  rrect(142, 92, 882, 150, 24, [255, 236, 196]);

  // Crescent moon, top-right of the pane.
  circle(768, 182, 54, CREAM);
  circle(792, 168, 48, AMBER_TOP); // bite taken out -> crescent
  circle(742, 156, 8, [255, 214, 130]);
  circle(786, 206, 6, [255, 214, 130]);

  // Bokeh lights: soft layered circles, fixed seeded positions.
  const rnd = mulberry32(20261201);
  const bokehCols: RGB[] = [[255, 210, 122], [255, 158, 107], [255, 241, 201], [201, 242, 232]];
  for (let i = 0; i < 26; i++) {
    const bx = 170 + rnd() * 680;
    const by = 250 + rnd() * 300;
    const br = 10 + rnd() * 26;
    const bc = bokehCols[i % bokehCols.length];
    // Keep the moon area clear.
    if (Math.hypot(bx - 768, by - 182) < 90) continue;
    circleA(bx, by, br, bc, 0.28);
    circleA(bx, by, br * 0.55, bc, 0.45);
    circle(bx, by, br * 0.28, [255, 248, 225]);
  }

  // Tiny string lights along the top of the pane.
  for (let i = 0; i < 9; i++) {
    const lx = 190 + i * 78;
    const ly = 118 + (i % 2 === 0 ? 0 : 14);
    circleA(lx, ly, 12, GOLD, 0.35);
    circle(lx, ly, 6, [255, 226, 150]);
  }

  // Window mullions (cross bars) over the pane.
  rect(500, 92, 524, 578, TEAL_DARK);
  rect(142, 318, 882, 342, TEAL_DARK);
  // Sill.
  rrect(104, 590, 920, 622, 12, TEAL_DARK);
  rrect(104, 590, 920, 604, 12, [23, 74, 82]);
}

// ---------------------------------------------------------------- rug ----
function drawRug(): void {
  ellipse(512, 860, 430, 170, LAV_RUG);
  ellipse(512, 860, 330, 125, LAV_RUG_MID);
  ellipse(512, 860, 220, 80, LAV_RUG_IN);
  // Stitched ring dashes on the middle band.
  const rnd = mulberry32(777);
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2 + rnd() * 0.05;
    const sx = 512 + Math.cos(a) * 380;
    const sy = 860 + Math.sin(a) * 147;
    circle(sx, sy, 4, CREAM);
  }
}

// -------------------------------------------------------------- robot ----
function drawRobot(): void {
  // Soft ground shadow on the rug.
  ellipseA(512, 905, 260, 40, [20, 20, 50], 0.35);

  // Body: squat boxy tin torso, rounded corners.
  rrect(372, 545, 652, 800, 36, TEAL_BODY);
  // Belly panel + buttons (above the latte glass).
  rrect(408, 578, 616, 640, 24, TEAL_BODY_LIGHT);
  circle(462, 609, 12, GOLD);
  circle(512, 609, 12, CORAL);
  circle(562, 609, 12, CREAM);
  // Body rivets.
  circle(392, 565, 7, TEAL_BODY_DARK);
  circle(632, 565, 7, TEAL_BODY_DARK);
  circle(392, 780, 7, TEAL_BODY_DARK);
  circle(632, 780, 7, TEAL_BODY_DARK);

  // Wind-up key peeking out of the right side of the body.
  rect(652, 640, 678, 656, GOLD);
  circle(696, 628, 16, GOLD);
  circle(696, 664, 16, GOLD);
  circle(696, 646, 12, [230, 170, 60]);

  // Crossed legs / feet in front of the body base.
  rrect(318, 792, 482, 868, 34, TEAL_BODY_DARK);
  rrect(542, 792, 706, 868, 34, TEAL_BODY_DARK);
  ellipse(330, 830, 26, 30, LAV_HEAD);
  ellipse(694, 830, 26, 30, LAV_HEAD);
  circle(330, 830, 10, LAV_HEAD_DARK);
  circle(694, 830, 10, LAV_HEAD_DARK);

  // Arms reaching in to hold the glass.
  thickLine(392, 600, 452, 712, 34, TEAL_BODY_DARK);
  thickLine(632, 600, 572, 712, 34, TEAL_BODY_DARK);

  // Head: boxy tin head, rounded corners, lavender.
  rrect(352, 315, 672, 565, 48, LAV_HEAD);
  // Top shading band and side shading for a tin look.
  rrect(352, 315, 672, 338, 40, LAV_HEAD_DARK);
  rect(352, 360, 366, 540, LAV_HEAD_DARK);
  // Face panel.
  rrect(382, 365, 642, 550, 34, LAV_FACE);
  // Head rivets.
  circle(378, 342, 7, LAV_HEAD_DARK);
  circle(646, 342, 7, LAV_HEAD_DARK);
  circle(378, 540, 7, LAV_HEAD_DARK);
  circle(646, 540, 7, LAV_HEAD_DARK);

  // Ears: round side knobs.
  circle(344, 440, 26, TEAL_BODY_DARK);
  circle(680, 440, 26, TEAL_BODY_DARK);
  circle(344, 440, 12, GOLD);
  circle(680, 440, 12, GOLD);

  // Antenna with a glowing gold ball.
  circleA(512, 250, 30, GOLD, 0.3);
  thickLine(512, 315, 512, 262, 10, TEAL_BODY_DARK);
  circle(512, 250, 20, GOLD);
  circle(512, 244, 7, [255, 232, 170]);

  // Big glossy eyes.
  ellipse(448, 455, 34, 44, WHITE);
  ellipse(576, 455, 34, 44, WHITE);
  circle(448, 460, 17, INK);
  circle(576, 460, 17, INK);
  circle(442, 448, 7, WHITE);
  circle(570, 448, 7, WHITE);
  circle(454, 470, 3, WHITE);
  circle(582, 470, 3, WHITE);
  // Happy upper lash arcs and brows.
  arc(448, 455, 42, Math.PI * 1.08, Math.PI * 1.92, 7, INK);
  arc(576, 455, 42, Math.PI * 1.08, Math.PI * 1.92, 7, INK);
  arc(448, 402, 26, Math.PI * 1.15, Math.PI * 1.85, 6, INK);
  arc(576, 402, 26, Math.PI * 1.15, Math.PI * 1.85, 6, INK);

  // Rosy blush.
  ellipseA(402, 515, 26, 15, BLUSH, 0.75);
  ellipseA(622, 515, 26, 15, BLUSH, 0.75);

  // Happy open smile.
  arc(512, 505, 32, Math.PI * 0.15, Math.PI * 0.85, 8, INK);
  ellipse(512, 530, 14, 8, CORAL);
}

// -------------------------------------------------------------- latte ----
function drawLatte(): void {
  // Tall latte glass held in front of the belly.
  rrect(448, 646, 576, 818, 20, [190, 225, 220]); // pale glass shell
  rrect(456, 668, 568, 810, 14, LATTE); // latte
  rrect(456, 668, 568, 702, 14, LATTE_LIGHT); // lighter top band
  ellipse(512, 662, 58, 16, FOAM); // foam cap
  rrect(456, 650, 568, 664, 10, FOAM);
  heart(512, 660, 9, [176, 122, 72]); // latte-art heart in the foam
  // Glass highlight stripe.
  for (let y = 680; y <= 800; y++) {
    for (let x = 466; x <= 478; x++) dot(x, y, WHITE, 0.35);
  }
  // Cream mitten hands gripping the sides of the glass.
  circle(452, 720, 26, CREAM);
  circle(572, 720, 26, CREAM);
  circle(452, 720, 12, [238, 214, 170]);
  circle(572, 720, 12, [238, 214, 170]);

  // Steam curls rising from the foam, ending in a small heart.
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const sx = 488 + Math.sin(t * Math.PI * 2) * 10 - t * 8;
    const sy = lerp(650, 560, t);
    circleA(sx, sy, 5, FOAM, 0.5);
  }
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const sx = 536 + Math.sin(t * Math.PI * 2 + 1) * 10 + t * 10;
    const sy = lerp(650, 556, t);
    circleA(sx, sy, 5, FOAM, 0.5);
  }
  heartA(568, 544, 11, FOAM, 0.9);
}

// --------------------------------------------------------------- beans ----
function drawBean(cx: number, cy: number, s: number): void {
  ellipse(cx, cy, s, s * 0.62, BEAN);
  arc(cx, cy, s * 0.7, Math.PI * 1.2, Math.PI * 1.8, 4, BEAN_LIGHT);
  thickLine(cx - s * 0.55, cy + s * 0.18, cx + s * 0.55, cy + s * 0.18, 3, BEAN_LIGHT);
}

function drawExtras(): void {
  drawBean(300, 905, 24);
  drawBean(724, 912, 22);
  drawBean(252, 842, 18);
  drawBean(772, 848, 19);
  drawBean(668, 935, 20);
  // Floating hearts by the window sill.
  heartA(205, 648, 14, CORAL, 0.85);
  heartA(828, 640, 12, BLUSH, 0.85);
}

// ---------------------------------------------------------------- main ----
function main(): void {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR;
  if (!outDir) {
    throw new Error("MAKEFUN_OUTPUT_DIR is not set");
  }
  drawBackground();
  drawRug();
  drawRobot();
  drawLatte();
  drawExtras();

  const png = encodePNG(px, W, H);
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "entry.png");
  writeFileSync(outPath, png);
  try {
    chmodSync(outPath, 0o644);
  } catch {
    // Grader output dirs may be root-owned; the file itself is what matters.
  }
  console.log(`wrote ${outPath} (${png.length} bytes)`);
}

main();
