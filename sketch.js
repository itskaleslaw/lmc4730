const BLADE_DENSITY = 250;    // sq px per blade (lower = denser)
const WIND_STRENGTH = 25;     // max px the wind bends every blade
const WIND_SPEED    = 0.001;
const MOUSE_RADIUS  = 160;    // px — how far a mouse swipe affects grass
const MOUSE_PUSH    = 0.8;    // scales mouse velocity into blade sway
const SWAY_DECAY    = 0.90;
const VEL_CAP       = 40;     // clamp fast mouse flings
const GROUND_FRAC   = 0.17;   // horizon vertical position (0..1 from top)
const HORIZON_AMP   = 0.028;  // max rise of rolling hills above flat horizon, as fraction of height
const HORIZON_FREQ  = 0.0022; // noise frequency along x — lower = wider hills
const LAKE_EDGE_PAD = 1.15;   // max radial puff of the lake's noise shoreline (shared by draw + hit + blade exclusion)

// track name -> base filename (used for both audio and cover)
const TRACKS = {
  dullscythe: 'dullscythe',
  blossom:    'blossom',
  sky:        'look at the sky',
  alive:      'trying to feel alive',
  unfold:     'unfold',
  mirror:     'mirror',
  comforting: 'something comforting',
};

// per-track tint: color washes the canvas and a matching halo appears around the playing item
const TRACK_TINTS = {
  dullscythe: { color: '#bd8feb', alpha: 0.35 },  // moody purple
  blossom:    { color: '#f6b6d3', alpha: 0.30 },  // pink
  sky:        { color: '#a2d5f7', alpha: 0.35 },  // light blue
  alive:      { color: '#f4c48a', alpha: 0.35 },  // warm amber
  unfold:     { color: '#4a8fbd', alpha: 0.35 },  // calm blue
  mirror:     { color: '#c0ccd4', alpha: 0.40 },  // cool grey
  comforting: { color: '#d0e27e', alpha: 0.30 },  // green
};

const TINT_FADE   = 0.06;  // per-frame lerp toward target (higher = snappier)
const GLOW_INNER  = 0.85;  // fraction of hit radius where glow is strongest
const GLOW_OUTER  = 1.70;  // fraction of hit radius where glow fades out
const GLOW_PEAK_A = 0.45;  // peak alpha of the halo (multiplied by tintT)

// sky items use yFrac; ground items use depth. order back-to-front.
// layer: 'back' draws before the ground; 'ground' draws after ground but before blades; otherwise after blades.
const items = [
  { kind: 'sun',      xFrac: 0.47, yFrac: 0.15,        scale: 1.0, pushRadius: 0,   track: 'comforting', layer: 'back' },
  { kind: 'mountain', xFrac: 0.12, yFrac: GROUND_FRAC, scale: 1.0, pushRadius: 0,   track: 'alive', layer: 'back' },
  { kind: 'lake',     xFrac: 0.17, depth: 0.22,        scale: 1.0, rx: 220, ry: 50, pushRadius: 0, track: 'unfold', layer: 'ground' },
  { kind: 'cloud',    xFrac: 0.65, yFrac: 0.07,        scale: 1.3, pushRadius: 0,   track: 'sky' },
  { kind: 'blossom',  xFrac: 0.28, depth: 0.5,         scale: 1.0, pushRadius: 90,  track: 'blossom' },
  { kind: 'mirror',   xFrac: 0.85, depth: 0.30,        scale: 1.0, pushRadius: 45,  track: 'mirror' },
  { kind: 'scythe',   xFrac: 0.78, depth: 0.72,        scale: 1.0, pushRadius: 120, track: 'dullscythe' },
];

let blades = [];
const audioEls = {};
const covers = {};
let nowPlaying = null;
let tintT = 0;             // 0..1, lerped toward 1 when a track is playing
let currentTint = null;    // snapshot of the active TRACK_TINTS entry (persists during fade-out)

