// Worker: cinza (Float32Array) de um quadro da câmera, fora do thread principal.
// Ler os pixels de um quadro 4K e converter para cinza leva ~120 ms no PC (várias vezes isso no
// celular); no thread principal isso congela o desenho e as animações das criaturas travam.
// Recebe { id, bmp } (ImageBitmap já no tamanho certo) e devolve { id, gray, w, h }.

let canvas = null;
let ctx = null;

self.onmessage = ({ data: { id, bmp } }) => {
  try {
    const w = bmp.width;
    const h = bmp.height;
    if (!canvas || canvas.width !== w || canvas.height !== h) {
      canvas = new OffscreenCanvas(w, h);
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const px = ctx.getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w * h);
    for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2];
    self.postMessage({ id, gray, w, h }, [gray.buffer]);
  } catch (err) {
    bmp?.close?.();
    self.postMessage({ id, error: String(err) });
  }
};
