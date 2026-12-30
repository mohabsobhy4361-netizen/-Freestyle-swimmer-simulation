'use strict';

/* =====================================================
   1) الإعدادات: غيّر الأرقام دي وشوف النتيجة
   ===================================================== */
const CONFIG = {
  cycleTime: 1.7,    // ثواني: لفة دراع كاملة 360 درجة
  swimSpeed: 1.1,    // متر في الثانية
  kicksPerArm: 3,    // ضربات كل رجل في لفة الدراع
  timeStep: 1 / 60,  // خطوة الفيزياء
  columnWidth: 6,    // عرض عمود المايه بالبكسل
};

// توقيت النَّفَس جوه الكاتش (0 = دخول الإيد ، 0.5 = الكاتش اللي بعده)
const BREATH = { start: 0.08, full: 0.17, back: 0.31, end: 0.41 };

const SPINE_Y = -0.09; // الجسم تحت سطح المايه بشوية (بالمتر)
const TAU = Math.PI * 2;

// كل لون: [فاتح ، أساسي ، ضل]
const COLORS = {
  skin: ['#fff0da', '#eac59c', '#b58361'],
  farSkin: ['#d5bea4', '#b09073', '#765844'],
  suit: ['#4d7fd6', '#1d3f86', '#0b1c42'],
  farSuit: ['#355c9f', '#162f66', '#08132e'],
};

/* =====================================================
   2) العناصر والمتغيرات
   ===================================================== */
const $ = (selector) => document.querySelector(selector);

const canvas = $('#scene');
const ctx = canvas.getContext('2d');

// طبقتين مخفيين: الأولى للسبّاح ، والتانية نسخة زرقا للجزء اللي تحت المايه
const bodyLayer = document.createElement('canvas');
const bodyCtx = bodyLayer.getContext('2d');
const wetLayer = document.createElement('canvas');
const wetCtx = wetLayer.getContext('2d');

const ui = {
  stroke: $('#strokeText'),
  breath: $('#breathText'),
  breathTime: $('#breathTime'),
  zone: $('#breathZone'),
  playhead: $('#playhead'),
  pause: $('#pauseButton'),
  speed: $('#speedRange'),
};

const state = { time: 0, cycle: 0, distance: 0, speed: 0.8, paused: false };

let width, height, pixelRatio;
let meter;      // المتر الواحد = كام بكسل
let waterLine;  // مكان سطح المايه (نص المشهد)
let waves, waveSpeeds;
let drops = [];
let bubbles = [];
let wasAbove = {}; // هل الإيد/الرجل كانت فوق المايه؟

