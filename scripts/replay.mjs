import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { compileGameFile } from '../src/game-file.js';
import { createCombatModel } from '../src/index.js';
import { resolveRoute } from '../src/routes.js';
import { loadNative } from './native.mjs';

const usage = 'node scripts/replay.mjs <snapshot.js> [seed-count] [start-seed]';
const [snapshot, count = '16', first = '1'] = process.argv.slice(2);
if (snapshot === '--help') {
  console.log(usage + '\nDefaults: 16 seeds, starting at 1, one hour per trial.');
  process.exit(0);
}
if (!snapshot || process.argv.length > 5 || !/^\d+$/.test(count) || !/^\d+$/.test(first)
    || Number(count) < 1 || Number(first) + Number(count) > 2 ** 32) throw Error(usage);

const source = readFileSync(snapshot, 'utf8');
const native = loadNative(source);
const compiled = compileGameFile(source);
assert.deepEqual(compiled.diagnostics, []);
assert.deepEqual(compiled.source, native.source);
const { gameFile } = await import('data:text/javascript;base64,' + Buffer.from(compiled.code).toString('base64'));
const model = createCombatModel(gameFile);
const seeds = Array.from({ length: Number(count) }, (_, i) => Number(first) + i);
const builds = [
  { monsterId: 3, weapon: 110, food: 61 },
  { monsterId: 4, weapon: 145, food: 60, haste: true },
  { monsterId: 16, weapon: 150, food: 60 },
  { monsterId: 7, weapon: 394, food: 63 },
  { monsterId: 4, weapon: 157, food: null },
  { monsterId: 13, weapon: 395, food: 65 },
];
const metrics = ['kills', 'attacks', 'xp', 'food', 'restocks', 'movingTicks', 'deaths',
  'combatTicks', 'drinkingTicks', 'enemyAttacks', 'incomingDamage', 'elapsedTicks'];
const continuousKills = 250;

function scenario({ monsterId, weapon, food, haste }) {
  const zone = native.world.zones.find(entry => entry.monsterId === monsterId);
  const context = { ...native.createContext(native.world, 0), hypothetical: true };
  const bank = native.homeBank(context, native.combatTargetTile(zone, 1));
  const player = native.createPlayer(1, 'offline', bank.x, bank.y, native.predictionStartTick);
  for (const skill of ['melee', 'ranged', 'magic', 'defence', 'hitpoints']) player.skills[skill] = native.levelXp(99);
  player.homeBank = bank.id;
  player.equipment.weapon = weapon;
  player.unlimitedBank = true;
  player.eatAt = food ? 0.5 : 0;
  player.foodItemId = food;
  player.foodPerTrip = 5;
  if (food) player.bank[food] = 100000;
  if (haste) {
    player.brews.haste = Number.MAX_SAFE_INTEGER;
    player.brewTier.haste = 4;
  }
  const p = native.preparedPlayer(player, context);
  const xp = native.combatXpMultipliers(p, context, p.lastTick);
  const character = {
    combat: {
      style: native.style(p), accuracy: native.accuracy(p), armourMultiplier: native.armourMultiplier(p),
      maxHit: native.maxHit(p), baseAttackTicks: native.baseAttackTicks(p),
      attackProgressPerTick: native.attackProgressPerTick(p), evasion: native.evasion(p),
      maxHp: native.maxHp(p), damageReduction: native.damageReduction(p, p.lastTick),
      ironman: false, luck: 0, rarityMultiplier: 1, goldMultiplier: 1,
      xpMultiplier: xp.xpMult, defenceXpMultiplier: xp.guardMult, hitpointsXpMultiplier: xp.lifeMult,
    },
    movement: { strideSpeed: native.strideSpeed(p), playerId: p.id },
    food: food ? {
      itemId: food, healing: native.foodHealing(p, food), perTrip: native.foodLimit(p), eatAt: p.eatAt,
    } : { eatAt: 0, restTicksPerHp: 8 },
    potions: haste ? [native.withRarity(227, p.brewTier.haste)] : [],
  };
  return { player, zone, character };
}

