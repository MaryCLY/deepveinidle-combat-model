import test from 'node:test';
import assert from 'node:assert/strict';
import { createCombatModel } from '../src/index.js';

const monster = {
  id: 1, hp: 6, defence: 0, attack: 10, speed: 20, maxHit: 3,
  level: 5, xp: 8, gold: [5, 5], drop: 17, bonus: { itemId: 18, chance: 0.1 },
};
const thresholds = { uncommon: 0.5, rare: 0.25, epic: 0.1, legendary: 0.01 };
const game = {
  tickMs: 600, monsters: [monster], predictionStartTick: 100, predictionChunkTicks: 100,
  world: { zones: [{ id: 5, monsterId: 1 }] },
  combatTargetTile: () => ({ x: 5, y: 0 }), homeBank: () => ({ id: 2, x: 0, y: 0 }),
  nearestSite: () => ({ id: 4, x: 4, y: 0 }), siteEntrance: (_, x, y) => ({ x, y }),
  walkPath: (_, x, y, dest) => ({ length: Math.abs(x - dest) }),
  hitChance: () => 1, rollPlayerDamage: (_, max) => max, rollMonsterDamage: () => 3,
  secondaryXp: () => 2, rarityThresholds: thresholds, mountRarityThresholds: thresholds,
  withRarity: (id, tier) => id + tier * 1000, itemTier: id => Math.floor(id / 1000),
  combatPetItem: () => 19, combatPetChance: 0.01, mountItemId: 21, mountChance: () => 0.01,
  voidShardItemId: 20, voidShardChance: () => 0, voidShardQuantity: () => 1,
  potions: [{ kind: 'haste', itemId: 22 }, { kind: 'gatherer', itemId: 23 }],
};
const character = {
  combat: {
    style: 'melee', accuracy: 50, armourMultiplier: 1, maxHit: 2, baseAttackTicks: 4,
    attackProgressPerTick: 1000, evasion: 10, maxHp: 10, damageReduction: 0,
    xpMultiplier: 1, defenceXpMultiplier: 1, hitpointsXpMultiplier: 1,
    luck: 0, rarityMultiplier: 1, goldMultiplier: 1, ironman: false,
  },
  food: { eatAt: 0, restTicksPerHp: 8 }, movement: { strideSpeed: 1000, playerId: 1 }, potions: [1022],
};
const task = { monsterId: 1, hours: 1 / 60 };
const model = createCombatModel(game);

test('a one-minute hunt awards partial XP but loot only for seven completed kills', () => {
  const r = model.estimateCombat({ character, task });
  assert.equal(r.durationTicks, 100);
  assert.equal(r.activityTicks.working, 92);
  assert.equal(r.attacks, 23);
  assert.equal(r.kills, 7);
  assert.equal(r.coins, 35);
  assert.deepEqual(r.bySkill, { melee: 61, defence: 15, hitpoints: 15 });
  assert.equal(r.xp, 91);
  assert.equal(r.potionItems[1022], task.hours);
  assert.deepEqual(model.estimateAll({ character, hours: task.hours }), [r]);
});

test('a trip longer than the window cannot trigger a kill, feeding or XP', () => {
  const slow = { ...character, movement: { ...character.movement, strideSpeed: 20 } };
  const r = model.estimateCombat({ character: slow, task });
  assert.equal(r.activityTicks.working, 0);
  assert.equal(r.movingTicks, 99);
  assert.deepEqual([r.kills, r.food, r.xp, r.coins], [0, 0, 0, 0]);
  assert.deepEqual(r.normalItems, {});
});

test('a lethal first enemy attack can stop combat before the first player swing', () => {
  const early = createCombatModel({ ...game, monsters: [{ ...monster, speed: 2 }] });
  const weak = { ...character, combat: { ...character.combat, maxHp: 3 } };
  const r = early.estimateCombat({ character: weak, task });
  assert.equal(r.deathProbability, 1);
  assert.equal(r.activityTicks.working, 2);
  assert.equal(r.activityTicks.waiting, 90);
  assert.equal(r.elapsedTicks, 100);
  assert.deepEqual([r.attacks, r.kills, r.xp, r.coins], [0, 0, 0, 0]);
  assert.deepEqual(r.extraItems, {});
});

test('the prediction clock advances one tick before the first event, current windows use the supplied epoch', () => {
  const hot = createCombatModel({
    ...game,
    hotSkill: tick => tick < 101 ? { skill: 'other', until: 101 }
      : { skill: 'combat', kind: 'xp', mult: 1.5, until: 201 },
  });
  const inGame = hot.estimateCombat({ character, task, environment: { hot: 'game' } });
  assert.deepEqual(inGame.windows, [{ from: 0, until: 100, kind: 'xp', bonus: 0.5 }]);
  assert.deepEqual(inGame.bySkill, { melee: 92, defence: 23, hitpoints: 23 });
  const environment = { hot: 'current', now: Date.UTC(2026, 0, 1) + 60000, scholarBonus: 0.25 };
  const current = hot.estimateCombat({ character, task, environment });
  assert.deepEqual(current.windows, [{ from: 1, until: 100, kind: 'xp', bonus: 0.75 }]);
  assert.equal(current.bySkill.melee, 107);
});

