// On-device text recognition with Tesseract.js. The photo never leaves the phone;
// only the OCR engine and its English language data are downloaded (once, then cached).

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

let scriptPromise = null;
let workerPromise = null;
let progressCb = null;

function loadScript() {
  if (window.Tesseract) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = TESSERACT_URL;
      s.onload = resolve;
      s.onerror = () => {
        scriptPromise = null;
        reject(new Error('Could not load the scanner. Check your internet connection (needed the first time only).'));
      };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

async function getWorker() {
  await loadScript();
  if (!workerPromise) {
    workerPromise = window.Tesseract.createWorker('eng', 1, {
      logger: (m) => progressCb && progressCb(m),
    }).catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

export function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file could not be opened as an image.'));
    };
    img.src = url;
  });
}

// Grayscale + contrast stretch, scaled so text is a good size for OCR.
export function prepareCanvas(img) {
  const w0 = img.naturalWidth;
  const h0 = img.naturalHeight;
  const longSide = Math.max(w0, h0);
  let scale = 1;
  if (longSide > 2200) scale = 2200 / longSide;
  else if (longSide < 1200) scale = 1200 / longSide;
  const w = Math.round(w0 * scale);
  const h = Math.round(h0 * scale);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) {
    const g = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
    px[i] = g;
    hist[g | 0]++;
  }
  // Stretch between the 2nd and 98th percentile (thermal tickets are often faded).
  const total = w * h;
  let lo = 0;
  let hi = 255;
  for (let acc = 0, i = 0; i < 256; i++) { acc += hist[i]; if (acc > total * 0.02) { lo = i; break; } }
  for (let acc = 0, i = 255; i >= 0; i--) { acc += hist[i]; if (acc > total * 0.02) { hi = i; break; } }
  const range = Math.max(1, hi - lo);
  for (let i = 0; i < px.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((px[i] - lo) * 255) / range));
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  ctx.putImageData(data, 0, 0);
  return c;
}

export function thumbnail(img, size = 240) {
  const scale = size / Math.max(img.naturalWidth, img.naturalHeight);
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7);
}

// onProgress receives { stage: string, progress: 0..1 }
export async function recognize(img, onProgress) {
  progressCb = (m) => {
    if (!onProgress) return;
    const stage = m.status === 'recognizing text' ? 'Reading numbers…' : 'Preparing scanner (first time can take a minute)…';
    onProgress({ stage, progress: m.status === 'recognizing text' ? m.progress : null });
  };
  onProgress && onProgress({ stage: 'Preparing scanner…', progress: null });
  const worker = await getWorker();
  const canvas = prepareCanvas(img);
  const { data } = await worker.recognize(canvas);
  progressCb = null;
  return data.text || '';
}
