const CARD_H = 0.0889;
const CARD_ASPECT = 63.5 / 88.9;
const CORNER = 0.0032;
const FINGERS = {
  thumb: { bones: [[1, 2], [2, 3], [3, 4]], radius: 0.0105 },
  index: { bones: [[5, 6], [6, 7], [7, 8]], radius: 0.0085 },
  middle: { bones: [[9, 10], [10, 11], [11, 12]], radius: 0.0085 },
  ring: { bones: [[13, 14], [14, 15], [15, 16]], radius: 0.008 },
  pinky: { bones: [[17, 18], [18, 19], [19, 20]], radius: 0.007 },
};
const PALM = [[0, 1], [0, 5], [0, 9], [0, 13], [0, 17], [5, 9], [9, 13], [13, 17]];
const BONE_LENGTHS = [
  [1, 2, 0.042], [2, 3, 0.034], [3, 4, 0.028], [5, 6, 0.042], [6, 7, 0.026], [9, 10, 0.046], [10, 11, 0.029],
  [13, 14, 0.042], [14, 15, 0.027], [17, 18, 0.033], [0, 5, 0.095], [0, 9, 0.092], [0, 17, 0.082], [5, 17, 0.065],
];

const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const mul = (a, k) => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const len = (a) => Math.hypot(a.x, a.y, a.z);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const sorted = (values) => Float32Array.from(values).sort();
const rank = (s, f) => s[Math.min(s.length - 1, Math.floor(s.length * f))];

export function cardPlacement(hand, W, H, aspect, opts = {}) {
  const P = hand.landmarks.map((l) => ({ x: l.x * W, y: l.y * H }));
  // The 3D "world" landmarks are too noisy for sizing, so the pixel scale comes from typical adult bone
  // lengths: foreshortening only ever shrinks a bone on screen, hence the least-shrunk bones give px per metre.
  const ratios = BONE_LENGTHS.map(([i, j, m]) => Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y) / m).sort((x, y) => y - x);
  const scale = (ratios[1] + ratios[2] + ratios[3]) / 3;
  const Wd = hand.world;

  // Which side of the hand the camera sees decides what is in front of the card: with the palm towards
  // the camera the thumb presses on the card face, with the back of the hand towards it the fingers do.
  // The turn direction wrist -> index knuckle -> pinky knuckle flips between those two views.
  const ix = P[5].x - P[0].x, iy = P[5].y - P[0].y, px = P[17].x - P[0].x, py = P[17].y - P[0].y;
  const backness = (ix * py - iy * px) / (Math.hypot(ix, iy) * Math.hypot(px, py) || 1) * (hand.right ? 1 : -1);
  const front = opts.front === 'thumb' || opts.front === 'index' ? opts.front
    : Math.abs(backness) > 0.45 ? (backness > 0 ? 'index' : 'thumb')
    : Wd[4].z <= Wd[8].z ? 'thumb' : 'index';

  const tip = front === 'thumb' ? 4 : 8, grip = P[tip], joint = P[tip - 1];
  let n0 = norm(sub(Wd[8], Wd[4]));
  if (n0.z > 0) n0 = mul(n0, -1);
  const tilt = opts.tilt ?? 0.2;
  const n = norm(add(mul(n0, tilt), { x: 0, y: 0, z: tilt - 1 }));

  const dir2 = (a, b) => norm({ x: b.x - a.x, y: b.y - a.y, z: 0 });
  const knuckles = { x: (P[2].x + P[5].x) / 2, y: (P[2].y + P[5].y) / 2 };
  const lead = front === 'thumb' ? dir2(P[2], P[4]) : dir2(P[5], P[6]);
  const u0 = add(add(mul(lead, 0.4), mul(dir2(knuckles, grip), 0.25)), { x: 0, y: -0.35, z: 0 });
  let u = norm(sub(u0, mul(n, dot(u0, n))));
  let r = cross(u, n);
  if (opts.rotate) {
    const c = Math.cos(opts.rotate), s = Math.sin(opts.rotate);
    [u, r] = [add(mul(u, c), mul(r, s)), add(mul(r, c), mul(u, -s))];
  }

  const size = opts.size ?? 1, h = CARD_H * size * scale, w = h * aspect;
  // Measure the last joint along the card's projected vertical, not screen Y. Even an
  // end-on fingertip needs a few mm of overlap to keep the card in contact with the pad.
  const det = r.x * u.y - r.y * u.x;
  const span = Math.abs(det) > 1e-4 ? Math.abs((r.x * (grip.y - joint.y) - r.y * (grip.x - joint.x)) / det) : 0;
  const depth = opts.grip > 0 ? opts.grip * scale : clamp(span * 0.5, scale * 0.004, scale * 0.012);
  const ax = 0.5, ay = 1 - depth / h;
  const origin = { x: grip.x - ax * w * r.x + ay * h * u.x, y: grip.y - ax * w * r.y + ay * h * u.y };
  const corner = (fx, fy) => ({ x: origin.x + fx * w * r.x - fy * h * u.x, y: origin.y + fx * w * r.y - fy * h * u.y });
  const seg = (i, j, radius, tip) => {
    const dx = P[j].x - P[i].x, dy = P[j].y - P[i].y;
    return { ax: P[i].x, ay: P[i].y, bx: P[j].x, by: P[j].y, dx, dy, inv: 1 / (dx * dx + dy * dy || 1), r: radius * scale, tip };
  };
  const finger = (name) => FINGERS[name].bones.map(([i, j], k) => seg(i, j, FINGERS[name].radius, k === 2));
  const names = Object.keys(FINGERS), pinchSegs = finger(front);
  return {
    P, scale, front, backness, origin, w, h, pinchSegs,
    right: { x: r.x, y: r.y }, up: { x: u.x, y: u.y },
    quad: [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)],
    // Seen from the back of the hand, the card hides the end of the thumb and the rest of the hand covers the card.
    frontSegs: front === 'thumb' ? pinchSegs
      : [...pinchSegs, ...names.slice(2).flatMap(finger), finger('thumb')[0], ...PALM.map(([i, j]) => seg(i, j, 0.013, false))],
    backSegs: front === 'thumb' ? names.slice(1).flatMap(finger) : finger('thumb').slice(1),
  };
}

