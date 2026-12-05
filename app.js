import { createDetector } from './detector.js';
import { composeCard } from './compositor.js';
import { enablePhotoZoom } from './photo-zoom.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), viewfinder = $('viewfinder'), viewer = $('viewer'), panel = $('settings');
const resetPhotoZoom = enablePhotoZoom($('photoStage'), $('photo'));
const showPhoto = () => { resetPhotoZoom(); viewer.hidden = false; };
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = { S: '♠', H: '♥', D: '♦', C: '♣' };

const { grip: legacyGrip = 30, ...saved } = JSON.parse(localStorage.getItem('mcc') || '{}');
const settings = { card: 'QH', custom: null, size: 100, rotate: 0, gain: 100, gripMm: legacyGrip === 30 ? 0 : legacyGrip, front: 'auto', facing: 'environment', seen: false, ...saved };
const persist = () => localStorage.setItem('mcc', JSON.stringify(settings));

const loadImage = (src) => new Promise((ok, fail) => {
  const img = new Image();
  img.onload = () => ok(img);
  img.onerror = () => fail(new Error(`Cannot load ${src}`));
  img.src = src;
});
const notice = (text) => { $('notice').textContent = text; $('notice').hidden = !text; };

let detector, cardImg, cardSrc, stream, photo, busy = false;

createDetector().then((d) => { detector = d; }, (e) => { console.error(e); notice('Không tải được bộ nhận diện bàn tay. Hãy tải lại trang.'); });

async function startCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  if (!navigator.mediaDevices?.getUserMedia) return notice('Camera chỉ hoạt động khi mở trang bằng địa chỉ https://');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: settings.facing, width: { ideal: 1920 }, height: { ideal: 1440 } } });
  } catch (e) {
    console.error(e);
    return notice('Không mở được camera. Hãy cho phép trang này dùng camera rồi tải lại.');
  }
  notice('');
  video.srcObject = stream;
  video.classList.toggle('mirror', settings.facing === 'user');
  video.play().catch(() => {});
}

// Copies exactly what the viewfinder shows (the centre crop of the camera frame) into a canvas.
function grab(maxWidth, canvas = document.createElement('canvas')) {
  const vw = video.videoWidth, vh = video.videoHeight, aspect = viewfinder.clientWidth / viewfinder.clientHeight;
  const sw = Math.min(vw, vh * aspect), sh = sw / aspect, k = Math.min(1, maxWidth / sw);
  canvas.width = Math.round(sw * k); canvas.height = Math.round(sh * k);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}


const probe = document.createElement('canvas');
function watch() {
  if (detector && video.readyState >= 2 && !busy && !document.hidden && viewer.hidden && panel.hidden) {
    const hand = detector.watch(grab(960, probe));
    $('flash').classList.toggle('ready', !!hand);
  }
  setTimeout(watch, 160);
}

async function develop(canvas) {
  // The hand can move between preview and shutter. Only mask landmarks from the actual photo.
  const hand = detector?.find(canvas, true);
  if (hand) {
    await detector.ready;
    hand.outline = detector.outline(canvas, hand);
    composeCard(canvas, hand, await cardImg, {
      size: settings.size / 100, rotate: settings.rotate * Math.PI / 180, gain: settings.gain / 100, grip: settings.gripMm / 1000,
      front: settings.front, poker: !settings.custom,
    });
  }
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.93));
  if (photo) URL.revokeObjectURL(photo.url);
  const now = new Date();
  photo = { blob, url: URL.createObjectURL(blob), name: `IMG_${String(now.getHours() * 100 + now.getMinutes()).padStart(4, '0')}.jpg` };
  $('thumb').style.backgroundImage = `url(${photo.url})`;
  $('photo').src = photo.url;
  const today = new Intl.RelativeTimeFormat(navigator.language, { numeric: 'auto' }).format(0, 'day');
  $('stamp').innerHTML = `${today[0].toUpperCase()}${today.slice(1)}<small>${now.toLocaleTimeString(navigator.language, { hour: '2-digit', minute: '2-digit' })}</small>`;
  return !!hand;
}

async function shoot() {
  if (busy || video.readyState < 2) return;
  busy = true;
  $('blink').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220 });
  try {
    await develop(grab(Infinity));
  } finally {
    busy = false;
  }
}

