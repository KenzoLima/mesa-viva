import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CardWatch } from '../src/table/cardWatch.js';

// Só a agenda do vigia: toImage devolve null, então nenhuma carta chega a ler pixels (o trabalho
// por carta é testado em turnWatch.test.js). tick() devolve quantas cartas foram checadas.
globalThis.document ??= { createElement: () => ({ getContext: () => ({}) }) };

function setup(count, options) {
  const entries = new Map();
  for (let id = 1; id <= count; id++) entries.set(id, { id, pos: { x: id * 0.1, y: 0 }, baseYaw: 0 });
  const cards = { entries, expire: () => [], seen() {}, absent() {}, turn: () => [] };
  const watch = new CardWatch(cards, { apply() {} }, options);
  const tick = (now) => watch.tick({}, 3840, 2160, () => null, now);
  return { cards, watch, tick };
}

test('padrão: toda chamada checa todas as cartas (como antes)', () => {
  const { tick } = setup(4);
  assert.equal(tick(0), 4);
  assert.equal(tick(0.016), 4);
});

test('perTick = 1: nunca mais de uma carta por quadro, sem rajada', () => {
  const { tick } = setup(3, { interval: 0.25, perTick: 1 });
  let worst = 0;
  for (let i = 0; i < 120; i++) worst = Math.max(worst, tick(i / 60));
  assert.equal(worst, 1);
});

test('cada carta é checada a cada `interval`, não mais que isso', () => {
  const { tick } = setup(3, { interval: 0.25, perTick: 1 });
  let checks = 0;
  for (let i = 0; i < 60; i++) checks += tick(i / 60); // 1 s a 60 quadros por segundo
  // 3 cartas × 4 checagens por segundo (a primeira de cada uma é imediata).
  assert.ok(checks >= 12 && checks <= 15, `esperava ~12 checagens em 1 s, veio ${checks}`);
});

test('as três cartas novas são atendidas em quadros seguidos, a mais atrasada primeiro', () => {
  const { watch, tick } = setup(3, { interval: 0.25, perTick: 1 });
  assert.deepEqual([tick(0), tick(0.016), tick(0.033), tick(0.05)], [1, 1, 1, 0]);
  const times = [...watch.trackers.values()].map((t) => t.lastAt).sort((a, b) => a - b);
  assert.deepEqual(times, [0, 0.016, 0.033]); // cada uma foi checada uma vez, em quadros diferentes
});

test('carta fora da câmera também espera o intervalo (não retenta a cada quadro)', () => {
  const { tick } = setup(1, { interval: 0.25, perTick: 1 });
  assert.equal(tick(0), 1);
  assert.equal(tick(0.1), 0);
  assert.equal(tick(0.24), 0);
  assert.equal(tick(0.25), 1);
});

test('carta removida sai do vigia e carta nova entra na hora', () => {
  const { cards, watch, tick } = setup(2, { interval: 0.25, perTick: 1 });
  tick(0);
  tick(0.016);
  cards.entries.delete(1);
  cards.entries.set(9, { id: 9, pos: { x: 0.9, y: 0 }, baseYaw: 0 });
  assert.equal(tick(0.03), 1); // a nova (9) está atrasada: é a próxima
  assert.deepEqual([...watch.trackers.keys()].sort(), [2, 9]);
});