function boxBlur(src, w, h, radius) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), k = 2 * radius + 1;
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = -radius; x <= radius; x++) sum += src[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = sum / k;
      sum += src[y * w + clamp(x + radius + 1, 0, w - 1)] - src[y * w + clamp(x - radius, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) sum += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / k;
      sum += tmp[clamp(y + radius + 1, 0, h - 1) * w + x] - tmp[clamp(y - radius, 0, h - 1) * w + x];
    }
  }
  return out;
}

// How soft the outline of the hand is, as the sigma (px) of the blur that would turn a hard edge into it.
// Measured across the mask outline: an edge of contrast C blurred by sigma has a steepest slope of C / (2.5 sigma).
function edgeBlur(lum, alpha, w, h, k) {
  const sigmas = [];
  for (let y = k + 1; y < h - k - 1; y += 2) for (let x = k + 1; x < w - k - 1; x += 2) {
    const i = y * w + x;
    if (alpha[i] < 0.3 || alpha[i] > 0.7) continue;
    const gx = alpha[i + 1] - alpha[i - 1], gy = alpha[i + w] - alpha[i - w], m = Math.hypot(gx, gy);
    if (!m) continue;
    const at = (j) => lum[Math.round(y + gy / m * j) * w + Math.round(x + gx / m * j)];
    const contrast = Math.abs(at(k) - at(-k));
    if (contrast < 24) continue;
    let steep = 0;
    for (let j = 1 - k; j < k; j++) steep = Math.max(steep, Math.abs(at(j + 1) - at(j - 1)) / 2);
    sigmas.push(contrast / (2.507 * steep));
  }
  return sigmas.length < 12 ? 1.2 : rank(sorted(sigmas), 0.3);
}

function bilinear(src, w, h, x, y) {
  const cx = x < 0 ? 0 : x > w - 1 ? w - 1 : x, cy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = cx | 0, y0 = cy | 0, x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0, fx = cx - x0, fy = cy - y0;
  return (src[y0 * w + x0] * (1 - fx) + src[y0 * w + x1] * fx) * (1 - fy) + (src[y1 * w + x0] * (1 - fx) + src[y1 * w + x1] * fx) * fy;
}

