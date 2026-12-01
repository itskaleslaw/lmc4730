const BLADE_DENSITY = 250;    // sq px per blade (lower = denser)
const WIND_STRENGTH = 25;     // max px the wind bends every blade
const WIND_SPEED    = 0.001;
const MOUSE_RADIUS  = 160;    // px — how far a mouse swipe affects grass
const MOUSE_PUSH    = 0.8;    // scales mouse velocity into blade sway
const SWAY_DECAY    = 0.90;
const VEL_CAP       = 40;     // clamp fast mouse flings
const GROUND_FRAC   = 0.17;   // horizon vertical position (0..1 from top)

// clouds use yFrac (sky); ground items use depth. order back-to-front.
const items = [
  { kind: 'cloud',   xFrac: 0.65, yFrac: 0.07, scale: 1.3, pushRadius: 0,   track: 'sky' },
  { kind: 'blossom', xFrac: 0.28, depth: 0.5,  scale: 1.0, pushRadius: 90,  track: 'blossom' },
  { kind: 'scythe',  xFrac: 0.78, depth: 0.72, scale: 1.0, pushRadius: 120, track: 'dullscythe' },
];

let blades = [];
const audioEls = {};
const covers = {};
let nowPlaying = null;

function setup() {
  createCanvas(windowWidth, windowHeight);
  audioEls.dullscythe = makeAudio('audio/dullscythe.mp3');
  audioEls.blossom    = makeAudio('audio/blossom.mp3');
  audioEls.sky        = makeAudio('audio/look at the sky.mp3');
  covers.dullscythe   = makeImage('images/dullscythe.png');
  covers.blossom      = makeImage('images/blossom.png');
  covers.sky          = makeImage('images/look at the sky.png');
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

function layoutItems() {
  const horizonY = height * GROUND_FRAC;
  const groundH  = height - horizonY;
  for (const it of items) {
    it.x = width * it.xFrac;
    it.y = it.yFrac !== undefined
      ? height * it.yFrac
      : horizonY + it.depth * groundH;
  }
}

function seedBlades() {
  blades = [];
  const horizonY = height * GROUND_FRAC;
  const groundH  = height - horizonY;
  const count = Math.floor((width * groundH) / BLADE_DENSITY);

  for (let i = 0; i < count; i++) {
    const y = horizonY + random(0, groundH + 20);
    const depth = constrain((y - horizonY) / groundH, 0, 1);
    blades.push({
      x: random(-20, width + 20),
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
  drawBackdrop();
  drawBlades();
  drawItems();
  drawAlbumCover();
}

function drawBackdrop() {
  const ctx = drawingContext;
  const horizonY = height * GROUND_FRAC;

  const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
  sky.addColorStop(0, '#b5d4e1');
  sky.addColorStop(1, '#f8e9bc');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, horizonY);

  const ground = ctx.createLinearGradient(0, horizonY, 0, height);
  ground.addColorStop(0, '#4b9a4b');
  ground.addColorStop(1, '#7ad166');
  ctx.fillStyle = ground;
  ctx.fillRect(0, horizonY, width, height - horizonY);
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

    const r  = 85 + b.shade * 0.4 + b.depth * 30;
    const g  = 165 + b.shade + b.depth * 60;
    const bl = 85 + b.shade * 0.3 + b.depth * 20;

    ctx.fillStyle = `rgb(${r | 0}, ${g | 0}, ${bl | 0})`;
    ctx.beginPath();
    ctx.moveTo(b.x - b.w * 0.5, b.baseY);
    ctx.quadraticCurveTo(midX - b.w * 0.25, midY, tipX, tipY);
    ctx.quadraticCurveTo(midX + b.w * 0.25, midY, b.x + b.w * 0.5, b.baseY);
    ctx.closePath();
    ctx.fill();
  }
}

function drawItems() {
  for (const it of items) {
    if (it.kind === 'scythe') drawScythe(it);
    else if (it.kind === 'blossom') drawBlossom(it);
    else if (it.kind === 'cloud') drawCloud(it);
  }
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
  const s = it.scale * lerp(0.7, 1.3, it.depth);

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
  ctx.fillStyle = '#f09ec4';
  for (let i = 0; i < petalCount; i++) {
    const a = (TWO_PI / petalCount) * i - PI / 2;
    const px = center.x + Math.cos(a) * petalLen * 0.5;
    const py = center.y + Math.sin(a) * petalLen * 0.5;
    ctx.beginPath();
    ctx.ellipse(px, py, petalLen * 0.5, petalWid * 0.5, a, 0, TWO_PI);
    ctx.fill();
  }

  ctx.fillStyle = '#f5c43c';
  ctx.beginPath();
  ctx.arc(center.x, center.y, 9 * s, 0, TWO_PI);
  ctx.fill();

  it.hit = { cx: center.x, cy: center.y, r: petalLen * 1.2 };
}

function drawScythe(it) {
  const ctx = drawingContext;
  const s = it.scale * lerp(0.7, 1.3, it.depth);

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
  const size = min(width, height) * 0.14;
  drawingContext.drawImage(img, 24, 24, size, size);
}

function strokeLine(a, b) {
  const ctx = drawingContext;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

function perpendicular(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  return [-dy / len, dx / len];
}

function mousePressed() {
  for (const it of items) {
    if (!it.hit) continue;
    const dx = mouseX - it.hit.cx;
    const dy = mouseY - it.hit.cy;
    if (dx * dx + dy * dy < it.hit.r * it.hit.r) {
      toggleTrack(it.track);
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
    a.play();
    nowPlaying = name;
  }
}
