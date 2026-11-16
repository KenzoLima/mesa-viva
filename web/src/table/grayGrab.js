// Cinza de um quadro (vídeo ou canvas) sem travar o desenho: a cópia e a redução vão para
// createImageBitmap (fora do thread principal) e a conversão para cinza, para o grayWorker.
// Sem Worker/OffscreenCanvas (navegador antigo) faz como antes, no thread principal.

import { grayOfSource } from './cardScanner.js';

let worker = null;
let broken = typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined';
let seq = 0;
const pending = new Map();

function fail(err) {
  broken = true;
  for (const p of pending.values()) p.reject(err);
  pending.clear();
  worker?.terminate();
  worker = null;
}

function getWorker() {
  if (broken) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./grayWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const p = pending.get(data.id);
      if (!p) return;
      pending.delete(data.id);
      if (data.error) p.reject(new Error(data.error));
      else p.resolve({ data: data.gray, w: data.w, h: data.h });
    };
    worker.onerror = (e) => fail(e);
  } catch (err) {
    fail(err);
  }
  return worker;
}

/**
 * Cinza ({data: Float32Array, w, h}) do quadro, reduzido para w × h. canvas: o canvas usado se for
 * preciso fazer no thread principal.
 */
export async function grayAsync(source, w, h, canvas) {
  const wk = getWorker();
  if (wk) {
    try {
      const sw = source.videoWidth ?? source.width;
      const sh = source.videoHeight ?? source.height;
      // No tamanho original não reamostra (a leitura do nome quer os pixels como estão).
      const bmp = await createImageBitmap(source, sw === w && sh === h ? {} : { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' });
      const id = ++seq;
      return await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        wk.postMessage({ id, bmp }, [bmp]);
      });
    } catch (err) {
      console.warn('Cinza no worker falhou; usando o thread principal', err);
      fail(err);
    }
  }
  return grayOfSource(source, w, h, canvas);
}