// Distance from a point to the closest bone of a packed group, in finger radii.
function boneDist(segs, x, y) {
  let best = Infinity;
  for (let o = 0; o < segs.length; o += 7) {
    const px = x - segs[o], py = y - segs[o + 1], t = (px * segs[o + 2] + py * segs[o + 3]) * segs[o + 4], c = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = px - c * segs[o + 2], ey = py - c * segs[o + 3], q = Math.sqrt(ex * ex + ey * ey) / segs[o + 5];
    if (q < best) best = q;
  }
  return best;
}

// Typical colour of the hand (F) and of the background (B) around every pixel, taken from the pixels that
// are further than `band` from the edge of the mask; n* tell how many such pixels were in reach.
function localColours(hard, data, w, h, band, reach) {
  const size = w * h, spread = boxBlur(hard, w, h, band), inside = new Float32Array(size), outside = new Float32Array(size);
  for (let i = 0; i < size; i++) { inside[i] = spread[i] > 0.995 ? 1 : 0; outside[i] = spread[i] < 0.005 ? 1 : 0; }
  const local = (weight) => [0, 1, 2].map((k) => {
    const v = new Float32Array(size);
    for (let i = 0; i < size; i++) v[i] = weight[i] * data[i * 4 + k];
    return boxBlur(v, w, h, reach);
  });
  return { spread, inside, outside, nf: boxBlur(inside, w, h, reach), nb: boxBlur(outside, w, h, reach), F: local(inside), B: local(outside) };
}