async function share() {
  const file = new File([photo.blob], photo.name, { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  const a = document.createElement('a');
  a.href = photo.url; a.download = photo.name;
  a.click();
}

function refreshPanel() {
  const src = settings.custom || `cards/${settings.card}.png`;
  if (src !== cardSrc) {
    cardSrc = src;
    cardImg = loadImage(src);
    $('preview').src = src;
  }
  $('clear').hidden = !settings.custom;
  const suit = settings.card.slice(-1), rank = settings.card.slice(0, -1);
  for (const b of $('suits').children) b.classList.toggle('on', !settings.custom && b.dataset.v === suit);
  for (const b of $('ranks').children) b.classList.toggle('on', !settings.custom && b.dataset.v === rank);
  for (const b of $('front').children) b.classList.toggle('on', b.dataset.v === settings.front);
  $('size').value = settings.size; $('sizeOut').textContent = `${settings.size}%`;
  $('rotate').value = settings.rotate; $('rotateOut').textContent = `${settings.rotate}°`;
  $('gain').value = settings.gain; $('gainOut').textContent = `${settings.gain}%`;
  $('grip').value = settings.gripMm; $('gripOut').textContent = settings.gripMm ? `${settings.gripMm} mm` : 'Tự động · đốt cuối';
}
const update = (changes) => { Object.assign(settings, changes); persist(); refreshPanel(); };

for (const [v, glyph] of Object.entries(SUITS)) $('suits').insertAdjacentHTML('beforeend', `<button data-v="${v}" class="${'HD'.includes(v) ? 'red' : ''}">${glyph}</button>`);
for (const v of RANKS) $('ranks').insertAdjacentHTML('beforeend', `<button data-v="${v}">${v}</button>`);
const onKey = (id, fn) => $(id).addEventListener('click', (e) => { const v = e.target.closest('button')?.dataset.v; if (v) fn(v); });
onKey('suits', (v) => update({ custom: null, card: settings.card.slice(0, -1) + v }));
onKey('ranks', (v) => update({ custom: null, card: v + settings.card.slice(-1) }));
onKey('front', (v) => update({ front: v }));
$('size').addEventListener('input', (e) => update({ size: Number(e.target.value) }));
$('rotate').addEventListener('input', (e) => update({ rotate: Number(e.target.value) }));
$('gain').addEventListener('input', (e) => update({ gain: Number(e.target.value) }));
$('grip').addEventListener('input', (e) => update({ gripMm: Number(e.target.value) }));
$('reset').addEventListener('click', () => update({ size: 100, rotate: 0, gain: 100, gripMm: 0, front: 'auto' }));
$('clear').addEventListener('click', () => update({ custom: null }));

async function fileToCanvas(input, maxSide) {
  const url = URL.createObjectURL(input.files[0]);
  input.value = '';
  const img = await loadImage(url);
  URL.revokeObjectURL(url);
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight)), canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * k); canvas.height = Math.round(img.naturalHeight * k);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}
$('custom').addEventListener('change', async (e) => update({ custom: (await fileToCanvas(e.target, 800)).toDataURL('image/jpeg', 0.9) }));
$('sample').addEventListener('change', async (e) => {
  const found = await develop(await fileToCanvas(e.target, 2400));
  if (!found) alert('Không thấy bàn tay đang “cầm bài” trong ảnh này.');
  showPhoto();
});

const closePanel = () => { panel.hidden = true; if (!settings.seen) update({ seen: true }); };
$('done').addEventListener('click', closePanel);
let hold;
$('modes').addEventListener('pointerdown', () => { hold = setTimeout(() => { panel.hidden = false; }, 650); });
for (const type of ['pointerup', 'pointerleave', 'pointercancel']) $('modes').addEventListener(type, () => clearTimeout(hold));
let taps = [];
$('secret').addEventListener('click', () => {
  taps = [...taps.filter((t) => performance.now() - t < 900), performance.now()];
  if (taps.length >= 3) { taps = []; panel.hidden = false; }
});
document.addEventListener('contextmenu', (e) => { if (e.target.id !== 'photo') e.preventDefault(); });

$('shutter').addEventListener('click', shoot);
$('flip').addEventListener('click', () => { update({ facing: settings.facing === 'user' ? 'environment' : 'user' }); startCamera(); });
$('thumb').addEventListener('click', () => { if (photo) showPhoto(); });
$('back').addEventListener('click', () => { viewer.hidden = true; });
$('share').addEventListener('click', share);
$('trash').addEventListener('click', () => {
  URL.revokeObjectURL(photo.url);
  photo = null;
  $('thumb').style.backgroundImage = '';
  viewer.hidden = true;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (stream?.getVideoTracks()[0]?.readyState === 'live') video.play().catch(() => {});
  else startCamera();
});

refreshPanel();
panel.hidden = settings.seen;
startCamera();
watch();
navigator.serviceWorker?.register('sw.js').catch(() => {});