/* =====================================================
   3) دوال مساعدة
   ===================================================== */
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (a, b, amount) => a + (b - a) * amount;
const smooth = (from, to, value) => {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

// تحويل نقطة 3D (بالمتر) لنقطة على الشاشة
// x لقدام ، y لفوق ، z ناحية المشاهد
function toScreen([x, y, z]) {
  const depth = 1 + z * 0.07;
  return { x: width / 2 + x * meter * depth, y: waterLine - y * meter * depth, depth };
}

// نقطة جديدة على بعد length من start في اتجاه direction
function extend(start, direction, length) {
  const size = Math.hypot(...direction);
  return start.map((value, i) => value + (direction[i] / size) * length);
}

// لفّة حوالين محور الجسم (دوران الأكتاف والراس)
function rollAround(y, z, angle) {
  return [
    y * Math.cos(angle) + z * Math.sin(angle),
    z * Math.cos(angle) - y * Math.sin(angle),
  ];
}

/* =====================================================
   4) المقاسات (Responsive)
   ===================================================== */
function resize() {
  pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  width = canvas.clientWidth;
  height = canvas.clientHeight;

  for (const layer of [canvas, bodyLayer, wetLayer]) {
    layer.width = width * pixelRatio;
    layer.height = height * pixelRatio;
  }
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  bodyCtx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

  meter = Math.min(width / 2.6, height / 1.9);
  waterLine = height / 2;

  const columns = Math.ceil(width / CONFIG.columnWidth) + 3;
  waves = new Float32Array(columns);
  waveSpeeds = new Float32Array(columns);
  wasAbove = {};
}

/* =====================================================
   5) فيزياء المايه: صف أعمدة كل عمود متوصل بجيرانه بزنبرك
   ===================================================== */
function surfaceY(x) {
  const position = clamp(x / CONFIG.columnWidth, 0, waves.length - 2);
  const i = Math.floor(position);
  const ripple = lerp(waves[i], waves[i + 1], position - i);

  const u = (x + state.distance) / meter;
  const t = state.time;
  const swell = meter * (
    0.011 * Math.sin(u * 5 + t * 2.1) +
    0.006 * Math.sin(u * 11 - t * 3.4) +
    0.003 * Math.sin(u * 23 + t * 5)
  );
  return waterLine - ripple - swell;
}

function updateWater() {
  // الموج بيرجع لورا لأن الكاميرا ماشية مع السبّاح
  const shift = (CONFIG.swimSpeed * meter * CONFIG.timeStep) / CONFIG.columnWidth;
  const count = waves.length;

  for (let i = 0; i < count; i++) {
    const from = i + shift;
    const j = Math.floor(from);
    const inside = j + 1 < count;
    waves[i] = inside ? lerp(waves[j], waves[j + 1], from - j) : 0;
    waveSpeeds[i] = inside ? lerp(waveSpeeds[j], waveSpeeds[j + 1], from - j) : 0;
  }

  for (let i = 1; i < count - 1; i++) {
    const pull = waves[i - 1] + waves[i + 1] - 2 * waves[i];
    waveSpeeds[i] = (waveSpeeds[i] + 0.22 * pull - 0.004 * waves[i]) * 0.98;
  }

  for (let i = 1; i < count - 1; i++) waves[i] += waveSpeeds[i];
}

// خبطة في المايه عند مكان معين
function disturbWater(x, force) {
  const center = Math.round(x / CONFIG.columnWidth);
  for (let offset = -2; offset <= 2; offset++) {
    const i = center + offset;
    if (i >= 0 && i < waveSpeeds.length) {
      waveSpeeds[i] += force * (1 - Math.abs(offset) / 3);
    }
  }
}

/* =====================================================
   6) حركة الدراع
   ===================================================== */
// [التوقيت ، اتجاه العضد x,y,z ، اتجاه الساعد x,y,z]
// من 0 لـ 0.5 تحت المايه ، ومن 0.5 لـ 1 براها
const ARM_KEYS = [
  [0.00,  0.97,  0.22, 0.10,   0.93, -0.36,  0.00], // دخول الإيد
  [0.07,  0.98, -0.16, 0.08,   0.98, -0.20,  0.00], // مد وانزلاق
  [0.15,  0.82, -0.50, 0.28,   0.35, -0.94, -0.05], // كاتش بكوع عالي
  [0.25,  0.28, -0.80, 0.52,  -0.30, -0.93, -0.22], // سحب
  [0.34, -0.42, -0.72, 0.42,  -0.70, -0.68, -0.22],
  [0.44, -0.86, -0.40, 0.25,  -0.96, -0.27,  0.00], // دفع
  [0.53, -0.88,  0.30, 0.36,  -0.75, -0.65,  0.12], // خروج الكوع
  [0.63, -0.45,  0.75, 0.48,   0.00, -0.55,  0.83], // رجوع
  [0.75,  0.05,  0.82, 0.57,   0.65, -0.50,  0.40],
  [0.86,  0.62,  0.70, 0.35,   0.90, -0.40,  0.10],
  [0.94,  0.90,  0.42, 0.18,   0.88, -0.47,  0.00],
];

// حركة ناعمة بين الأوضاع (Catmull-Rom spline)
function armDirections(phase) {
  const count = ARM_KEYS.length;
  const key = (i) => ARM_KEYS[(i + count) % count];
  const keyTime = (i) => key(i)[0] + Math.floor(i / count);

  let i = 0;
  while (i < count - 1 && phase >= ARM_KEYS[i + 1][0]) i++;

  const span = keyTime(i + 1) - keyTime(i);
  const u = (phase - keyTime(i)) / span;
  const u2 = u * u;
  const u3 = u2 * u;

  const values = [1, 2, 3, 4, 5, 6].map((n) => {
    const from = key(i)[n];
    const to = key(i + 1)[n];
    const slopeFrom = ((to - key(i - 1)[n]) / (keyTime(i + 1) - keyTime(i - 1))) * span;
    const slopeTo = ((key(i + 2)[n] - from) / (keyTime(i + 2) - keyTime(i))) * span;
    return (2 * u3 - 3 * u2 + 1) * from + (u3 - 2 * u2 + u) * slopeFrom +
           (3 * u2 - 2 * u3) * to + (u3 - u2) * slopeTo;
  });

  return { upper: values.slice(0, 3), fore: values.slice(3) };
}

/* =====================================================
   7) بناء جسم السبّاح في اللحظة الحالية
   ===================================================== */
function strokeInfo() {
  const stroke = Math.floor(state.cycle * 2);     // رقم الكاتش
  const inStroke = state.cycle - stroke / 2;      // من 0 لـ 0.5
  const isBreathStroke = stroke % 3 === 2;        // الكاتش التالت
  const side = stroke % 2 === 0 ? -1 : 1;         // +1 نفس يمين ، -1 شمال

  const breath = isBreathStroke
    ? smooth(BREATH.start, BREATH.full, inStroke) *
      (1 - smooth(BREATH.back, BREATH.end, inStroke))
    : 0;

  return { stroke, inStroke, isBreathStroke, side, breath };
}

// side: ‏+1 الدراع اليمين (القريبة) ، ‏-1 الشمال
function buildArm(addPart, side, phase, bodyRoll) {
  const colors = side === 1 ? COLORS.skin : COLORS.farSkin;
  const [y, z] = rollAround(0, side * 0.2, bodyRoll);
  const shoulder = [0.41, SPINE_Y + y, z];
  const { upper, fore } = armDirections(phase);
  const mirror = ([dx, dy, dz]) => [dx, dy, dz * side];

  const elbow = extend(shoulder, mirror(upper), 0.31);
  const wrist = extend(elbow, mirror(fore), 0.27);
  const fingers = extend(wrist, mirror(fore), 0.17);

  addPart(shoulder, elbow, 0.072, 0.05, colors);
  addPart(elbow, wrist, 0.05, 0.031, colors);
  addPart(wrist, fingers, 0.036, 0.016, colors);
  return fingers;
}

function buildLeg(addPart, side, rightPhase, bodyRoll) {
  const isRight = side === 1;
  const colors = isRight ? COLORS.skin : COLORS.farSkin;
  const wave = TAU * CONFIG.kicksPerArm * rightPhase + (isRight ? 0 : Math.PI);
  const [y, z] = rollAround(0, side * 0.1, bodyRoll * 0.5);
  const hip = [-0.1, SPINE_Y + y, z];

  // الحركة بتبدأ من الفخد ، وبعدها الركبة ، وبعدها المشط
  const thighAngle = -0.07 + 0.17 * Math.sin(wave);
  const shinAngle = thighAngle + 0.03 + 0.15 * (1 - Math.cos(wave + 0.3));
  const footAngle = shinAngle - 0.22 * Math.cos(wave);
  const back = (from, angle, length) =>
    [from[0] - Math.cos(angle) * length, from[1] + Math.sin(angle) * length, from[2]];

  const knee = back(hip, thighAngle, 0.45);
  const ankle = back(knee, shinAngle, 0.42);
  const toes = back(ankle, footAngle, 0.2);

  addPart(hip, knee, 0.095, 0.058, colors);
  addPart(hip, back(hip, thighAngle, 0.24), 0.099, 0.08,
          isRight ? COLORS.suit : COLORS.farSuit, z + 0.001); // المايوه
  addPart(knee, ankle, 0.058, 0.033, colors);
  addPart(ankle, toes, 0.036, 0.018, colors);
  return toes;
}

function buildSwimmer() {
  const info = strokeInfo();
  const { side, breath } = info;
  const rightPhase = state.cycle % 1;
  const leftPhase = (state.cycle + 0.5) % 1; // الدراعين عكس بعض

  const bodyRoll = -0.68 * Math.sin(rightPhase * TAU) + side * breath * 0.14;
  const headRoll = bodyRoll * 0.12 * (1 - breath) + side * breath * 1.75;

  const parts = [];
  const addPart = (from, to, r1, r2, colors, depth = (from[2] + to[2]) / 2) =>
    parts.push({ depth, draw: () => drawCapsule(from, to, r1, r2, colors) });

  // الجذع والرقبة
  const pelvis = [-0.1, SPINE_Y, 0];
  const waist = [0.12, SPINE_Y, 0];
  const chest = [0.36, SPINE_Y, 0];
  addPart(pelvis, waist, 0.12, 0.105, COLORS.skin);
  addPart(waist, chest, 0.105, 0.15, COLORS.skin);
  addPart(pelvis, [0.03, SPINE_Y, 0], 0.124, 0.112, COLORS.suit);
  addPart([0.45, SPINE_Y, 0], [0.6, SPINE_Y + 0.02, 0], 0.062, 0.056, COLORS.skin, 0.001);

  // الراس
  const head = [0.67, SPINE_Y + 0.02 + breath * 0.045, 0];
  parts.push({ depth: 0.002, draw: () => drawHead(head, headRoll) });

  // الأطراف الأربعة
  const tips = [
    { name: 'rightHand', strength: 1, point: buildArm(addPart, 1, rightPhase, bodyRoll) },
    { name: 'leftHand', strength: 1, point: buildArm(addPart, -1, leftPhase, bodyRoll) },
    { name: 'rightFoot', strength: 0.35, point: buildLeg(addPart, 1, rightPhase, bodyRoll) },
    { name: 'leftFoot', strength: 0.35, point: buildLeg(addPart, -1, rightPhase, bodyRoll) },
  ];

  const [mouthY, mouthZ] = rollAround(-0.085, 0, headRoll);
  const mouth = [0.72, head[1] + mouthY, mouthZ];

  return { ...info, parts, tips, mouth };
}

/* =====================================================
   8) رسم السبّاح
   ===================================================== */
// شكل كبسولة: دايرتين بينهم خطين ، وده شكل كل جزء في المانيكان
function drawCapsule(from, to, r1, r2, colors) {
  const a = toScreen(from);
  const b = toScreen(to);
  const radiusA = r1 * meter * a.depth;
  const radiusB = r2 * meter * b.depth;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const angle = Math.atan2(dy, dx);
  const opening = Math.acos(clamp((radiusA - radiusB) / length, -1, 1));

  bodyCtx.beginPath();
  bodyCtx.arc(a.x, a.y, radiusA, angle + opening, angle - opening + TAU);
  bodyCtx.arc(b.x, b.y, radiusB, angle - opening, angle + opening);
  bodyCtx.closePath();

  // التظليل: النور جاي من فوق
  let nx = -dy / length;
  let ny = dx / length;
  if (ny > 0) { nx = -nx; ny = -ny; }
  const radius = Math.max(radiusA, radiusB);
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  const gradient = bodyCtx.createLinearGradient(
    cx + nx * radius, cy + ny * radius, cx - nx * radius, cy - ny * radius);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(0.4, colors[1]);
  gradient.addColorStop(1, colors[2]);

  bodyCtx.fillStyle = gradient;
  bodyCtx.fill();
  bodyCtx.strokeStyle = '#4a2f2a';
  bodyCtx.lineWidth = Math.max(1, meter * 0.005);
  bodyCtx.stroke();
}

// الراس كورة 3D بتتلف: كاب وخط منتصف من غير أي ملامح
const HEAD_SIZE = 80;
const headCanvas = document.createElement('canvas');
headCanvas.width = headCanvas.height = HEAD_SIZE;
const headCtx = headCanvas.getContext('2d');
const headImage = headCtx.createImageData(HEAD_SIZE, HEAD_SIZE);

function drawHead(position, roll) {
  const pixels = headImage.data;
  const cos = Math.cos(roll);
  const sin = Math.sin(roll);
  const half = HEAD_SIZE / 2;

  for (let row = 0; row < HEAD_SIZE; row++) {
    for (let col = 0; col < HEAD_SIZE; col++) {
      const index = (row * HEAD_SIZE + col) * 4;
      const x = (col + 0.5 - half) / half;
      const y = (half - row - 0.5) / half;
      const distance = x * x + y * y;

      if (distance > 1) {       // بره الكورة: شفاف
        pixels[index + 3] = 0;
        continue;
      }

      const z = Math.sqrt(1 - distance);
      const localY = y * cos - z * sin;
      const localZ = y * sin + z * cos;

      let color = [234, 197, 156];                        // الوش
      if (x * 0.55 + localY * 0.83 > 0.02) {
        color = Math.abs(localZ) < 0.13 ? [255, 255, 255] : [232, 72, 48]; // الكاب
      } else if (Math.abs(localZ) < 0.05) {
        color = [160, 110, 82];                           // خط المنتصف
      }

      const light = distance > 0.88
        ? 0.35 // الحدود
        : 0.62 + 0.42 * Math.max(0, x * 0.2 + y * 0.75 + z * 0.55);

      pixels[index] = color[0] * light;
      pixels[index + 1] = color[1] * light;
      pixels[index + 2] = color[2] * light;
      pixels[index + 3] = 255;
    }
  }
  headCtx.putImageData(headImage, 0, 0);

  const center = toScreen(position);
  const rx = 0.125 * meter * center.depth;
  const ry = 0.108 * meter * center.depth;
  bodyCtx.drawImage(headCanvas, center.x - rx, center.y - ry, rx * 2, ry * 2);
}

/* =====================================================
   9) الرذاذ والفقاقيع
   ===================================================== */
function addSplash(x, y, count, power) {
  for (let i = 0; i < count; i++) {
    drops.push({
      x, y,
      vx: (Math.random() - 0.6) * meter * power,
      vy: -Math.random() * meter * power,
      radius: meter * (0.004 + Math.random() * 0.007),
      life: 1.2,
    });
  }
}

function addBubble(x, y) {
  if (bubbles.length >= 160) return;
  bubbles.push({
    x: x + (Math.random() - 0.5) * meter * 0.04,
    y,
    radius: meter * (0.004 + Math.random() * 0.012),
    offset: Math.random() * 9,
  });
}

// لما إيد أو رجل تعدّي سطح المايه
function touchWater({ name, point, strength }) {
  const spot = toScreen(point);
  const level = surfaceY(spot.x);
  const isAbove = spot.y < level;

  if (name in wasAbove && wasAbove[name] !== isAbove) {
    disturbWater(spot.x, (isAbove ? 1 : -1) * meter * 0.011 * strength);
    addSplash(spot.x, level, Math.round(14 * strength), isAbove ? 0.8 : 1.1);
    if (!isAbove) {
      for (let i = 0; i < 9 * strength; i++) addBubble(spot.x, spot.y + Math.random() * meter * 0.08);
    }
  } else if (isAbove && strength === 1 && Math.random() < 0.3) {
    drops.push({ x: spot.x, y: spot.y, vx: 0, vy: 0, radius: meter * 0.005, life: 1 }); // نقط من الإيد
  }
  wasAbove[name] = isAbove;
}

function moveParticles() {
  const dt = CONFIG.timeStep;

  drops = drops.filter((drop) => {
    drop.vy += meter * 4 * dt; // الجاذبية
    drop.x += (drop.vx - meter * 0.3) * dt;
    drop.y += drop.vy * dt;
    drop.life -= dt;
    if (drop.vy > 0 && drop.y > surfaceY(drop.x)) {
      disturbWater(drop.x, -meter * 0.0006);
      return false;
    }
    return drop.life > 0;
  });

  bubbles = bubbles.filter((bubble) => {
    bubble.y -= (meter * 0.15 + bubble.radius * 14) * dt; // بتطفو لفوق
    bubble.x += (-CONFIG.swimSpeed * meter * 0.7 +
                 Math.sin(state.time * 8 + bubble.offset) * meter * 0.08) * dt;
    return bubble.y > surfaceY(bubble.x) + 4 && bubble.x > 0;
  });
}

/* =====================================================
   10) تحديث العالم خطوة واحدة
   ===================================================== */
function update() {
  state.time += CONFIG.timeStep;
  state.cycle += CONFIG.timeStep / CONFIG.cycleTime;
  state.distance += CONFIG.swimSpeed * meter * CONFIG.timeStep;
  updateWater();

  const swimmer = buildSwimmer();
  swimmer.tips.forEach(touchWater);

  // موجة صغيرة عند الراس
  disturbWater(toScreen([0.8, 0, 0]).x, Math.sin(state.time * 9) * meter * 0.0007);

  // الزفير تحت المايه ، وبيزيد قبل النَّفَس
  const mouth = toScreen(swimmer.mouth);
  const chance = swimmer.isBreathStroke && swimmer.inStroke < 0.1 ? 0.8 : 0.15;
  if (swimmer.breath < 0.05 && mouth.y > surfaceY(mouth.x) && Math.random() < chance) {
    addBubble(mouth.x, mouth.y);
  }

  moveParticles();
}

/* =====================================================
   11) رسم المشهد
   ===================================================== */
// مسار المايه (below = true) أو الهوا (below = false)
function areaPath(below) {
  const edge = below ? height : 0;
  ctx.beginPath();
  ctx.moveTo(0, edge);
  for (let x = 0; x <= width + CONFIG.columnWidth; x += CONFIG.columnWidth) {
    ctx.lineTo(x, surfaceY(x));
  }
  ctx.lineTo(width + CONFIG.columnWidth, edge);
  ctx.closePath();
}

function drawSky() {
  const sky = ctx.createLinearGradient(0, 0, 0, waterLine);
  sky.addColorStop(0, '#eef9ff');
  sky.addColorStop(1, '#a9d8ec');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  const gap = meter * 0.9;
  ctx.fillStyle = 'rgba(255,255,255,.45)'; // شبابيك
  for (let x = -((state.distance * 0.15) % gap); x < width; x += gap) {
    ctx.fillRect(x, waterLine - meter * 0.75, gap * 0.55, meter * 0.55);
  }
}

function drawPool() {
  const { time, distance } = state;
  ctx.save();
  areaPath(true);
  ctx.clip();

  const water = ctx.createLinearGradient(0, waterLine, 0, height);
  water.addColorStop(0, '#45bcd9');
  water.addColorStop(0.5, '#11709c');
  water.addColorStop(1, '#063454');
  ctx.fillStyle = water;
  ctx.fillRect(0, waterLine - meter * 0.2, width, height);

  // بلاط الحيطة (بيتحرك فيبان إنه بيتقدم)
  const tile = meter * 0.28;
  ctx.strokeStyle = 'rgba(210,245,255,.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = -((distance * 0.75) % tile); x < width; x += tile) {
    ctx.moveTo(x, waterLine - 20);
    ctx.lineTo(x, height);
  }
  for (let y = waterLine + tile / 2; y < height; y += tile) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  // أشعة النور
  ctx.fillStyle = 'rgba(220,250,255,.06)';
  for (let i = 0; i < 8; i++) {
    const x = (i * width) / 6 + Math.sin(time * 0.7 + i * 2) * meter * 0.15;
    drawBeam(x, meter * 0.1, meter * 0.38);
  }

  // أرضية الحوض وخط الحارة
  const floor = height - meter * 0.14;
  ctx.fillStyle = '#0a5277';
  ctx.fillRect(0, floor, width, height - floor);
  ctx.fillStyle = '#04202f';
  for (let x = -(distance % (meter * 2)); x < width; x += meter * 2) {
    ctx.fillRect(x, floor + meter * 0.05, meter * 1.5, meter * 0.035);
  }

  // انعكاس النور على الأرضية
  ctx.strokeStyle = 'rgba(170,240,255,.2)';
  ctx.lineWidth = 2;
  for (let row = 0; row < 3; row++) {
    ctx.beginPath();
    for (let x = 0; x <= width; x += 10) {
      const u = (x + distance) / meter;
      const wave = Math.sin(u * 9 + time * 2 + row * 2) * Math.sin(u * 4 - time * 1.3);
      ctx.lineTo(x, floor + meter * (0.02 + row * 0.04 + wave * 0.025));
    }
    ctx.stroke();
  }
  ctx.restore();
}