// Sharpens the coarse outline of the hand from the segmentation model, in two steps.
// 1. Within `wide` of the edge the model can be off by a few pixels: pixels that clearly have the colour
//    of the background next to them are dropped, pixels that clearly have the colour of the hand are added.
// 2. In a narrow band around the corrected edge every pixel is placed between the hand colour and the
//    background colour, which gives the see-through value of the edge pixels; their colour is then cleaned
//    of the background that shows through.
function refineOutline(coarse, data, w, h, band, wide) {
  const size = w * h, f = [0, 0, 0], b = [0, 0, 0];
  let hard = new Float32Array(size);
  for (let i = 0; i < size; i++) hard[i] = coarse[i] > 0.5 ? 1 : 0;
  // Where the pixel sits between background (0) and hand (1), and how different those two colours are.
  const place = (c, i) => {
    let dd = 0, dp = 0;
    for (let k = 0; k < 3; k++) {
      f[k] = c.F[k][i] / c.nf[i]; b[k] = c.B[k][i] / c.nb[i];
      dd += (f[k] - b[k]) ** 2; dp += (data[i * 4 + k] - b[k]) * (f[k] - b[k]);
    }
    return [dp / (dd || 1), dd];
  };

  let c = localColours(hard, data, w, h, wide, wide * 2);
  for (let i = 0; i < size; i++) {
    if (c.inside[i] || c.outside[i] || c.nf[i] < 0.01 || c.nb[i] < 0.01) continue;
    const [a, dd] = place(c, i);
    if (dd > 2500 && (a < 0.2 || a > 0.8)) hard[i] = a > 0.5 ? 1 : 0;
  }
  hard = boxBlur(hard, w, h, 1).map((v) => (v > 0.5 ? 1 : 0));

  c = localColours(hard, data, w, h, band, band * 3);
  const alpha = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    if (c.inside[i] || c.outside[i]) { alpha[i] = c.inside[i]; continue; }
    const prior = clamp((c.spread[i] - 0.5) * 2.5 + 0.5, 0, 1);
    if (c.nf[i] < 0.01 || c.nb[i] < 0.01) { alpha[i] = prior; continue; }
    // Hand and background of nearly the same colour cannot be told apart this way: keep the coarse edge there.
    const [p, dd] = place(c, i), trust = clamp((dd - 400) / 2000, 0, 1);
    const a = clamp(trust * clamp(p, 0, 1) + (1 - trust) * prior, clamp((c.spread[i] - 0.7) / 0.25, 0, 1), clamp(c.spread[i] / 0.3, 0, 1));
    alpha[i] = a;
    if (trust > 0.5 && a > 0.02 && a < 0.98) for (let k = 0; k < 3; k++) data[i * 4 + k] = a > 0.4 ? clamp((data[i * 4 + k] - (1 - a) * b[k]) / a, 0, 255) : f[k];
  }
  return { alpha, hard };
}
// Decides which side of the card each part of the hand is on. Both groups of fingers spread out from
// their bones at the same time and are slowed down by edges in the photo, so where two fingers touch,
// the border between them settles on the crease. Works on a reduced copy; returns 1 = in front of the card.
function splitHand(lum, hard, w, h, front, back) {
  const f = Math.max(1, Math.ceil(Math.max(w, h) / 240)), rw = Math.ceil(w / f), rh = Math.ceil(h / f), n = rw * rh;
  const shrink = (src) => {
    const out = new Float32Array(n), count = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = ((y / f) | 0) * rw + ((x / f) | 0); out[j] += src[y * w + x]; count[j]++; }
    for (let j = 0; j < n; j++) out[j] /= count[j];
    return out;
  };
  const l = shrink(lum), inside = shrink(hard);
  const dist = new Float32Array(n).fill(Infinity), label = new Float32Array(n), cost = new Float32Array(n), guess = new Float32Array(n);
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
    const i = y * rw + x, qf = boneDist(front, (x + 0.5) * f, (y + 0.5) * f), qb = boneDist(back, (x + 0.5) * f, (y + 0.5) * f);
    const gx = l[y * rw + Math.min(rw - 1, x + 1)] - l[y * rw + Math.max(0, x - 1)], gy = l[Math.min(rh - 1, y + 1) * rw + x] - l[Math.max(0, y - 1) * rw + x];
    cost[i] = 1 + 14 * Math.min(1, Math.hypot(gx, gy) / 36);
    guess[i] = qf <= qb ? 1 : 0;
    if (inside[i] < 0.5) continue;
    // What is in front hides what is behind, so a bone behind the card only counts where no front bone covers it.
    if (qf < 0.5) { dist[i] = 0; label[i] = 1; } else if (qb < 0.5 && qf > 1) dist[i] = 0;
  }
  const sweep = (open) => {
    for (let pass = 0, changed = true; changed && pass < 12; pass++) {
      changed = false;
      for (let k = 0; k < 2 * n; k++) {
        const down = k < n, i = down ? k : 2 * n - 1 - k;
        if (!open(i)) continue;
        const x = i % rw, a = down ? (x > 0 ? i - 1 : -1) : (x < rw - 1 ? i + 1 : -1), b = down ? i - rw : i + rw;
        if (a >= 0 && dist[a] + cost[i] < dist[i]) { dist[i] = dist[a] + cost[i]; label[i] = label[a]; changed = true; }
        if (b >= 0 && b < n && dist[b] + cost[i] < dist[i]) { dist[i] = dist[b] + cost[i]; label[i] = label[b]; changed = true; }
      }
    }
  };
  sweep((i) => inside[i] >= 0.5);
  for (let i = 0; i < n; i++) if (inside[i] >= 0.5) { if (dist[i] === Infinity) label[i] = guess[i]; dist[i] = 0; }
  // Carry the labels a little beyond the outline so that scaling back up does not fade the edge of the hand.
  sweep((i) => inside[i] < 0.5);
  return { f, w: rw, h: rh, data: boxBlur(label, rw, rh, 1) };
}

