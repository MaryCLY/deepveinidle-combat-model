import test from 'node:test';
import assert from 'node:assert/strict';
import { attackRate, completed, encounter } from '../src/attack.js';

const combat = {accuracy: 30, armourMultiplier: 0.5, baseAttackTicks: 3, attackProgressPerTick: 1200, maxHit: 3};
const monster = {hp: 3, defence: 40, speed: 4, attack: 10, maxHit: 2};
const game = {
  tickMs: 600, hitChance: (a, b) => a / (a + b),
  rollPlayerDamage: x => x < 0.25 ? 2 : 3,
  rollMonsterDamage: (_, x) => 1 + Math.floor(x * 2),
};

test('conditional overkill, misses and carried attack progress all affect time', () => {
  const rate = attackRate(game, monster, combat);
  assert.equal(rate.hitChance, 0.5);
  assert.equal(rate.attacksPerKill, 2.5);
  assert.equal(rate.secondsPerKill, 3.75);
  assert.equal(rate.killsPerHour, 960);
  assert.equal(rate.minHit, 2);
});

test('a lethal player hit cancels the enemy attack on the same tick', () => {
  const rules = {...game, hitChance: () => 1, rollPlayerDamage: () => 3};
  const player = {...combat, baseAttackTicks: 4, attackProgressPerTick: 1000, maxHp: 20, evasion: 0, damageReduction: 0};
  assert.equal(encounter(rules, monster, player).enemyAttacksPerKill, 0);
  assert.equal(encounter(rules, {...monster, hp: 6}, player).enemyAttacksPerKill, 1);
  assert.equal(encounter(rules, {...monster, hp: 6}, {...player, attackProgressPerTick: 1600}).enemyAttacksPerKill, 1);
});

test('fractional tick phases change the chance of taking a blow', () => {
  const player = {...combat, baseAttackTicks: 5, attackProgressPerTick: 1100, maxHp: 20, evasion: 0, damageReduction: 0};
  const result = encounter({...game, hitChance: () => 1, rollPlayerDamage: () => 3}, monster, player);
  assert.ok(Math.abs(result.enemyAttacksPerKill - 6 / 11) < 1e-10);
  assert.equal(result.enemyMaxHit, 2);
});

test('invalid rules and invalid timing cannot look like a successful hunt', () => {
  assert.throws(() => attackRate(game, monster, {...combat, baseAttackTicks: 0}), /baseAttackTicks/);
  assert.throws(() => attackRate({...game, rollPlayerDamage: () => NaN}, monster, combat), /damage/);
  assert.throws(() => attackRate(game, {...monster, armour: 4}, combat), /unsupported/);
  assert.equal(attackRate(game, monster, {...combat, accuracy: 0}).status, 'unreachable');
});

test('dispersed stopping times use residual HP over a cycle, not the same final swing in every run', () => {
  const rules = { ...game, hitChance: () => 1, rollPlayerDamage: () => 1 };
  const player = { ...combat, maxHp: 10, damageReduction: 0, evasion: 10 };
  const fight = encounter(rules, { ...monster, hp: 5 }, player);
  // Stopping after 7 through 16 swings spans two full cycles. The counts of
  // completed kills are 1,1,1,2,2,2,2,2,3,3, with mean 1.9.
  const progress = completed(fight, 11.5, true);
  assert.ok(Math.abs(progress.kills - 1.9) < 1e-12);
  for (const mass of progress.remaining.slice(1)) assert.ok(Math.abs(mass - 0.2) < 1e-12);
});