// شعاع نور مايل من السطح للأرضية
function drawBeam(x, beamWidth, slant) {
  ctx.beginPath();
  ctx.moveTo(x, waterLine - 20);
  ctx.lineTo(x + beamWidth, waterLine - 20);
  ctx.lineTo(x + beamWidth - slant, height);
  ctx.lineTo(x - slant, height);
  ctx.fill();
}

function drawSwimmer(swimmer) {
  // الأجزاء البعيدة تترسم الأول
  bodyCtx.clearRect(0, 0, width, height);
  swimmer.parts.sort((a, b) => a.depth - b.depth).forEach((part) => part.draw());

  wetCtx.globalCompositeOperation = 'source-over';
  wetCtx.clearRect(0, 0, wetLayer.width, wetLayer.height);
  wetCtx.drawImage(bodyLayer, 0, 0);
  wetCtx.globalCompositeOperation = 'source-atop';
  wetCtx.fillStyle = 'rgba(20,125,180,.3)';
  wetCtx.fillRect(0, 0, wetLayer.width, wetLayer.height);

  // الجزء اللي فوق المايه
  ctx.save();
  areaPath(false);
  ctx.clip();
  ctx.drawImage(bodyLayer, 0, 0, width, height);
  ctx.restore();

  // الجزء اللي تحت: شرايح متموجة (انكسار الضوء)
  ctx.save();
  areaPath(true);
  ctx.clip();
  for (let y = Math.floor(waterLine - meter * 0.2); y < height; y += 4) {
    const wobble = Math.sin(y * 0.06 + state.time * 3) * meter * 0.005;
    ctx.drawImage(wetLayer, 0, y * pixelRatio, wetLayer.width, 5 * pixelRatio,
                  wobble, y, width, 5);
  }
  // لمعة الإزاز
  ctx.fillStyle = 'rgba(255,255,255,.045)';
  drawBeam(width * 0.08 + meter * 0.6, meter * 0.25, meter * 0.6);
  drawBeam(width * 0.72 + meter * 0.6, meter * 0.25, meter * 0.6);
  ctx.restore();
}