function setup() {
  createCanvas(windowWidth, windowHeight);
  for (const [name, file] of Object.entries(TRACKS)) {
    audioEls[name] = makeAudio(`audio/${file}.mp3`);
    covers[name]   = makeImage(`images/${file}.png`);
  }
  layoutItems();
  seedBlades();
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  layoutItems();
  seedBlades();
}

function makeAudio(src) {
  const a = new Audio(src);
  a.loop = true;
  a.preload = 'auto';
  return a;
}

function makeImage(src) {
  const img = new Image();
  img.src = src;
  return img;
}

// Only rises above the flat line, never dips — so mountain bases never float in sky.
function horizonAt(x) {
  const base = height * GROUND_FRAC;
  return base - noise(x * HORIZON_FREQ, 1000) * (height * HORIZON_AMP);
}

function layoutItems() {
  for (const it of items) {
    it.x = width * it.xFrac;
    if (it.yFrac !== undefined) {
      it.y = height * it.yFrac;
    } else {
      const h = horizonAt(it.x);
      it.y = h + it.depth * (height - h);
    }
  }
}

function insideLake(x, y) {
  for (const it of items) {
    if (it.kind !== 'lake') continue;
    const s = it.scale || 1;
    const dx = (x - it.x) / (it.rx * s * LAKE_EDGE_PAD);
    const dy = (y - it.y) / (it.ry * s * LAKE_EDGE_PAD);
    if (dx * dx + dy * dy < 1) return true;
  }
  return false;
}

function seedBlades() {
  blades = [];
  const flatHorizon = height * GROUND_FRAC;
  const count = Math.floor((width * (height - flatHorizon)) / BLADE_DENSITY);

  for (let i = 0; i < count; i++) {
    const x = random(-20, width + 20);
    const localHorizon = horizonAt(x);
    const localGroundH = height - localHorizon;
    const y = localHorizon + random(0, localGroundH + 20);
    if (insideLake(x, y)) continue;
    const depth = constrain((y - localHorizon) / localGroundH, 0, 1);
    blades.push({
      x,
      baseY: y,
      h: random(55, 115) * lerp(0.4, 1.5, depth),
      w: lerp(1.2, 3.2, depth),
      shade: random(-25, 25),
      depth,
      sway: 0,
      windScale: random(0.3, 1.6),
      wigglePhase: random(TWO_PI),
      wiggleAmp: random(3, 9)
    });
  }
  blades.sort((a, b) => a.baseY - b.baseY);
}

function draw() {
  updateTintState();
  drawSky();
  drawItems('back');
  drawGround();
  drawItems('ground');
  drawBlades();
  drawItems('front');
  drawTint();
  drawAlbumCover();
}

function updateTintState() {
  const target = nowPlaying ? 1 : 0;
  tintT += (target - tintT) * TINT_FADE;
  if (nowPlaying && TRACK_TINTS[nowPlaying]) currentTint = TRACK_TINTS[nowPlaying];
}

