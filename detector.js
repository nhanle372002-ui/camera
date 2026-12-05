import { FilesetResolver, HandLandmarker, InteractiveSegmenterLegacy } from './vendor/mediapipe/vision_bundle.mjs';

// Regions are fractions of the frame. A far-away hand is too small for the palm detector on the full
// frame, so zoomed-in tiles are searched as well.
const tiles = (size, steps) => Array.from({ length: steps * steps }, (_, i) => (
  { x: (i % steps) * (1 - size) / (steps - 1), y: Math.floor(i / steps) * (1 - size) / (steps - 1), w: size, h: size }));
const NEAR = [{ x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, ...tiles(0.6, 2)];
const FAR = tiles(0.4, 3);
const GRIP_MAX = 0.06;
// [from, to, ends at a fingertip]
const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4, true], [0, 5], [5, 6], [6, 7], [7, 8, true], [5, 9], [9, 10], [10, 11], [11, 12, true],
  [9, 13], [13, 14], [14, 15], [15, 16, true], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20, true],
];
const median = (values) => Float32Array.from(values).sort()[values.length >> 1];

// How far the thumb tip is from the index finger (metres): small when the hand is "holding a card".
function gripGap(world) {
  const p = world[4];
  let best = Infinity;
  for (const [i, j] of [[5, 6], [6, 7], [7, 8]]) {
    const a = world[i], b = world[j], d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * d.x + (p.y - a.y) * d.y + (p.z - a.z) * d.z) / (d.x * d.x + d.y * d.y + d.z * d.z || 1)));
    best = Math.min(best, Math.hypot(p.x - a.x - t * d.x, p.y - a.y - t * d.y, p.z - a.z - t * d.z));
  }
  return best;
}

const pickHand = (hands) => hands.filter((h) => h.gap < GRIP_MAX).sort((a, b) => a.gap - b.gap)[0] || null;

function around(hand) {
  const xs = hand.landmarks.map((p) => p.x), ys = hand.landmarks.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const w = Math.min(1, Math.max((x1 - x0) * 2.8, 0.15)), h = Math.min(1, Math.max((y1 - y0) * 2.8, 0.15));
  return { x: Math.min(1 - w, Math.max(0, (x0 + x1 - w) / 2)), y: Math.min(1 - h, Math.max(0, (y0 + y1 - h) / 2)), w, h };
}