// Close a cut across a finger only along its shaft, between two known foreground pixels.
// A real gap between fingers may be just as narrow, but must not be filled across the shaft
// or through pixels whose colour differs from the finger on either side.
export function bridgeFingerGaps(alpha, ycc, roi, bone) {
  const { w, h } = roi;
  const horizontal = Math.abs(bone.dx) >= Math.abs(bone.dy);
  const da = horizontal ? bone.dx : bone.dy;
  if (Math.abs(da) < 2) return;
  const stride = horizontal ? 1 : w, pitch = horizontal ? w : 1;
  const a0 = horizontal ? bone.ax - roi.x : bone.ay - roi.y;
  const b0 = horizontal ? bone.ay - roi.y : bone.ax - roi.x;
  const slope = (horizontal ? bone.dy : bone.dx) / da, step = Math.hypot(1, slope);
  const radius = bone.r, width = Math.floor(radius * step);
  const lo = Math.max(0, Math.ceil(Math.min(a0, a0 + da) - 0.35 * radius / step));
  const hi = Math.min((horizontal ? w : h) - 1, Math.floor(Math.max(a0, a0 + da) + 0.35 * radius / step));
  const maxGap = 2.2 * radius / step;
  for (let offset = -width; offset <= width; offset++) {
    const index = (a) => {
      const b = Math.round(b0 + (a - a0) * slope) + offset;
      return b < 0 || b >= (horizontal ? h : w) ? -1 : a * stride + b * pitch;
    };
    let last = -Infinity;
    for (let a = lo; a <= hi; a++) {
      const i = index(a);
      if (i < 0) { last = -Infinity; continue; }
      if (alpha[i] < 0.8) continue;
      const gap = a - last - 1;
      if (gap > 0 && gap <= maxGap) {
        const start = index(last);
        let confidence = 1;
        for (let j = last + 1; j < a && confidence > 0; j++) {
          const p = index(j), t = (j - last) / (gap + 1);
          for (let k = 0; k < 3; k++) {
            const channel = ycc[k], expected = channel[start] * (1 - t) + channel[i] * t;
            confidence = Math.min(confidence, 2 - Math.abs(channel[p] - expected) / (k ? 9 : 28));
          }
        }
        const opacity = confidence * Math.min(alpha[start], alpha[i]);
        if (opacity > 0) for (let j = last + 1; j < a; j++) {
          const p = index(j);
          alpha[p] = Math.max(alpha[p], opacity);
        }
      }
      last = a;
    }
  }
}