function drawTint() {
  if (!currentTint || tintT < 0.002) return;
  const ctx = drawingContext;
  ctx.save();
  // swap to 'soft-light' for gentler, 'color' for full hue replace
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = tintT * currentTint.alpha;
  ctx.fillStyle = currentTint.color;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function drawItemGlow(it) {
  if (!it.hit || !currentTint || tintT < 0.002) return;
  const ctx = drawingContext;
  const h = it.hit;
  const r = h.rx !== undefined ? Math.max(h.rx, h.ry) : h.r;
  const { r: cr, g: cg, b: cb } = hexToRgb(currentTint.color);
  const inner = GLOW_PEAK_A * tintT;
  const grad = ctx.createRadialGradient(h.cx, h.cy, r * GLOW_INNER, h.cx, h.cy, r * GLOW_OUTER);
  grad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${inner})`);
  grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(h.cx, h.cy, r * GLOW_OUTER, 0, TWO_PI);
  ctx.fill();
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function drawSky() {
  const flatHorizon = height * GROUND_FRAC;
  drawingContext.fillStyle = vgradient(0, flatHorizon, '#b5bfe1', '#fddeebf5');
  drawingContext.fillRect(0, 0, width, height);
}

function drawGround() {
  const ctx = drawingContext;
  const flatHorizon = height * GROUND_FRAC;
  ctx.fillStyle = vgradient(flatHorizon, height, '#71b471', '#9edb8a');

  ctx.beginPath();
  const step = 6;
  ctx.moveTo(0, horizonAt(0));
  for (let x = step; x <= width; x += step) ctx.lineTo(x, horizonAt(x));
  ctx.lineTo(width, horizonAt(width));
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();
}

function drawBlades() {
  const ctx = drawingContext;

  const globalWind = (noise(millis() * WIND_SPEED) - 0.5) * 2 * WIND_STRENGTH;
  const wiggleT = millis() * 0.003;

  const mouseVelX = constrain(mouseX - pmouseX, -VEL_CAP, VEL_CAP);
  const mRadSq = MOUSE_RADIUS * MOUSE_RADIUS;

  for (const b of blades) {
    const wind = globalWind * b.windScale + Math.sin(wiggleT + b.wigglePhase) * b.wiggleAmp;

    const mdx = b.x - mouseX;
    const mdy = b.baseY - mouseY;
    const mdSq = mdx * mdx + mdy * mdy;
    if (mdSq < mRadSq) {
      const falloff = 1 - Math.sqrt(mdSq) / MOUSE_RADIUS;
      b.sway += mouseVelX * falloff * MOUSE_PUSH * 0.2;
    }
    b.sway *= SWAY_DECAY;

    let itemPush = 0;
    for (const it of items) {
      const dx = b.x - it.x;
      const dy = b.baseY - it.y;
      const dSq = dx * dx + dy * dy;
      const r = it.pushRadius;
      if (dSq < r * r && dSq > 0.01) {
        const d = Math.sqrt(dSq);
        itemPush += (dx / d) * (r - d) * 0.35;
      }
    }

    const tipX = b.x + wind + b.sway + itemPush;
    const tipY = b.baseY - b.h;
    const midX = (b.x + tipX) * 0.5;
    const midY = b.baseY - b.h * 0.55;

    const r  = 112 + b.shade * 0.4 + b.depth * 30;
    const g  = 180 + b.shade + b.depth * 50;
    const bl = 107 + b.shade * 0.3 + b.depth * 20;

    ctx.fillStyle = `rgb(${r | 0}, ${g | 0}, ${bl | 0})`;
    ctx.beginPath();
    ctx.moveTo(b.x - b.w * 0.5, b.baseY);
    ctx.quadraticCurveTo(midX - b.w * 0.25, midY, tipX, tipY);
    ctx.quadraticCurveTo(midX + b.w * 0.25, midY, b.x + b.w * 0.5, b.baseY);
    ctx.closePath();
    ctx.fill();
  }
}

const drawers = {
  sun:      drawSun,
  mountain: drawMountain,
  lake:     drawLake,
  cloud:    drawCloud,
  blossom:  drawBlossom,
  mirror:   drawMirror,
  scythe:   drawScythe,
};

function drawItems(layer) {
  for (const it of items) {
    if ((it.layer || 'front') !== layer) continue;
    if (nowPlaying === it.track) drawItemGlow(it);
    drawers[it.kind](it);
  }
}

function drawSun(it) {
  const ctx = drawingContext;
  const s = it.scale || 1;
  const r = 70 * s;

  const outerR = r * 2.5;
  const halo = ctx.createRadialGradient(it.x, it.y, r * 0.75, it.x, it.y, outerR);
  halo.addColorStop(0, 'rgba(250, 221, 195, 0.40)');
  halo.addColorStop(1, 'rgba(250, 221, 195, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(it.x, it.y, outerR, 0, TWO_PI);
  ctx.fill();

  const disc = ctx.createRadialGradient(it.x, it.y - r * 0.2, r * 0.25, it.x, it.y, r);
  disc.addColorStop(0, '#f8f1cf');
  disc.addColorStop(1, '#f7d989');
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(it.x, it.y, r, 0, TWO_PI);
  ctx.fill();

  it.hit = { cx: it.x, cy: it.y, r: r * 1.15 };
}

function drawMountain(it) {
  const ctx = drawingContext;
  const horizonY = height * GROUND_FRAC;
  const s = it.scale || 1;

  // peakH = fraction of sky height; ox/w are px scaled by s
  const peaks = [
    { ox: -100, w: 380, peakH: 0.95, color: '#7887a5' },
    { ox:  150, w: 240, peakH: 0.58, color: '#8e99b4' },
  ];

  for (const p of peaks) {
    const h = horizonY * p.peakH;
    const halfW = p.w * s * 0.5;
    const cx = it.x + p.ox * s;
    const apexY = it.y - h;

    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.moveTo(cx - halfW, it.y);
    ctx.quadraticCurveTo(cx - halfW * 0.35, it.y - h * 0.75, cx, apexY);
    ctx.quadraticCurveTo(cx + halfW * 0.35, it.y - h * 0.75, cx + halfW, it.y);
    ctx.closePath();
    ctx.fill();

    const capH = h * 0.26;
    const capBaseY = apexY + capH;
    const capHalf = halfW * 0.26;
    ctx.fillStyle = '#eef2fb';
    ctx.beginPath();
    ctx.moveTo(cx - capHalf, capBaseY);
    ctx.quadraticCurveTo(cx - capHalf * 0.3, capBaseY + capH * 0.35, cx, capBaseY + capH * 0.5);
    ctx.quadraticCurveTo(cx + capHalf * 0.3, capBaseY + capH * 0.35, cx + capHalf, capBaseY);
    ctx.lineTo(cx, apexY);
    ctx.closePath();
    ctx.fill();
  }

  it.hit = { cx: it.x, cy: it.y - horizonY * 0.45, r: 320 * s };
}

function drawLake(it) {
  const ctx = drawingContext;
  const s = it.scale || 1;
  const rx = it.rx * s;
  const ry = it.ry * s;

  ctx.fillStyle = vgradient(it.y - ry, it.y + ry, '#5997c3', '#98c3de');

  // organic shoreline: ring of points around an ellipse, each radius perturbed by noise
  const steps = 48;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * TWO_PI;
    const r = 0.85 + noise(Math.cos(a) * 1.5 + 10, Math.sin(a) * 1.5 + 10) * 0.3;
    const px = it.x + Math.cos(a) * rx * r;
    const py = it.y + Math.sin(a) * ry * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();

  it.hit = { cx: it.x, cy: it.y, rx: rx * LAKE_EDGE_PAD, ry: ry * LAKE_EDGE_PAD };
}

function drawCloud(it) {
  const ctx = drawingContext;
  const s = it.scale || 1;

  const puffs = [
    { ox: -55, oy:  5,  r: 30 },
    { ox: -25, oy: -14, r: 40 },
    { ox:  12, oy: -16, r: 42 },
    { ox:  45, oy:  0,  r: 34 },
    { ox:  10, oy:  18, r: 28 },
    { ox: -20, oy:  16, r: 26 },
  ];

  ctx.fillStyle = '#ffffff';
  for (const p of puffs) {
    ctx.beginPath();
    ctx.arc(it.x + p.ox * s, it.y + p.oy * s, p.r * s, 0, TWO_PI);
    ctx.fill();
  }

  it.hit = { cx: it.x, cy: it.y, r: 75 * s };
}

function drawBlossom(it) {
  const ctx = drawingContext;
  const s = depthScale(it);

  const stemBase = { x: it.x, y: it.y };
  const center   = { x: it.x - 6 * s, y: it.y - 70 * s };

  ctx.lineCap = 'round';
  ctx.strokeStyle = '#4a9238';
  ctx.lineWidth = 4 * s;
  ctx.beginPath();
  ctx.moveTo(stemBase.x, stemBase.y);
  ctx.quadraticCurveTo(stemBase.x + 10 * s, (stemBase.y + center.y) * 0.5, center.x, center.y);
  ctx.stroke();

  const petalCount = 5;
  const petalLen = 26 * s;
  const petalWid = 15 * s;
  ctx.fillStyle = '#df93b6';
  for (let i = 0; i < petalCount; i++) {
    const a = (TWO_PI / petalCount) * i - PI / 2;
    const px = center.x + Math.cos(a) * petalLen * 0.5;
    const py = center.y + Math.sin(a) * petalLen * 0.5;
    ctx.beginPath();
    ctx.ellipse(px, py, petalLen * 0.5, petalWid * 0.5, a, 0, TWO_PI);
    ctx.fill();
  }

  ctx.fillStyle = '#e4b638';
  ctx.beginPath();
  ctx.arc(center.x, center.y, 9 * s, 0, TWO_PI);
  ctx.fill();

  it.hit = { cx: center.x, cy: center.y, r: petalLen * 1.2 };
}

function drawMirror(it) {
  const ctx = drawingContext;
  const s = depthScale(it);

  const bodyW  = 90 * s;
  const bodyH  = 130 * s;
  const frameT = 7 * s;
  const standH = 36 * s;
  const bottomY = it.y - standH;
  const centerY = bottomY - bodyH * 0.5;
  const innerRx = bodyW * 0.5 - frameT;
  const innerRy = bodyH * 0.5 - frameT;

  ctx.strokeStyle = '#5a4a38';
  ctx.lineCap = 'round';
  ctx.lineWidth = 4 * s;
  strokeLine({ x: it.x, y: it.y }, { x: it.x, y: bottomY });
  ctx.fillStyle = '#5a4a38';
  ctx.beginPath();
  ctx.ellipse(it.x, it.y, 14 * s, 4 * s, 0, 0, TWO_PI);
  ctx.fill();

  ctx.fillStyle = '#9ec3d8';
  ctx.beginPath();
  ctx.ellipse(it.x, centerY, bodyW * 0.5, bodyH * 0.5, 0, 0, TWO_PI);
  ctx.fill();

  ctx.fillStyle = vgradient(centerY - innerRy, centerY + innerRy, '#e2f0f8', '#bedae8');
  ctx.beginPath();
  ctx.ellipse(it.x, centerY, innerRx, innerRy, 0, 0, TWO_PI);
  ctx.fill();

  // pupil tracks cursor; clamped inside the inner ellipse, pinned to its edge when far
  const FOLLOW = 0.3;   // tracking strength
  const MAX_OFF = 0.55; // max fraction of inner radius
  let offX = (mouseX - it.x) * FOLLOW;
  let offY = (mouseY - centerY) * FOLLOW;
  const edge = Math.sqrt((offX / (innerRx * MAX_OFF)) ** 2 + (offY / (innerRy * MAX_OFF)) ** 2);
  if (edge > 1) { offX /= edge; offY /= edge; }
  const px = it.x + offX;
  const py = centerY + offY;

  const pupilR = 6 * s;
  ctx.fillStyle = '#ecf5fb';
  ctx.beginPath();
  ctx.arc(px, py, pupilR, 0, TWO_PI);
  ctx.fill();

  it.hit = { cx: it.x, cy: centerY, rx: bodyW * 0.55, ry: bodyH * 0.55 };
}

function drawScythe(it) {
  const ctx = drawingContext;
  const s = depthScale(it);

  const butt      = { x: it.x + 90 * s,  y: it.y + 70 * s  };
  const neck      = { x: it.x - 40 * s,  y: it.y - 110 * s };
  const bladeCtrl = { x: it.x - 150 * s, y: it.y - 130 * s };
  const bladeTip  = { x: it.x - 170 * s, y: it.y - 40 * s  };

  ctx.lineCap = 'round';
  ctx.strokeStyle = '#7a5230';

  ctx.lineWidth = 9 * s;
  strokeLine(butt, neck);

  const [perpX, perpY] = perpendicular(butt, neck);
  const midX = (butt.x + neck.x) * 0.5;
  const midY = (butt.y + neck.y) * 0.5;
  ctx.lineWidth = 6 * s;
  strokeLine({ x: midX, y: midY }, { x: midX + perpX * 22 * s, y: midY + perpY * 22 * s });

  const baseW = 22 * s;
  const [bpx, bpy] = perpendicular(neck, bladeTip);
  const outerBase = { x: neck.x + bpx * baseW * 0.5, y: neck.y + bpy * baseW * 0.5 };
  const innerBase = { x: neck.x - bpx * baseW * 0.5, y: neck.y - bpy * baseW * 0.5 };
  const outerCtrl = { x: bladeCtrl.x + bpx * 14 * s, y: bladeCtrl.y + bpy * 14 * s };
  const innerCtrl = { x: bladeCtrl.x - bpx * 2 * s,  y: bladeCtrl.y - bpy * 2 * s };

  ctx.fillStyle = '#b8c0c8';
  ctx.beginPath();
  ctx.moveTo(outerBase.x, outerBase.y);
  ctx.quadraticCurveTo(outerCtrl.x, outerCtrl.y, bladeTip.x, bladeTip.y);
  ctx.quadraticCurveTo(innerCtrl.x, innerCtrl.y, innerBase.x, innerBase.y);
  ctx.closePath();
  ctx.fill();

  it.hit = {
    cx: (butt.x + bladeTip.x) * 0.5,
    cy: (butt.y + bladeTip.y) * 0.5,
    r: 130 * s,
  };
}

function drawAlbumCover() {
  if (!nowPlaying) return;
  const img = covers[nowPlaying];
  if (!img || !img.complete) return;
  const size = min(width, height) * 0.40;
  drawingContext.drawImage(img, 24, 24, size, size);
}

function strokeLine(a, b) {
  const ctx = drawingContext;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

// closer to viewer = bigger
function depthScale(it) {
  return it.scale * lerp(0.7, 1.3, it.depth);
}

function vgradient(y0, y1, c0, c1) {
  const g = drawingContext.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, c0);
  g.addColorStop(1, c1);
  return g;
}

function perpendicular(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  return [-dy / len, dx / len];
}

// supports ellipse hits ({cx, cy, rx, ry}) and circle hits ({cx, cy, r})
function hitTest(hit, x, y) {
  if (!hit) return false;
  if (hit.rx !== undefined) {
    return ((x - hit.cx) / hit.rx) ** 2 + ((y - hit.cy) / hit.ry) ** 2 < 1;
  }
  return (x - hit.cx) ** 2 + (y - hit.cy) ** 2 < hit.r * hit.r;
}

function mousePressed() {
  // front-to-back so the topmost item wins when hit zones overlap
  for (let i = items.length - 1; i >= 0; i--) {
    if (hitTest(items[i].hit, mouseX, mouseY)) {
      toggleTrack(items[i].track);
      return;
    }
  }
}

function toggleTrack(name) {
  for (const k in audioEls) {
    if (k !== name) {
      audioEls[k].pause();
      audioEls[k].currentTime = 0;
    }
  }
  const a = audioEls[name];
  if (!a) return;
  if (nowPlaying === name) {
    a.pause();
    a.currentTime = 0;
    nowPlaying = null;
  } else {
    // switching tracks: drop tint to 0 so the new color fades in cleanly
    if (nowPlaying !== null) tintT = 0;
    a.play();
    nowPlaying = name;
  }
}