test('invalid potion choices, time, missing multipliers and unknown targets are rejected', () => {
  const run = (options = {}) => model.estimateCombat({ character, task, ...options });
  for (const potions of [[23], [22, 1022], [27]]) {
    assert.throws(() => run({ character: { ...character, potions } }), /potion/);
  }
  for (const hours of [0, NaN, 1 / 120, 1.234]) assert.throws(() => run({ task: { ...task, hours } }), /hours/);
  assert.throws(() => run({ task: { monsterId: 99, hours: 1 } }), /monsterId/);
  assert.throws(() => run({ environment: { hot: 'current' } }), /hot time/);
  assert.throws(() => run({ character: { ...character, combat: { ...character.combat, luck: NaN } } }), /luck/);
});

test('drinking clears unfinished attack progress even when the monster survives each trip', () => {
  // With 4 HP the character must drink after every 3-damage hit. A two-tick
  // foe always forces a trip before the four-tick weapon finishes charging.
  const early = createCombatModel({ ...game, monsters: [{ ...monster, speed: 2 }] });
  const fragile = { ...character, combat: { ...character.combat, maxHp: 4 } };
  const r = early.estimateCombat({ character: fragile, task });
  assert.ok(r.activityTicks.recovery > 0);
  assert.equal(r.deathProbability, 0);
  assert.deepEqual([r.attacks, r.kills, r.xp], [0, 0, 0]);
});

test('a long food buff starts only after the first meal', () => {
  const rules = { ...game, monsters: [{ ...monster, hp: 200, speed: 8 }],
    rollMonsterDamage: () => 1, foodBuff: () => ({ ticks: 1000 }) };
  const meals = { itemId: 1007, eatAt: 0.5, healing: 5, perTrip: 10, fedMaxHit: 4 };
  const r = createCombatModel(rules).estimateCombat({ character: { ...character, food: meals }, task });
  // Five blows at eight ticks, in an 89-tick fight.
  assert.equal(r.food, 2);
  assert.ok(Math.abs(r.fedUptime - 49 / 89) < 1e-8);
});

test('changing mastery XP, rarity or movement reuses only the common fight data', () => {
  let pathCalls = 0, rolls = 0;
  const batch = createCombatModel({
    ...game,
    rollPlayerDamage: (...args) => { rolls++; return game.rollPlayerDamage(...args); },
    walkPath: (...args) => { pathCalls++; return game.walkPath(...args); },
  });
  const prior = batch.estimateCombat({ character, task });
  const calls = { pathCalls, rolls };
  prior.activityTicks.working = 0;
  prior.route.startTicks = 100;
  const combat = { ...character.combat, xpMultiplier: 2, rarityMultiplier: 2 };
  const next = batch.estimateCombat({ character: { ...character, combat }, task });
  assert.deepEqual({ pathCalls, rolls }, calls);
  assert.equal(next.activityTicks.working, 92);
  assert.equal(next.route.startTicks, 8);
  assert.equal(next.bySkill.melee, 123);
  assert.equal(next.rareItems[18], 2 * prior.rareItems[18]);
  const movement = { ...character.movement, strideSpeed: 500 };
  const moved = batch.estimateCombat({ character: { ...character, movement }, task });
  assert.equal(moved.movingTicks, 10);
  assert.equal(rolls, calls.rolls);
  assert.throws(() => batch.estimateCombat({ character: { ...character, combat: { ...combat, maxHit: '2' } }, task }), /maxHit/);
});

test('damage reduction starts after the triggering hit and protects subsequent meals', () => {
  const rooted = createCombatModel({
    ...game, monsters: [{ ...monster, hp: 200, speed: 4, maxHit: 6 }],
    rollMonsterDamage: (_, u, d, scale) => Math.max(1, Math.floor(d * scale)),
    rootedDuration: () => 10000,
  });
  const meal = { itemId: 170, eatAt: 0.5, healing: 1, perTrip: 28, rootedDamageReduction: 0.85 };
  const r = rooted.estimateCombat({ character: { ...character, food: meal }, task });
  // First hit takes 6 HP, then every one-point hit triggers another meal.
  assert.equal(r.deathProbability, 0);
  assert.equal(r.food, 22);
  assert.ok(Math.abs(r.rootedUptime - 85 / 89) < 1e-8);
});

