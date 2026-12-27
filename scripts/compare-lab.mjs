import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadLab } from './lab-scenario.mjs';
import { estimateLevelSegments } from './lab-growth.mjs';

const [root, count = '8', first = '1', mode] = process.argv.slice(2);
if ((mode && !['--risk', '--early'].includes(mode)) || process.argv.length > 6) throw Error('Expected <lab-directory> [count] [first] [--risk|--early]');
// Fixed subset with observed deaths from the 50001–50640 comparison.
const risks = { melee: [11, 12, 13], ranged: [11, 12, 13], magic: [7, 10, 11, 12, 13] };
const riskOnly = mode === '--risk';
const earlyOnly = mode === '--early';
const {
  lab, labVersion, game, model, source, seeds, close, snapshot, labPrices,
  defaults, preset, calculate, createScenario, simulateMonster, simulationTick,
} = await loadLab(root, count, first);
const { createCombatExpectation } = await lab('shared/combat/combat-expectation.js');
const { estimateWorkUpgrade } = await lab('components/work-upgrade.js');
const { valueCombatRewards } = await lab('shared/prices/item-prices.js');
const { collectionScore } = await lab('pages/mastery/mastery-optimizer.js');

function checkObjectives(state, character, monster) {
  const prices = labPrices(state, monster);
  const result = model.estimateCombat({ character, task: { monsterId: monster.id, hours: 24 } });
  const { player, context } = createScenario(state, monster);
  const unit = { coins: 0, normalItems: {}, rareItems: {}, extraItems: {} };
  const perAttack = { extraItems: {} };
  const expectation = createCombatExpectation(monster);
  expectation.kill(unit, player, context, game.predictionStartTick + 1);
  expectation.attack(perAttack, player);
  close(result.coins, unit.coins * result.kills);
  for (const key of ['normalItems', 'rareItems', 'extraItems']) {
    const ids = new Set([...Object.keys(unit[key]), ...Object.keys(perAttack[key] ?? {}), ...Object.keys(result[key])]);
    for (const id of ids) {
      const expected = (unit[key][id] ?? 0) * result.kills + (perAttack[key]?.[id] ?? 0) * result.attacks;
      close(result[key][id] ?? 0, expected);
    }
  }
  const valued = valueCombatRewards(result, prices, {
    rewards: id => prices[id], consumables: id => ({ price: game.vendorPrice(id) }),
  });
  close(valued.profit, valued.totalIncome - valued.foodCost - valued.potionCost);
  if (result.deathProbability === 0) {
    for (const [skill, xp] of Object.entries(result.bySkill)) {
      const level = state.levels[skill];
      const upgrade = estimateWorkUpgrade({
        xp, completed: result.kills, elapsedTicks: result.durationTicks,
        cost: valued.consumableCost, profit: valued.profit,
      }, game.levelXp(level), game.levelXp(level + 1));
      assert.ok(upgrade.count > 0 && upgrade.totals.every(Number.isFinite));
    }
  }
  close(result.xp, Object.values(result.bySkill).reduce((x, y) => x + y, 0));
  return {
    combatIncome: valued.totalIncome, combatCollection: collectionScore(result),
    combatXp: result.xp, deathProbability: result.deathProbability,
  };
}

const metrics = ['kills', 'attacks', 'xp', 'deaths', 'food', 'restocks', 'movingTicks', 'coins', 'elapsedTicks', 'extraTicks'];
function compare(state, monster, result, now) {
  const trials = seeds.map(seed => {
    const actual = simulateMonster(state, monster, { seed, now });
    assert.equal(result.homeBank, actual.homeBank);
    assert.deepEqual(result.potionItems, actual.potionItems);
    const subset = Object.fromEntries(metrics.map(key => [key, actual[key]]));
    return { seed, ...subset, collection: collectionScore(actual), bySkill: actual.bySkill, activityTicks: actual.activityTicks };
  });
  const comparison = {};
  for (const key of [...metrics, 'collection']) {
    const mean = trials.reduce((sum, t) => sum + t[key], 0) / trials.length;
    const predicted = key === 'collection' ? collectionScore(result) : result[key === 'deaths' ? 'deathProbability' : key];
    assert.ok(Number.isFinite(predicted) && Number.isFinite(mean), key);
    comparison[key] = { mean, predicted, difference: predicted - mean };
  }
  for (const category of ['bySkill', 'activityTicks']) {
    for (const [key, predicted] of Object.entries(result[category])) {
      const mean = trials.reduce((sum, t) => sum + (t[category][key] ?? 0), 0) / trials.length;
      comparison[category + '.' + key] = { mean, predicted, difference: predicted - mean };
    }
  }
  close(result.extraTicks + result.activityTicks.working, result.elapsedTicks);
  return { comparison, trials };
}