export async function createDetector() {
  const fileset = await FilesetResolver.forVisionTasks(new URL('./vendor/mediapipe/wasm', import.meta.url).href);
  const landmarker = await HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: new URL('./models/hand_landmarker.task', import.meta.url).href, delegate: 'CPU' },
    runningMode: 'IMAGE',
    numHands: 2,
    minHandDetectionConfidence: 0.35,
    minHandPresenceConfidence: 0.35,
  });
  const scratch = document.createElement('canvas'), crop = document.createElement('canvas');
  const cropCtx = crop.getContext('2d', { willReadFrequently: true });
  let roi = null, turn = 0, segmenter = null;
  const ready = InteractiveSegmenterLegacy.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: new URL('./models/magic_touch.tflite', import.meta.url).href, delegate: 'CPU' },
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  }).then((s) => { segmenter = s; }, (e) => console.warn('Hand outline model not available', e));

  // Hands inside one region of a canvas, with landmarks mapped back to whole-frame fractions.
  function look(source, region) {
    const r = region || { x: 0, y: 0, w: 1, h: 1 };
    let input = source;
    if (region) {
      const sw = r.w * source.width, sh = r.h * source.height, k = Math.min(1, 800 / Math.max(sw, sh));
      scratch.width = Math.max(1, Math.round(sw * k)); scratch.height = Math.max(1, Math.round(sh * k));
      scratch.getContext('2d').drawImage(source, r.x * source.width, r.y * source.height, sw, sh, 0, 0, scratch.width, scratch.height);
      input = scratch;
    }
    const res = landmarker.detect(input);
    return pickHand(res.landmarks.map((lm, i) => ({
      landmarks: lm.map((p) => ({ x: r.x + p.x * r.w, y: r.y + p.y * r.h })),
      world: res.worldLandmarks[i],
      right: res.handedness[i]?.[0]?.categoryName === 'Right',
      gap: gripGap(res.worldLandmarks[i]),
    })));
  }

  return {
    // Resolves once the outline model has loaded (or failed to).
    ready,
    // Silhouette of the hand as a coarse confidence mask over a square around it, or null. The
    // segmentation model is told what to cut out by scribbling along the bones of the detected hand.
    outline(source, hand) {
      if (!segmenter) return null;
      const W = source.width, H = source.height, xs = hand.landmarks.map((p) => p.x * W), ys = hand.landmarks.map((p) => p.y * H);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), side = 1.6 * Math.max(x1 - x0, y1 - y0);
      const x = Math.max(0, Math.round((x0 + x1 - side) / 2)), y = Math.max(0, Math.round((y0 + y1 - side) / 2));
      const w = Math.min(W, Math.round((x0 + x1 + side) / 2)) - x, h = Math.min(H, Math.round((y0 + y1 + side) / 2)) - y;
      if (w < 8 || h < 8) return null;
      const k = Math.min(1, 512 / Math.max(w, h));
      crop.width = Math.round(w * k); crop.height = Math.round(h * k);
      cropCtx.drawImage(source, x, y, w, h, 0, 0, crop.width, crop.height);
      const px = cropCtx.getImageData(0, 0, crop.width, crop.height).data, points = [];
      for (const [i, j, tip] of BONES) for (const t of tip ? [0.2, 0.5] : [0.2, 0.5, 0.8]) {
        const p = { x: (xs[i] + (xs[j] - xs[i]) * t - x) / w, y: (ys[i] + (ys[j] - ys[i]) * t - y) / h };
        if (p.x < 0.02 || p.x > 0.98 || p.y < 0.02 || p.y > 0.98) continue;
        const o = (Math.floor(p.y * crop.height) * crop.width + Math.floor(p.x * crop.width)) * 4, R = px[o], G = px[o + 1], B = px[o + 2];
        points.push({ ...p, c: [0.299 * R + 0.587 * G + 0.114 * B, -0.169 * R - 0.331 * G + 0.5 * B, 0.5 * R - 0.419 * G - 0.081 * B] });
      }
      if (points.length < 5) return null;
      // A landmark can sit on the background or on a hidden finger, so only the points coloured like
      // most of the hand are used.
      const typical = [0, 1, 2].map((c) => median(points.map((p) => p.c[c])));
      const spread = [0, 1, 2].map((c) => median(points.map((p) => Math.abs(p.c[c] - typical[c]))));
      const scribble = points.filter((p) => p.c.every((v, c) => Math.abs(v - typical[c]) <= Math.max(3.5 * spread[c], c ? 9 : 50)));
      if (scribble.length < 5) return null;
      let masks;
      try { masks = segmenter.segment(crop, { scribble: scribble.map((p) => ({ x: p.x, y: p.y })) }).confidenceMasks; } catch (e) { console.warn(e); return null; }
      const mask = masks[masks.length - 1], out = { x, y, w, h, mw: mask.width, mh: mask.height, data: mask.getAsFloat32Array().slice() };
      masks.forEach((m) => m.close());
      return out;
    },
    // One cheap step for the live viewfinder: follow the last hand, otherwise scan one more region.
    watch(source) {
      const scan = [null, ...NEAR, null, ...FAR];
      const hand = (roi && look(source, roi)) || look(source, scan[turn++ % scan.length]);
      roi = hand && around(hand);
      return hand;
    },
    // Thorough search for the final photo.
    find(source, everywhere) {
      for (const region of [...(roi ? [roi] : []), null, ...NEAR, ...(roi || everywhere ? FAR : [])]) {
        const hand = look(source, region);
        if (hand) return hand;
      }
      return null;
    },
  };
}