// Finds the parts of the hand that sit between the camera and the card, so they can be redrawn on top
// of it. `outline` is the silhouette of the hand from the segmentation model; without it the hand is
// found by growing outwards from the bones over pixels of the sampled skin colour.
function analyseHand(img, roi, pl, outline) {
  const { width: w, height: h, data } = img, size = w * h;
  const pack = (segs) => Float32Array.from(segs.flatMap((s) => [s.ax - roi.x, s.ay - roi.y, s.dx, s.dy, s.inv, s.r, s.tip ? 1 : 0]));
  const front = pack(pl.frontSegs), back = pack(pl.backSegs);

  const ycc = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
  for (let i = 0; i < size; i++) {
    const R = data[i * 4], G = data[i * 4 + 1], B = data[i * 4 + 2];
    ycc[0][i] = luma(R, G, B); ycc[1][i] = -0.169 * R - 0.331 * G + 0.5 * B; ycc[2][i] = 0.5 * R - 0.419 * G - 0.081 * B;
  }
  // near = distance to the closest front bone in finger radii, far = the same for the bones behind the
  // card; the core stops short of the fingertip landmark, which already sits at the end of the finger.
  const near = new Float32Array(size), far = new Float32Array(size).fill(Infinity), core = [], samples = [[], [], []];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let qf = Infinity, qc = Infinity;
    for (let o = 0; o < front.length; o += 7) {
      const px = x - front[o], py = y - front[o + 1], t = (px * front[o + 2] + py * front[o + 3]) * front[o + 4], c = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = px - c * front[o + 2], ey = py - c * front[o + 3], q = Math.sqrt(ex * ex + ey * ey) / front[o + 5];
      if (q < qf) qf = q;
      if (q < qc && !(front[o + 6] && t > 0.9)) qc = q;
    }
    const i = y * w + x;
    near[i] = qf;
    if (qf > 1 && qf < 2) far[i] = boneDist(back, x, y);
    if (qc < 0.5) { core.push(i); for (let k = 0; k < 3; k++) samples[k].push(ycc[k][i]); }
  }
  if (!core.length) return { alpha: null, skinY: null, blur: 1.2 };
  const mean = samples.map((a) => rank(sorted(a), 0.5));
  const soften = (edge) => edgeBlur(ycc[0], boxBlur(edge, w, h, 1), w, h, clamp(Math.round(pl.scale * 0.004), 4, 14));
  const finish = (alpha, blur) => {
    for (const bone of pl.pinchSegs.slice(1)) bridgeFingerGaps(alpha, ycc, roi, bone);
    return { alpha, skinY: mean[0], blur };
  };

  if (outline) {
    const coarse = new Float32Array(size), sx = outline.mw / outline.w, sy = outline.mh / outline.h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = (roi.x + x + 0.5 - outline.x) * sx - 0.5, v = (roi.y + y + 0.5 - outline.y) * sy - 0.5;
      if (u > -1 && v > -1 && u < outline.mw && v < outline.mh) coarse[y * w + x] = bilinear(outline.data, outline.mw, outline.mh, u, v);
    }
    const { alpha, hard } = refineOutline(coarse, data, w, h, clamp(Math.ceil(1.5 / sx) + 1, 2, 8), clamp(Math.round(pl.scale * 0.007), 3, 20));
    const side = splitHand(ycc[0], hard, w, h, front, back);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, s = bilinear(side.data, side.w, side.h, (x + 0.5) / side.f - 0.5, (y + 0.5) / side.f - 0.5);
      alpha[i] *= clamp((s - 0.5) * 3 + 0.5, 0, 1) * clamp((1.8 - near[i]) / 0.3, 0, 1);
    }
    return finish(alpha, soften(hard));
  }

  const tol = samples.map((a, k) => Math.max(3.7 * rank(sorted(a.map((v) => Math.abs(v - mean[k]))), 0.5), k ? 6 : 35));
  const skin = (i, slack) => Math.abs(ycc[0][i] - mean[0]) <= tol[0] * slack && Math.abs(ycc[1][i] - mean[1]) <= tol[1] * slack && Math.abs(ycc[2][i] - mean[2]) <= tol[2] * slack;
  const reach = near.map((q, i) => (far[i] < q ? Infinity : q));
  // When what lies behind the hand has the same colour (a face, a bare arm), colour cannot find the
  // outline, so the mask stays close to the nominal finger width.
  let ring = 0, ringSkin = 0;
  for (let i = 0; i < size; i += 3) if (reach[i] >= 1.5 && reach[i] < 2) { ring++; if (skin(i, 1)) ringSkin++; }
  const limit = ringSkin > ring * 0.35 ? 1.1 : 1.35;

  const mask = new Float32Array(size), stack = [];
  for (const i of core) if (skin(i, 1.6)) { mask[i] = 1; stack.push(i); }
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    for (let n = 0; n < 4; n++) {
      const j = n === 0 ? (x > 0 ? i - 1 : -1) : n === 1 ? (x < w - 1 ? i + 1 : -1) : n === 2 ? i - w : i + w;
      if (j < 0 || j >= size || mask[j] || reach[j] >= limit || !skin(j, 1)) continue;
      mask[j] = 1; stack.push(j);
    }
  }
  const closed = boxBlur(mask, w, h, Math.max(1, Math.round(pl.scale * 0.0012)));
  for (let i = 0; i < size; i++) closed[i] = closed[i] > 0.45 ? 1 : 0;
  const blur = soften(closed);
  return finish(boxBlur(closed, w, h, clamp(Math.round(blur * 0.8), 1, 6)), blur);
}
// Estimates how a white and a black surface held next to the hand would come out in this photo, from the
// brightest and darkest areas of the whole frame and of the neighbourhood of the hand.
function sceneLight(canvas, box, skinY, gain) {
  const measure = (x, y, w, h, size) => {
    const tiny = document.createElement('canvas');
    tiny.width = tiny.height = size;
    const tctx = tiny.getContext('2d');
    tctx.drawImage(canvas, x, y, w, h, 0, 0, size, size);
    const d = tctx.getImageData(0, 0, size, size).data, lum = [];
    for (let i = 0; i < d.length; i += 4) lum.push(luma(d[i], d[i + 1], d[i + 2]));
    const s = sorted(lum), bright = rank(s, 0.88), color = [0, 0, 0];
    let count = 0;
    lum.forEach((v, i) => { if (v >= bright) { count++; for (let k = 0; k < 3; k++) color[k] += d[i * 4 + k]; } });
    return { white: rank(s, 0.985), black: rank(s, 0.02), color: color.map((v) => v / count) };
  };
  const all = measure(0, 0, canvas.width, canvas.height, 64), near = measure(box.x, box.y, box.w, box.h, 48);
  let white = 0.6 * near.white + 0.4 * all.white;
  if (skinY) white = Math.max(white, 1.2 * skinY);
  white = clamp(white * gain, 80, 250);
  const black = clamp(0.9 * Math.min(all.black, near.black), 0, 55);
  const color = [0, 1, 2].map((k) => 0.6 * near.color[k] + 0.4 * all.color[k]), cl = luma(...color) || 1;
  return { black: Math.round(black), range: color.map((v) => Math.round(clamp(white * clamp(1 + 0.75 * (v / cl - 1), 0.86, 1.12), black, 255) - black)) };
}

