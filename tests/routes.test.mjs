import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveRoute } from '../src/routes.js';

const monster = { id: 6 };
const movement = { strideSpeed: 1500, playerId: 1 };
const game = {
  world: { zones: [{ id: 9, monsterId: 6 }] },
  combatTargetTile: () => ({ x: 15, y: 0 }),
  homeBank: (_, { homeBank }) => homeBank === 2 ? { id: 2, x: 7, y: 0 } : { id: 1, x: 0, y: 0 },
  nearestSite: (_, kind) => kind === 'fountain' ? { id: 42, x: 8, y: 0 } : null,
  siteEntrance: (_, x, y, id, near) => ({ x: near ? x + 1 + id : x - id, y }),
  walkPath: (_, from, y, to) => Array(Math.abs(to - from)),
};

test('food trips use the near bank entrance and round both legs separately', () => {
  const route = resolveRoute(game, monster, movement, true);
  assert.equal(route.startWalkTicks, 11);
  assert.equal(route.startTicks, 17);
  assert.equal(route.outboundTicks, 10);
  assert.equal(route.returnTicks, 10);
  assert.equal(route.refillTicks, 28);
});

test('fountain trips start at the chosen bank and leave drinking time to the recovery model', () => {
  const route = resolveRoute(game, monster, { ...movement, bankId: 2 }, false);
  assert.equal(route.startTicks, 9);
  assert.equal(route.refillTicks, 15);
});

test('an unavailable chosen bank or return path cannot yield a travel time', () => {
  assert.throws(() => resolveRoute(game, monster, { ...movement, bankId: 3 }, true), /unreachable: bank/);
  const blocked = { ...game, walkPath: (_, from) => from === 1 ? null : [] };
  assert.throws(() => resolveRoute(blocked, monster, movement, true), /unreachable: combat path/);
});

test('a route without a valid path length cannot produce NaN activity totals', () => {
  const broken = { ...game, walkPath: () => ({}) };
  assert.throws(() => resolveRoute(broken, monster, movement, true), /path/);
});
