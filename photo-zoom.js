const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function enablePhotoZoom(stage, image) {
  const pointers = new Map();
  let scale = 1, x = 0, y = 0, bounds, start, tap, lastTap;

  function reset() {
    pointers.clear();
    start = tap = lastTap = null;
    scale = 1; x = y = 0;
    image.style.transform = '';
  }
  const point = (e) => ({
    x: e.clientX - bounds.left - bounds.width / 2,
    y: e.clientY - bounds.top - bounds.height / 2,
  });
  function gesture() {
    const [a, b] = pointers.values();
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: distance(a, b) } : a;
  }
  function rebase() {
    start = pointers.size ? { ...gesture(), scale, offsetX: x, offsetY: y } : null;
  }
  function transform(from, to, next) {
    if (!image.naturalWidth || !image.naturalHeight) return;
    scale = clamp(next, 1, 6);
    // Keep the same photo pixel under the gesture midpoint. Clamp against the actual
    // contained image, not the letterboxed img element.
    const fit = Math.min(bounds.width / image.naturalWidth, bounds.height / image.naturalHeight);
    const limitX = Math.max(0, (image.naturalWidth * fit * scale - bounds.width) / 2);
    const limitY = Math.max(0, (image.naturalHeight * fit * scale - bounds.height) / 2);
    x = clamp(to.x - (from.x - from.offsetX) * scale / from.scale, -limitX, limitX);
    y = clamp(to.y - (from.y - from.offsetY) * scale / from.scale, -limitY, limitY);
    image.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }

  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    bounds = stage.getBoundingClientRect();
    const p = point(e);
    pointers.set(e.pointerId, p);
    stage.setPointerCapture(e.pointerId);
    if (pointers.size === 1) tap = { ...p, time: e.timeStamp };
    else tap = lastTap = null;
    rebase();
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const p = point(e);
    pointers.set(e.pointerId, p);
    if (tap && distance(p, tap) > 8) tap = lastTap = null;
    if (tap) return;
    const now = gesture();
    transform(start, now, start.span ? start.scale * now.span / start.span : start.scale);
  });
  function end(e) {
    if (!pointers.delete(e.pointerId)) return;
    const p = point(e);
    if (e.type === 'pointerup' && tap && e.timeStamp - tap.time < 300 && distance(p, tap) <= 8) {
      if (lastTap && e.timeStamp - lastTap.time < 350 && distance(p, lastTap) <= 28) {
        transform({ ...p, offsetX: x, offsetY: y, scale }, p, scale > 1.01 ? 1 : 2.5);
        lastTap = null;
      } else lastTap = { ...p, time: e.timeStamp };
    } else lastTap = null;
    tap = null;
    rebase(); // After a pinch, the remaining finger can immediately pan from here.
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(type, end);
  new ResizeObserver(reset).observe(stage);
  image.addEventListener('load', reset);
  return reset;
}