function litCard(cardImg, iw, ih, aspect, light) {
  const c = document.createElement('canvas');
  c.height = ih; c.width = Math.round(ih * aspect);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fdfcf8';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(cardImg, (c.width - iw) / 2, 0, iw, ih);
  ctx.fillStyle = `rgb(${light.range.join(',')})`;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = `rgb(${light.black},${light.black},${light.black})`;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.globalCompositeOperation = 'source-over';
  const shade = ctx.createLinearGradient(0, 0, c.width, c.height);
  shade.addColorStop(0, 'rgba(255,255,255,0.03)');
  shade.addColorStop(1, 'rgba(0,0,0,0.05)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

function gaussianBlur(img, sigma) {
  const { width: w, height: h, data } = img, radius = Math.ceil(sigma * 2.5), kernel = [];
  for (let i = -radius; i <= radius; i++) kernel.push(Math.exp(-i * i / (2 * sigma * sigma)));
  const total = kernel.reduce((s, v) => s + v, 0);
  let a = new Float32Array(w * h * 4), b = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const alpha = data[i * 4 + 3] / 255;
    for (let k = 0; k < 3; k++) a[i * 4 + k] = data[i * 4 + k] * alpha;
    a[i * 4 + 3] = data[i * 4 + 3];
  }
  for (const [stepX, stepY] of [[1, 0], [0, 1]]) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let r = 0, g = 0, bl = 0, al = 0;
      for (let j = -radius; j <= radius; j++) {
        const o = (clamp(y + j * stepY, 0, h - 1) * w + clamp(x + j * stepX, 0, w - 1)) * 4, kv = kernel[j + radius];
        r += a[o] * kv; g += a[o + 1] * kv; bl += a[o + 2] * kv; al += a[o + 3] * kv;
      }
      const o = (y * w + x) * 4;
      b[o] = r / total; b[o + 1] = g / total; b[o + 2] = bl / total; b[o + 3] = al / total;
    }
    [a, b] = [b, a];
  }
  for (let i = 0; i < w * h; i++) {
    const alpha = a[i * 4 + 3] / 255;
    for (let k = 0; k < 3; k++) data[i * 4 + k] = alpha ? a[i * 4 + k] / alpha : 0;
    data[i * 4 + 3] = a[i * 4 + 3];
  }
}

function roundedRect(ctx, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.arcTo(w, 0, w, h, r); ctx.arcTo(w, h, 0, h, r); ctx.arcTo(0, h, 0, 0, r); ctx.arcTo(0, 0, w, 0, r);
  ctx.closePath();
}

