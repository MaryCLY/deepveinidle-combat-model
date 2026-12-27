import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadLab } from './lab-scenario.mjs';

const [root, count = '8', first = '60001'] = process.argv.slice(2);
const { lab, labVersion, game, model, source, seeds, close, snapshot, labPrices, preset, simulateMonster }
  = await loadLab(root, count, first);
const { collectionScore, optimizeMastery } = await lab('pages/mastery/mastery-optimizer.js');
const { valueRewards } = await lab('shared/prices/item-prices.js');

const objectives = ['combatIncome', 'combatCollection', 'combatXp'];
const monster = game.monsters.find(m => m.id === 20);
const now = Date.UTC(2026, 5, 1);
const totalPoints = 800;
const effort = 'fast';
const key = ranks => game.masteries.map(m => ranks[m.id]).join(',');

function compare(style) {
  const state = preset(style);
  Object.assign(state.manual, { hotSetting: 'off', simulationHours: 24 });
  const prices = labPrices(state, monster);
  const input = { combat: state, monsterId: monster.id, prices, current: state.masteries, totalPoints, effort, now };

  // Reuse results only for identical builds (and identical seeds for Lab).
  const estimates = new Map(), simulations = new Map();
  function estimate(candidate, target) {
    const id = key(candidate.masteries);
    if (!estimates.has(id)) {
      const result = model.estimateCombat({
        character: snapshot(candidate), task: { monsterId: target.id, hours: candidate.manual.simulationHours },
      });
      assert.equal(result.status, 'ok');
      // Test only a safe target. Production callers choose their own risk policy.
      assert.equal(result.deathProbability, 0);
      estimates.set(id, { ...result, deaths: 0, endedEarly: false });
    }
    return estimates.get(id);
  }
  function native(candidate, target, options) {
    const id = key(candidate.masteries) + '/' + options.seed;
    if (!simulations.has(id)) simulations.set(id, simulateMonster(candidate, target, options));
    return simulations.get(id);
  }
  function score(result, objective) {
    if (objective === 'combatXp') return result.xp;
    if (objective === 'combatCollection') return collectionScore(result);
    return valueRewards(result, prices, id => prices[id]).totalIncome;
  }
  function search(objective, simulate) {
    const result = optimizeMastery({ ...input, objective }, { simulate });
    assert.ok(result.screened > 1);
    assert.ok(result.plans.length > 1);
    assert.equal(result.hours, 24);
    assert.ok(!seeds.some(seed => result.reviewSeeds.includes(seed) || result.screeningSeeds.includes(seed)));
    const best = result.plans[0];
    if (simulate === estimate) {
      close(result.baseline.stats.mean, score(estimate(state, monster), objective));
      close(best.stats.mean, score(estimate({ ...state, masteries: best.ranks }, monster), objective));
      assert.ok(best.stats.mean > result.baseline.stats.mean);
    }
    return { screened: result.screened, score: best.stats.mean, ranks: best.ranks };
  }

  const comparisons = [];
  for (const objective of objectives) {
    const predicted = search(objective, estimate);
    const sampled = search(objective, native);
    const trials = seeds.map(seed => {
      function review(masteries) {
        const result = native({ ...state, masteries }, monster, { now, seed });
        assert.equal(result.deaths, 0);
        return score(result, objective);
      }
      return { seed, baseline: review(state.masteries), predicted: review(predicted.ranks), sampled: review(sampled.ranks) };
    });
    const mean = name => trials.reduce((total, row) => total + row[name], 0) / trials.length;
    const review = { baseline: mean('baseline'), predicted: mean('predicted'), sampled: mean('sampled') };
    const same = key(predicted.ranks) === key(sampled.ranks);
    console.log(style, objective, 'candidates', predicted.screened, sampled.screened, 'same', same, review);
    comparisons.push({ objective, predicted, sampled, same, review, trials });
  }
  return { style, comparisons, uniqueEstimates: estimates.size, nativeRuns: simulations.size };
}

const results = ['melee', 'ranged', 'magic'].map(compare);
const directory = '.test-artifacts/lab-' + source.sourceVersion;
mkdirSync(directory, { recursive: true });
const file = directory + '/mastery-' + seeds[0] + '-' + seeds.at(-1) + '.json';
const report = { labVersion, source, monsterId: monster.id, hours: 24, hot: 'off', now, totalPoints, effort, results };
writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
console.log(file);
