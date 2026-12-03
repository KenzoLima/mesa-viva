import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentile, Rolling, PerfProbe, SLOW_FRAME_MS } from '../src/table/perfProbe.js';

/** Relógio falso: o teste avança o tempo à mão. */
function clock() {
  let t = 0;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

test('percentile: lista vazia, um item e limites', () => {
  assert.equal(percentile([], 0.95), 0);
  assert.equal(percentile([7], 0.95), 7);
  const s = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(s, 0.5), 50);
  assert.equal(percentile(s, 0.95), 95);
  assert.equal(percentile(s, 1), 100);
});

test('Rolling: média e p95 da janela, contagem e máximo desde o início', () => {
  const r = new Rolling(4);
  for (const v of [1000, 1, 2, 3, 4]) r.push(v); // o 1000 sai da janela
  const s = r.stats();
  assert.equal(s.n, 5);
  assert.equal(s.max, 1000);
  assert.equal(s.mean, 2.5);
  assert.equal(s.last, 4);
  assert.equal(s.p95, 4);
});

test('time: mede a função síncrona, devolve o resultado e conta a chamada', () => {
  const c = clock();
  const p = new PerfProbe({ now: c.now });
  const out = p.time('vigia', () => { c.advance(12); return 'ok'; });
  assert.equal(out, 'ok');
  p.time('vigia', () => c.advance(8));
  const t = p.snapshot().timings.vigia;
  assert.equal(t.n, 2);
  assert.equal(t.mean, 10);
  assert.equal(t.max, 12);
});

test('time: o erro da função passa adiante e a medida é registrada', () => {
  const c = clock();
  const p = new PerfProbe({ now: c.now });
  assert.throws(() => p.time('x', () => { c.advance(5); throw new Error('boom'); }), /boom/);
  assert.equal(p.snapshot().timings.x.n, 1);
});

test('timeAsync: mede o tempo de parede de uma função assíncrona', async () => {
  const c = clock();
  const p = new PerfProbe({ now: c.now });
  const out = await p.timeAsync('ocr', async () => { c.advance(300); return 42; });
  assert.equal(out, 42);
  assert.equal(p.snapshot().timings.ocr.mean, 300);
});

test('desligado: repassa a chamada e não guarda nada', async () => {
  const p = new PerfProbe({ enabled: false });
  assert.equal(p.time('a', () => 1), 1);
  assert.equal(await p.timeAsync('b', async () => 2), 2);
  p.frame(500);
  p.longTask(500);
  p.videoFrame(0, 0);
  const s = p.snapshot();
  assert.deepEqual(s.timings, {});
  assert.equal(s.frame.n, 0);
  assert.equal(s.longTasks.count, 0);
});

test('frame: conta os quadros mais lentos que o limite', () => {
  const p = new PerfProbe({ now: clock().now });
  for (const ms of [16, 17, SLOW_FRAME_MS, SLOW_FRAME_MS + 1, 400]) p.frame(ms);
  const f = p.snapshot().frame;
  assert.equal(f.n, 5);
  assert.equal(f.slow, 2); // 51 e 400; exatamente 50 ainda não conta
  assert.equal(f.slowPct, 40);
  assert.equal(f.max, 400);
});

test('longTask: soma, conta e guarda o maior', () => {
  const p = new PerfProbe({ now: clock().now });
  p.longTask(60);
  p.longTask(210);
  assert.deepEqual(p.snapshot().longTasks, { count: 2, total: 270, max: 210, supported: null });
});

test('videoFrame: fps da janela de 2 s pelo contador do navegador', () => {
  const p = new PerfProbe({ now: clock().now });
  // 15 fps reais: o contador sobe 1 a cada 66,7 ms.
  for (let i = 0; i <= 31; i++) p.videoFrame(i * (1000 / 15), i);
  const v = p.snapshot().videoFps;
  assert.ok(v, 'tem que ter fechado ao menos uma janela');
  assert.ok(Math.abs(v.last - 15) < 0.6, `esperava ~15 fps, veio ${v.last}`);
});

test('videoFrame: sem contador do navegador conta as chamadas', () => {
  const p = new PerfProbe({ now: clock().now });
  for (let i = 0; i <= 61; i++) p.videoFrame(i * (1000 / 30));
  const v = p.snapshot().videoFps;
  assert.ok(Math.abs(v.last - 30) < 1, `esperava ~30 fps, veio ${v.last}`);
});

test('reset: zera as medições e mantém a câmera descrita', () => {
  const c = clock();
  const p = new PerfProbe({ now: c.now });
  p.camera = { label: 'x', track: { width: 3840, height: 2160, frameRate: 30 }, video: { w: 3840, h: 2160 } };
  p.frame(500);
  p.time('a', () => c.advance(3));
  c.advance(10_000);
  p.reset();
  const s = p.snapshot();
  assert.equal(s.frame.n, 0);
  assert.deepEqual(s.timings, {});
  assert.equal(s.seconds, 0);
  assert.equal(s.camera.track.width, 3840);
});

test('lines: as linhas extras entram antes do rodapé; se falharem, o painel segue', () => {
  const p = new PerfProbe({ now: clock().now });
  p.extra = () => ['resolução: 4.9 px/mm', 'reconhecidas: Felidar Cub'];
  let text = p.lines();
  assert.deepEqual(text.slice(-3), ['resolução: 4.9 px/mm', 'reconhecidas: Felidar Cub', text.at(-1)]);
  assert.match(text.at(-1), /toque aqui para zerar/);
  p.extra = () => { throw new Error('boom'); };
  text = p.lines();
  assert.match(text.join('\n'), /linhas extras falharam: boom/);
  assert.match(text.at(-1), /toque aqui para zerar/);
});

test('lines: texto cobre câmera, desenho, travadas e as etapas medidas', () => {
  const c = clock();
  const p = new PerfProbe({ now: c.now });
  p.camera = { label: 'x', track: { width: 3840, height: 2160, frameRate: 15 }, video: { w: 3840, h: 2160 } };
  p.longTasksSupported = false;
  p.frame(16);
  p.frame(120);
  p.time('vigia', () => c.advance(40));
  const text = p.lines().join('\n');
  assert.match(text, /3840×2160 @15/);
  assert.match(text, /travadas.*1 de 2 quadros \(50\.0%\)/);
  assert.match(text, /tarefas longas: sem suporte/);
  assert.match(text, /vigia: ×1 méd 40\.0/);
});