const rows = [];
for (const style of earlyOnly ? [] : ['melee', 'ranged', 'magic']) {
  const state = preset(style);
  Object.assign(state.manual, { hotSetting: 'off', simulationHours: 1 });
  const character = snapshot(state);
  const results = model.estimateAll({ character, hours: 1 });
  const { stats, rows: enemies } = calculate(state);
  const targets = riskOnly ? game.monsters.filter(m => risks[style].includes(m.id)) : game.monsters;
  for (const monster of targets) {
    const result = results.find(r => r.monsterId === monster.id);
    const enemy = enemies.find(r => r.id === monster.id);
    close(result.minHit, stats.minHit);
    close(result.attackSeconds, stats.seconds);
    close(result.maxHit, enemy.max);
    close(result.hitChance, enemy.chance);
    close(result.enemyMaxHit, enemy.enemyMax);
    close(result.enemyHitChance, enemy.enemyChance);
    const objectives = checkObjectives(state, character, monster);
    const { comparison, trials } = compare(state, monster, result);
    rows.push({ style, character, monsterId: monster.id, objectives, estimate: result, comparison, trials });
  }
  console.log(style, targets.length, 'monsters: stats, banks, valuation and objective fields checked');
}
// Exercise real settings outside the three defaults. Freeze skill levels high
// enough to avoid leveling on the short runs. Lab still controls all prices.
const variants = mode ? [] : [
  { style: 'ranged', monsterId: 20, food: { id: 64, tier: 2 } },
  { style: 'magic', monsterId: 6, food: { id: 174, tier: 1 }, manual: { foodPerTrip: 10, foodRule: 1 } },
  { style: 'melee', monsterId: 3, food: { id: 67, tier: 4 } },
  { style: 'magic', monsterId: 4, manual: { foodRule: 3, perks: { rest: 2 } } },
  { style: 'ranged', monsterId: 5, manual: { ironman: true, foodRule: 2, hotSetting: 'current', worldRarity: 60 },
    nowTick: 1029000, brews: { hunter: 2, abyssal: 1, swift: 2, haste: 4 } },
  { style: 'melee', monsterId: 6, manual: { hotSetting: 'current', weeklyXp: 15, guildXp: 5, blessing: true },
    nowTick: 1047000, brews: { nourish: 3, warrior: 4, elixir: 3 } },
  { style: 'magic', monsterId: 13, food: { id: 175, tier: 0 }, eatAt: 60 },
  { style: 'ranged', monsterId: 7, manual: { hotSetting: 'game', simulationHours: 24 } },
].map(spec => {
  const state = preset(spec.style);
  for (const key of Object.keys(state.levels)) state.levels[key] = 99;
  Object.assign(state.manual, { hotSetting: 'off', simulationHours: 1 }, spec.manual);
  Object.assign(state.brews, spec.brews);
  if (spec.food) state.food = spec.food;
  if (spec.eatAt) state.eatAt = spec.eatAt;
  const character = snapshot(state);
  const task = { monsterId: spec.monsterId, hours: state.manual.simulationHours };
  const now = Date.UTC(2026, 0, 1) + (spec.nowTick ?? game.predictionStartTick) * game.tickMs;
  const environment = { hot: state.manual.hotSetting, now };
  const result = model.estimateCombat({ character, task, environment });
  const monster = game.monsters.find(m => m.id === spec.monsterId);
  const trial = compare(state, monster, result, now);
  console.log(spec.style, spec.monsterId, task.hours, 'hours, kills', trial.comparison.kills);
  return { spec, task, character, environment, estimate: result, ...trial };
});