function drawSurfaceLine(offset, color, lineWidth) {
  ctx.beginPath();
  for (let x = 0; x <= width + CONFIG.columnWidth; x += CONFIG.columnWidth) {
    ctx.lineTo(x, surfaceY(x) + offset);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawParticles() {
  ctx.fillStyle = 'rgba(240,253,255,.9)';
  for (const { x, y, radius } of drops) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(225,250,255,.75)';
  ctx.lineWidth = 1.2;
  for (const { x, y, radius } of bubbles) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.stroke();
  }
}

function draw(swimmer) {
  drawSky();
  drawPool();
  drawSwimmer(swimmer);
  drawSurfaceLine(0, 'rgba(235,252,255,.9)', 2.5);
  drawSurfaceLine(6, 'rgba(235,252,255,.25)', 4);
  drawParticles();
}

/* =====================================================
   12) اللوحة والتحكم
   ===================================================== */
const sideName = (side) => (side === 1 ? 'اليمين' : 'الشمال');

function updatePanel({ stroke, inStroke, side, breath }) {
  const position = ((stroke % 3) + inStroke * 2) / 3; // من 0 لـ 1
  ui.playhead.style.left = `${position * 100}%`;
  ui.stroke.textContent = `إيد ${sideName(-side)} بتعمل كاتش`;
  ui.breath.textContent = breath > 0.05 ? `نَفَس ناحية ${sideName(side)}` : 'الوش في المايه';
  const seconds = ((BREATH.end - BREATH.start) * CONFIG.cycleTime) / state.speed;
  ui.breathTime.textContent = `نَفَس ${seconds.toFixed(1)}ث`;
}

// مكان منطقة النَّفَس على الشريط (جوه الكاتش التالت)
function placeBreathZone() {
  ui.zone.style.left = `${((2 + BREATH.start * 2) / 3) * 100}%`;
  ui.zone.style.width = `${(((BREATH.end - BREATH.start) * 2) / 3) * 100}%`;
}

function togglePause() {
  state.paused = !state.paused;
  ui.pause.textContent = state.paused ? 'تشغيل' : 'إيقاف';
}

ui.pause.addEventListener('click', togglePause);
ui.speed.addEventListener('input', () => { state.speed = Number(ui.speed.value); });
window.addEventListener('keydown', (event) => {
  if (event.code === 'Space' && event.target !== ui.pause) {
    event.preventDefault();
    togglePause();
  }
});

/* =====================================================
   13) التشغيل
   ===================================================== */
let lastFrame = 0;
let pendingTime = 0;

function loop(now) {
  const delta = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!state.paused) pendingTime += delta * state.speed;

  while (pendingTime >= CONFIG.timeStep) {
    update();
    pendingTime -= CONFIG.timeStep;
  }

  const swimmer = buildSwimmer();
  draw(swimmer);
  updatePanel(swimmer);
  requestAnimationFrame(loop);
}

resize();
new ResizeObserver(resize).observe(canvas);
placeBreathZone();
requestAnimationFrame(loop);
