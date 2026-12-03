import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startModelWarmup, preloadAllowed } from '../src/modelWarmup.js';
import { ModelResolver } from '../src/data/modelResolver.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Espera a condição valer (no Windows um setTimeout curto leva ~15 ms: tempo fixo deixa o teste frágil).
async function until(cond, limit = 2000) {
  for (let t = 0; t < limit && !cond(); t += 5) await sleep(5);
  assert.ok(cond(), 'a condição não chegou a valer');
}
const FAST = { gap: 0, wait: 2 };

test('carrega um modelo por vez, na ordem dada, e avisa de cada um', async () => {
  const order = [];
  let running = 0;
  let peak = 0;
  const seen = [];
  startModelWarmup({
    ids: ['a', 'b', 'c'],
    ...FAST,
    load: async (id) => {
      running++;
      peak = Math.max(peak, running);
      order.push(id);
      await sleep(3);
      running--;
      return { id };
    },
    onModel: (id) => seen.push(id),
  });
  await until(() => seen.length === 3);
  assert.deepEqual(order, ['a', 'b', 'c']);
  assert.deepEqual(seen, ['a', 'b', 'c']);
  assert.equal(peak, 1, 'nunca dois ao mesmo tempo');
});

test('modelo que não existe (null) ou que falha não para a fila nem chama onModel', async () => {
  const seen = [];
  const tried = [];
  startModelWarmup({
    ids: ['faltando', 'quebrado', 'bom'],
    ...FAST,
    load: async (id) => {
      tried.push(id);
      if (id === 'quebrado') throw new Error('rede');
      return id === 'faltando' ? null : { id };
    },
    onModel: (id) => seen.push(id),
  });
  await until(() => seen.length === 1);
  assert.deepEqual(tried, ['faltando', 'quebrado', 'bom']);
  assert.deepEqual(seen, ['bom']);
});

test('canRun falso pausa a fila e ela continua quando liberar', async () => {
  let free = false;
  const tried = [];
  startModelWarmup({ ids: ['a', 'b'], ...FAST, canRun: () => free, load: async (id) => { tried.push(id); return {}; } });
  await sleep(30);
  assert.deepEqual(tried, [], 'parada enquanto a tela está ocupada');
  free = true;
  await until(() => tried.length === 2);
  assert.deepEqual(tried, ['a', 'b']);
});

test('a função devolvida para a fila, mesmo pausada', async () => {
  let free = false;
  const tried = [];
  const stop = startModelWarmup({ ids: ['a', 'b'], ...FAST, canRun: () => free, load: async (id) => { tried.push(id); return {}; } });
  await sleep(10);
  stop();
  free = true;
  await sleep(30);
  assert.deepEqual(tried, []);
});

test('parar no meio de um carregamento não avisa nem segue para o próximo', async () => {
  const seen = [];
  const tried = [];
  const stop = startModelWarmup({
    ids: ['a', 'b'],
    ...FAST,
    load: async (id) => { tried.push(id); await sleep(15); return {}; },
    onModel: (id) => seen.push(id),
  });
  await sleep(5);
  stop();
  await sleep(50);
  assert.deepEqual(tried, ['a']);
  assert.deepEqual(seen, []);
});

test('preloadAllowed: respeita o modo "economizar dados" do navegador', () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', { value: { connection: { saveData: true } }, configurable: true });
    assert.equal(preloadAllowed(), false);
    Object.defineProperty(globalThis, 'navigator', { value: { connection: { saveData: false } }, configurable: true });
    assert.equal(preloadAllowed(), true);
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true }); // Safari: sem a API
    assert.equal(preloadAllowed(), true);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
    else delete globalThis.navigator;
  }
});

test('creatureModelIds: sem repetir, genéricos primeiro, inclui subtipos, classes e cartas exclusivas', () => {
  const resolver = new ModelResolver({
    byColorFallback: { W: 'elemental', C: 'golem' },
    byCreatureCardType: { Artifact: 'golem' },
    byKeyword: { Flying: 'winged' },
    families: { beasts: { subtypes: ['Wolf'], model: 'wolf' } },
    bySubtype: { Elf: 'bestiary/elf_forest', Wolf: 'wolf' },
    byRaceClass: { Human: { Knight: 'knight' } },
    byOracleId: { x: 'bestiary/lich' },
    // terrenos, mágicas e permanentes não são criaturas: ficam de fora
    lands: { default: 'terrain_wasteland' },
    spells: { C: 'spell_c' },
    nonCreature: { default: 'prop_default' },
  }, { y: 'meu_modelo' });
  const ids = resolver.creatureModelIds();
  assert.deepEqual(ids, ['elemental', 'golem', 'winged', 'wolf', 'bestiary/elf_forest', 'knight', 'bestiary/lich', 'meu_modelo']);
  assert.equal(new Set(ids).size, ids.length);
});
