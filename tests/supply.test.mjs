import test from 'node:test';
import assert from 'node:assert/strict';
import { encounter } from '../src/attack.js';
import { trip } from '../src/supply.js';
import { supplyWindow } from '../src/renewal.js';

const route = {startWalkTicks: 5, startTicks: 11, outboundTicks: 4, returnTicks: 4, refillTicks: 16};
const fight = {ticksPerKill: 20, enemyAttacksPerKill: 3, enemyHitChance: 1,
  playerOnlyPerKill: 3, enemyDamage: [[4, 1]]};
const food = {itemId: 7, healing: 2, perTrip: 4, eatAt: 0.5};

test('a separate player attack allows a second meal before the next blow', () => {
  const result = trip(fight, 8, food, route);
  // 8 -> 4 -> 6, then 6 -> 2 -> 4 -> 6, then 6 -> 2 -> 4 and restock.
  assert.equal(result.death, 0);
  assert.equal(result.fieldFood, 4);
  assert.equal(result.working, 20);
  const simultaneous = trip({...fight, playerOnlyPerKill: 0}, 8, food, route);
  assert.equal(simultaneous.death, 1);
  assert.equal(simultaneous.fieldFood, 2);
});

test('lethal damage precedes eating and does not start a second trip', () => {
  const outcome = supplyWindow({...fight, enemyDamage: [[8, 1]]}, 8, food, route, 6000);
  assert.equal(outcome.deathProbability, 1);
  assert.equal(outcome.food, 0);
  assert.equal(outcome.restocks, 1);
  assert.equal(outcome.movingTicks, route.startWalkTicks);
  assert.ok(outcome.elapsedTicks < 20);
});

test('no enemy attacks means no extra food, banking or recovery', () => {
  const outcome = supplyWindow({...fight, enemyAttacksPerKill: 0}, 8, food, route, 6000);
  assert.equal(outcome.food, 0);
  assert.equal(outcome.restocks, 1);
  assert.equal(outcome.extraTicks, route.startTicks);
  assert.equal(outcome.activityTicks.working, 5989);
});

test('fountain recovery begins at one third HP and stops on returning to full', () => {
  const fountain = {eatAt: 0, restTicksPerHp: 8};
  const result = trip(fight, 12, fountain, route);
  assert.equal(result.nextHp, 12);
  assert.ok(result.drinking > 57 && result.drinking < 64);
  assert.ok(Math.abs(result.working - 2 / 3 * 20) < 1e-12);
  assert.equal(result.fieldFood + result.bankFood, 0);
});

test('the first meal and the return to the bank occur at separate thresholds', () => {
  const steady = { ...fight, speed: 4, interval: 4, enemyAttacksPerKill: 5, playerOnlyPerKill: 0, enemyDamage: [[1, 1]] };
  const light = { ...food, perTrip: 1 };
  const at = ticks => supplyWindow(steady, 8, light, route, route.startTicks + ticks);
  // Taking four damage triggers the first meal. Two more hits trigger travel.
  assert.equal(at(15).food, 0);
  assert.equal(at(16).food, 1);
  assert.equal(at(28).restocks, 1);
  assert.equal(at(28).activityTicks.working, 24);
  assert.equal(at(28).movingTicks, route.startWalkTicks + 2);
  assert.equal(at(32).restocks, 2);
  // Eight travel/transition ticks give an 8% chance of saving the last bank meal.
  assert.equal(at(32).food, 3 - 0.08);
});

test('a hunt ending before the first enemy attack cannot include damage or death', () => {
  const hard = { ...fight, speed: 5, interval: 6, enemyDamage: [[8, 1]] };
  const r = supplyWindow(hard, 8, food, route, route.startTicks + 4);
  assert.equal(r.deathProbability, 0);
  assert.equal(r.activityTicks.working, 4);
});

test('the first two blows of a fight allow two intervening meals before the lethal hit', () => {
  const rules = {
    tickMs: 600, hitChance: () => 1, rollPlayerDamage: () => 1, rollMonsterDamage: () => 8,
  };
  const monster = { hp: 6, attack: 5, defence: 2, speed: 5, maxHit: 8 };
  const player = {
    accuracy: 20, maxHp: 11, evasion: 10, armourMultiplier: 1, damageReduction: 0,
    maxHit: 1, baseAttackTicks: 3, attackProgressPerTick: 1000,
  };
  const result = trip(encounter(rules, monster, player), 11, { ...food, healing: 1 }, route);
  // At tick 5 the character goes from 11 to 3 HP, then eats at ticks 5, 6 and 9.
  // Tick 10 is fatal. Later intervals in a full kill have fewer chances to eat.
  assert.equal(result.death, 1);
  assert.equal(result.fieldFood, 3);
  assert.equal(result.working, 10);

  // With a 50% miss chance the first hit has phase probabilities 4/7,
  // 2/7 and 1/7. Phases 2 and 3 need a miss to finish the third meal.
  const misses = { ...rules, hitChance: accuracy => accuracy === 20 ? 1 : 0.5 };
  const unlucky = trip(encounter(misses, monster, player), 11, { ...food, healing: 1 }, route);
  assert.ok(Math.abs(unlucky.fieldFood - (3 * 4 / 7 + 2.5 * 3 / 7)) < 1e-10);
});