function continuous({ player, zone, character }, seed) {
  const context = { ...native.createContext(native.world, seed), hypothetical: true };
  const p = native.preparedPlayer(player, context);
  Object.assign(p, native.combatTargetTile(zone, p.id));
  p.eatAt = 0;
  let attacks = 0, kills = 0, ticks = 0;
  while (kills < continuousKills) {
    if (++ticks > 1000000) throw Error('Continuous combat did not finish');
    p.hp = character.combat.maxHp;
    const events = [];
    native.fightZone(p, context, zone, ++p.lastTick, events);
    for (const event of events) {
      if (event.kind === 'hit' && event.by === 'player') attacks++;
      if (event.kind === 'killed') kills++;
      if (event.kind === 'levelUp') throw Error('Unexpected level change in fixed build');
    }
  }
  return { seed, ticks, attacks, kills, attacksPerKill: attacks / kills, secondsPerKill: ticks * native.tickMs / 1000 / kills };
}

function trial({ player, zone }, route, seed) {
  const context = { ...native.createContext(native.world, seed), hypothetical: true };
  const p = native.preparedPlayer(player, context);
  assert.ok(native.startFight(p, context, zone.id));
  const initial = { ...p.skills };
  const result = { seed, ...Object.fromEntries(metrics.map(key => [key, 0])) };
  let gap = 0, visitedSupply = false;
  for (let t = 1; t <= 3600000 / native.tickMs; t++) {
    result.elapsedTicks = t;
    if (p.activity === 'working') {
      // Natural healing can cancel a pending trip before the character leaves the zone.
      if (!result.combatTicks) assert.equal(gap, route.startTicks);
      else if (visitedSupply) assert.equal(gap, route.refillTicks);
      gap = 0;
      visitedSupply = false;
      result.combatTicks++;
    } else if (p.activity === 'drinking') {
      visitedSupply = true;
      result.drinkingTicks++;
    } else {
      if (p.activity === 'banking') visitedSupply = true;
      if (p.activity === 'walking') result.movingTicks++;
      gap++;
    }
    const events = [];
    native.tick(p, context, p.lastTick + 1, events);
    for (const event of events) {
      if (event.kind === 'hit' && event.by === 'player') result.attacks++;
      if (event.kind === 'hit' && event.by === 'monster') {
        result.enemyAttacks++;
        result.incomingDamage += event.damage;
      }
      if (event.kind === 'killed') result.kills++;
      if (event.kind === 'ate') result.food++;
      if (event.kind === 'withdrew') result.restocks++;
      if (event.kind === 'died') result.deaths++;
      if (event.kind === 'levelUp') throw Error('Unexpected level change in fixed build');
    }
    if (t % native.predictionChunkTicks === 0 && (p.hp <= 0 || !p.route)) break;
  }
  result.xp = Object.keys(initial).reduce((sum, skill) => sum + (p.skills[skill] - initial[skill]), 0);
  return result;
}

function summary(trials, estimate, keys) {
  assert.equal(estimate.status, 'ok');
  const comparison = {};
  for (const key of keys) {
    const mean = trials.reduce((sum, row) => sum + row[key], 0) / trials.length;
    const predicted = key === 'combatTicks' ? estimate.activityTicks.working
      : key === 'drinkingTicks' ? estimate.activityTicks.recovery
        : estimate[key === 'deaths' ? 'deathProbability' : key];
    assert.ok(Number.isFinite(predicted), 'Missing estimate: ' + key);
    comparison[key] = { mean, predicted, difference: predicted - mean };
  }
  return comparison;
}

function compare(build) {
  const setup = scenario(build);
  const task = { monsterId: build.monsterId, hours: 1 };
  const { character } = setup;
  const monster = gameFile.monsters.find(entry => entry.id === task.monsterId);
  const route = resolveRoute(gameFile, monster, character.movement, !!build.food);
  const rate = model.estimateCombatRate({ character, task });
  const standing = seeds.map(seed => continuous(setup, seed));
  const estimate = model.estimateCombat({ character, task });
  const trials = seeds.map(seed => trial(setup, route, seed));
  return {
    build, character, task, route,
    continuous: { comparison: summary(standing, rate, ['attacksPerKill', 'secondsPerKill']), trials: standing },
    estimate, comparison: summary(trials, estimate, metrics), trials,
  };
}

const results = builds.map(compare);
const directory = '.test-artifacts/game-' + native.source.sourceVersion + '-native';
mkdirSync(directory, { recursive: true });
const output = directory + '/combat-' + seeds.at(0) + '-' + seeds.at(-1) + '.json';
const report = { source: native.source, level: 99, startTick: native.predictionStartTick, tickMs: native.tickMs, results };
writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.table(results.map(({ build, comparison }) => ({
  monster: build.monsterId, weapon: build.weapon, nativeKills: comparison.kills.mean,
  estimatedKills: comparison.kills.predicted, nativeFood: comparison.food.mean, estimatedFood: comparison.food.predicted,
})));
console.log(output);