// opts: size, rotate (rad), grip (m, how deep the card sits in the fingers), front ('auto' | 'thumb' | 'index'),
// gain (brightness trim), poker (pad the artwork to a real poker-size card).
export function composeCard(canvas, hand, cardImg, opts = {}) {
  const W = canvas.width, H = canvas.height, ctx = canvas.getContext('2d');
  const iw = cardImg.naturalWidth || cardImg.width, ih = cardImg.naturalHeight || cardImg.height;
  const aspect = opts.poker ? CARD_ASPECT : iw / ih;
  const pl = cardPlacement(hand, W, H, aspect, opts);

  const pad = Math.ceil(pl.scale * 0.02), xs = pl.quad.map((p) => p.x), ys = pl.quad.map((p) => p.y);
  const x0 = clamp(Math.floor(Math.min(...xs)) - pad, 0, W), y0 = clamp(Math.floor(Math.min(...ys)) - pad, 0, H);
  const x1 = clamp(Math.ceil(Math.max(...xs)) + pad, 0, W), y1 = clamp(Math.ceil(Math.max(...ys)) + pad, 0, H);
  const roi = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (roi.w < 2 || roi.h < 2) return null;

  const photo = ctx.getImageData(roi.x, roi.y, roi.w, roi.h);
  const { alpha, skinY, blur } = analyseHand(photo, roi, pl, hand.outline);
  const hx = pl.P.map((p) => p.x), hy = pl.P.map((p) => p.y), span = 3 * Math.max(Math.max(...hx) - Math.min(...hx), Math.max(...hy) - Math.min(...hy));
  const bx = clamp((Math.min(...hx) + Math.max(...hx) - span) / 2, 0, W - 2), by = clamp((Math.min(...hy) + Math.max(...hy) - span) / 2, 0, H - 2);
  const light = sceneLight(canvas, { x: bx, y: by, w: Math.min(span, W - bx), h: Math.min(span, H - by) }, skinY, opts.gain ?? 1);
  const texture = litCard(cardImg, iw, ih, aspect, light);
  const sigma = Math.min(pl.scale * 0.004, Math.sqrt(Math.max(0, blur * blur - 0.64) + 0.2));

  const layer = (draw) => {
    const c = document.createElement('canvas');
    c.width = roi.w; c.height = roi.h;
    draw(c.getContext('2d', { willReadFrequently: true }));
    return c;
  };
  const finger = alpha && layer((fctx) => {
    for (let i = 0; i < alpha.length; i++) photo.data[i * 4 + 3] = Math.round(alpha[i] * 255);
    fctx.putImageData(photo, 0, 0);
  });
  const card = layer((cctx) => {
    const tw = texture.width, th = texture.height;
    cctx.setTransform(pl.w * pl.right.x / tw, pl.w * pl.right.y / tw, -pl.h * pl.up.x / th, -pl.h * pl.up.y / th, pl.origin.x - roi.x, pl.origin.y - roi.y);
    cctx.imageSmoothingQuality = 'high';
    roundedRect(cctx, tw, th, CORNER / CARD_H * th);
    cctx.save();
    cctx.clip();
    cctx.drawImage(texture, 0, 0);
    cctx.restore();
    cctx.setTransform(1, 0, 0, 1, 0, 0);
    // The card has to be as soft as the hand holding it, or it looks pasted on.
    const pixels = cctx.getImageData(0, 0, roi.w, roi.h);
    gaussianBlur(pixels, sigma);
    cctx.putImageData(pixels, 0, 0);
    if (finger) {
      cctx.globalCompositeOperation = 'source-atop';
      cctx.shadowColor = 'rgba(0,0,0,0.45)';
      cctx.shadowBlur = pl.scale * 0.004 + sigma;
      cctx.shadowOffsetX = pl.scale * 0.0012;
      cctx.shadowOffsetY = pl.scale * 0.002;
      cctx.drawImage(finger, 0, 0);
    }
  });

  ctx.drawImage(card, roi.x, roi.y);
  return { ...pl, blur, sigma, light, roi, alpha };
}

export function drawDebug(canvas, pl) {
  const ctx = canvas.getContext('2d');
  if (pl.alpha) {
    const tint = ctx.getImageData(pl.roi.x, pl.roi.y, pl.roi.w, pl.roi.h);
    pl.alpha.forEach((a, i) => { tint.data[i * 4 + 1] = Math.min(255, tint.data[i * 4 + 1] + 110 * a); });
    ctx.putImageData(tint, pl.roi.x, pl.roi.y);
  }
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0f0';
  for (const s of pl.frontSegs) { ctx.beginPath(); ctx.moveTo(s.ax, s.ay); ctx.lineTo(s.bx, s.by); ctx.stroke(); }
  ctx.strokeStyle = '#f00';
  for (const s of pl.backSegs) { ctx.beginPath(); ctx.moveTo(s.ax, s.ay); ctx.lineTo(s.bx, s.by); ctx.stroke(); }
  ctx.fillStyle = '#ff0';
  pl.P.forEach((p, i) => { ctx.fillRect(p.x - 2, p.y - 2, 4, 4); ctx.fillText(i, p.x + 3, p.y - 3); });
}