// Restore skill totals after each attack to isolate the model's fixed-attribute
// assumption from the effect of leveling during the same hunt.
function frozenTrial(state, monster, seed) {
  const { player, context, durationTicks } = createScenario(state, monster, { seed });
  let p;
  game.predict(player, context, prepared => {
    p = prepared;
    return false;
  });
  const zone = game.world.zones.find(z => z.monsterId === monster.id);
  assert.ok(game.startFight(p, context, zone.id));
  const initial = { ...p.skills };
  const totals = { kills: 0, attacks: 0, enemyAttacks: 0, food: 0, xp: 0, deaths: 0 };
  for (let i = 1; i <= durationTicks; i++) {
    const events = [];
    simulationTick(p, context, game.predictionStartTick + i, events);
    for (const e of events) {
      if (e.kind === 'ate') totals.food++;
      if (e.kind === 'killed') totals.kills++;
      if (e.kind === 'hit' && e.by === 'player') {
        totals.attacks++;
        for (const key of [state.style, 'defence', 'hitpoints']) {
          totals.xp += p.skills[key] - initial[key];
          p.skills[key] = initial[key];
        }
      }
      if (e.kind === 'hit' && e.by === 'monster') totals.enemyAttacks++;
      if (e.kind === 'died') totals.deaths++;
    }
    if (totals.deaths) break;
  }
  return { seed, ...totals };
}

function checkLevels() {
  const state = defaults();
  for (const key of Object.keys(state.levels)) state.levels[key] = 10;
  state.style = 'melee';
  state.gear.weapon = { id: 110, tier: 0, plus: 0 };
  state.food = { id: 62, tier: 0 };
  Object.assign(state.manual, { simulationHours: 1, hotSetting: 'off' });
  const monster = game.monsters.find(m => m.id === 2);
  const character = snapshot(state);
  const fixed = model.estimateCombat({ character, task: { monsterId: monster.id, hours: 1 } });
  const frozen = seeds.map(seed => frozenTrial(state, monster, seed));
  assert.ok(frozen.every(row => !row.deaths));
  const growth = estimateLevelSegments({ model, game, state, snapshot, monsterId: monster.id });
  const { trials } = compare(state, monster, fixed);
  assert.ok(growth.parts.length > 1);
  close(growth.parts.reduce((sum, p) => sum + p.share, 0), 1);
  const comparison = {};
  for (const key of Object.keys(growth.totals)) {
    const average = group => group.reduce((sum, row) => sum + row[key], 0) / group.length;
    comparison[key] = { fixed: fixed[key], frozen: average(frozen), segmented: growth.totals[key], lab: average(trials) };
  }
  console.table(comparison);
  return { character, monsterId: monster.id, parts: growth.parts, comparison, frozen, trials };
}

// Small health pools make the first few attacks important. Compare rare kills
// and partial experience without allowing skill gains to change the build.
function checkEarly(level, ids) {
  const state = defaults();
  state.style = 'melee';
  if (level === 10) {
    for (const key of Object.keys(state.levels)) state.levels[key] = level;
    state.gear.weapon = { id: 110, tier: 0, plus: 0 };
    state.food = { id: 62, tier: 0 };
  }
  Object.assign(state.manual, { simulationHours: 1, hotSetting: 'off' });
  const character = snapshot(state);
  for (const monsterId of ids) {
    const monster = game.monsters.find(m => m.id === monsterId);
    const task = { monsterId, hours: 1 };
    const estimate = model.estimateCombat({ character, task });
    const trials = seeds.map(seed => frozenTrial(state, monster, seed));
    const comparison = {};
    for (const key of ['kills', 'attacks', 'enemyAttacks', 'food', 'xp', 'deaths']) {
      const mean = trials.reduce((total, row) => total + row[key], 0) / trials.length;
      const predicted = estimate[key === 'deaths' ? 'deathProbability' : key];
      assert.ok(Number.isFinite(predicted) && Number.isFinite(mean), key);
      comparison[key] = { mean, predicted, difference: predicted - mean };
    }
    rows.push({ level, character, task, estimate, trials, comparison });
    console.log(level, monsterId, 'mean vs predicted kills', comparison.kills.mean, estimate.kills);
  }
}
if (earlyOnly) {
  checkEarly(1, [3, 4, 5, 6, 7, 8, 9, 13, 18, 19, 20]);
  checkEarly(10, [3, 4, 5, 7, 8, 9, 13, 20]);
}
const levels = mode ? undefined : checkLevels();
const directory = '.test-artifacts/lab-' + source.sourceVersion;
mkdirSync(directory, { recursive: true });
const file = directory + '/' + (mode?.slice(2) ?? 'comparison') + '-' + seeds[0] + '-' + seeds.at(-1) + '.json';
writeFileSync(file, JSON.stringify({ labVersion, source, hours: 1, hot: 'off', rows, variants, levels }, null, 2) + '\n');
console.log(file);