test('a hot period changes only the attacks or kills inside its boundaries', () => {
  function upTo(ticks, kind) {
    const until = game.predictionStartTick + 1 + ticks;
    return createCombatModel({
      ...game,
      hotSkill: at => at < until ? { skill: 'combat', kind, mult: 2, until } : { skill: 'other', until: 300 },
    }).estimateCombat({ character, task, environment: { hot: 'game' } });
  }
  const ordinary = model.estimateCombat({ character, task });
  assert.equal(upTo(11, 'xp').xp, ordinary.xp);
  // First attack at tick 12, 2 out of 6 HP. Double XP changes rounded melee gain from 3 to 5.
  assert.equal(upTo(12, 'xp').bySkill.melee, ordinary.bySkill.melee + 2);
  assert.deepEqual(upTo(19, 'rarity').normalItems, ordinary.normalItems);
  const hot = upTo(20, 'rarity');
  assert.equal(hot.normalItems[17], 3);
  assert.ok(Math.abs(hot.rareItems[18] - 0.8) < 1e-12);
});

test('hot boundaries reuse the same buffed fight and do not change total activity', () => {
  let checks = 0;
  const scenarios = createCombatModel({
    ...game, monsters: [{ ...monster, hp: 20, speed: 4 }],
    hotSkill: at => ({ until: at + 10, kind: 'xp', mult: 1.25, skill: 'combat' }),
    foodBuff: () => { checks++; return { ticks: 300 }; },
  });
  const meals = { itemId: 1007, eatAt: 0.5, healing: 5, perTrip: 10, fedMaxHit: 4 };
  const input = { character: { ...character, food: meals }, task };
  const base = scenarios.estimateCombat(input);
  const hot = scenarios.estimateCombat({ ...input, environment: { hot: 'game' } });
  assert.equal(checks, 1);
  assert.deepEqual(hot.activityTicks, base.activityTicks);
  assert.equal(hot.kills, base.kills);
  assert.ok(hot.xp > base.xp);
});

test('early deaths preserve rare kills, carried progress and experience before the fatal blow', () => {
  const short = createCombatModel({
    ...game, monsters: [{ ...monster, speed: 2, hp: 4 }],
    hitChance: accuracy => accuracy === 50 ? 1 : 0.5,
  });
  const weak = {
    ...character, combat: { ...character.combat, maxHp: 3 },
    food: { itemId: 7, healing: 3, eatAt: 0.5, perTrip: 5 },
  };
  const r = short.estimateCombat({ character: weak, task: { ...task, hours: 1 } });
  // A lethal blow can arrive at tick 2, 4 or 6. At tick 4 the player hits first.
  // Missing all three (1/8) permits a kill at tick 8 and starts a new fight.
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' vs ' + expected);
  close(r.kills, 1 / 7);
  close(r.coins, 5 / 7);
  close(r.attacks, 5 / 7);
  close(r.enemyAttacks, 2);
  close(r.incomingDamage, 3);
  close(r.activityTicks.working, 30 / 7);
  close(r.xp, 30 / 7);
  close(r.extraTicks + r.activityTicks.working, r.elapsedTicks);
});

test('kills before the first enemy swing restart the enemy timer until the player misses', () => {
  const quick = createCombatModel({
    ...game, monsters: [{ ...monster, hp: 2, speed: 5 }],
    hitChance: accuracy => accuracy === 50 ? 0.5 : 1,
  });
  const weak = {
    ...character, combat: { ...character.combat, maxHp: 3 },
    food: { itemId: 7, healing: 3, eatAt: 0.5, perTrip: 5 },
  };
  const r = quick.estimateCombat({ character: weak, task: { ...task, hours: 1 } });
  // Every hit at tick 4 kills, a miss permits the enemy's lethal blow at tick 5.
  assert.ok(Math.abs(r.kills - 1) < 1e-10);
  assert.ok(Math.abs(r.attacks - 2) < 1e-10);
  assert.ok(Math.abs(r.activityTicks.working - 9) < 1e-10);
});

test('each hot clock combines scholar with the window multiplier before per-kill XP rounding', () => {
  const bonus = createCombatModel({
    ...game, monsters: [{ ...monster, hp: 2, xp: 165 }],
    hotSkill: () => ({ kind: 'xp', mult: 1.2, skill: 'combat', until: 300 }),
  });
  const trained = { ...character, combat: { ...character.combat, xpMultiplier: 1.2 } };
  const xp = (hot, scholarBonus) => bonus.estimateCombat({
    character: trained, task, environment: { hot, scholarBonus, now: Date.UTC(2026, 0, 1) },
  }).bySkill.melee;
  // All 23 strikes kill. Rounding after combining the bonuses gives a
  // different integer on the exact half-point in the two Lab schedules.
  assert.equal(xp('current', 1 / 30), 23 * 237);
  assert.equal(xp('current', 0.1), 23 * 248);
  assert.equal(xp('game', 0.1), 23 * 247);
});
