import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { animatedParts, makeCreature } from '../src/creatures.js';

test('animatedParts: só as peças que giram ou batem, a raiz inclusive', () => {
  const root = new THREE.Group();
  const spinner = new THREE.Object3D();
  spinner.userData.spin = 2;
  const wing = new THREE.Object3D();
  wing.userData.wing = -1;
  const bone = new THREE.Object3D();
  const nested = new THREE.Group();
  nested.add(bone, wing);
  root.add(spinner, nested);
  assert.deepEqual(animatedParts(root), [spinner, wing]);
  root.userData.spin = 1;
  assert.equal(animatedParts(root)[0], root);
});

test('animatedParts: modelo sem peças animadas (GLB) dá lista vazia', () => {
  const model = new THREE.Group();
  for (let i = 0; i < 50; i++) model.add(new THREE.Bone());
  assert.deepEqual(animatedParts(model), []);
});

test('feitiço: o núcleo e o anel continuam girando a cada atualização', () => {
  const spell = makeCreature({ modelId: 'spell_x', kind: 'spell', tint: ['U'], scale: 1, terrainMix: [] });
  const parts = animatedParts(spell);
  assert.equal(parts.length, 2);
  const before = parts.map((p) => p.rotation.y);
  spell.userData.update(0.5);
  parts.forEach((p, i) => assert.notEqual(p.rotation.y, before[i]));
});

test('criatura alada: as asas batem e o boneco sem asas não tem peça animada', () => {
  const choice = (modelId) => ({ modelId, kind: 'creature', tint: ['R'], scale: 1, terrainMix: [] });
  const dragon = makeCreature(choice('dragon'));
  const wings = animatedParts(dragon);
  assert.equal(wings.length, 2);
  const before = wings.map((w) => w.rotation.z);
  dragon.userData.update(0.1);
  wings.forEach((w, i) => assert.notEqual(w.rotation.z, before[i]));
  assert.equal(animatedParts(makeCreature(choice('golem'))).length, 0);
});
