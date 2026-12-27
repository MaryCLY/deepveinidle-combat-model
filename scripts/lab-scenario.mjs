import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCombatModel } from '../src/index.js';
import { compileGameFile } from '../src/game-file.js';
import { loadNative } from './native.mjs';

// Load only a caller-selected, trusted Lab checkout. These tests never read
// page storage or character exports and are not part of the runtime package.
export async function loadLab(root, count, first) {
  if (!root || !/^[1-9]\d*$/.test(count) || !/^\d+$/.test(first) || Number(count) + Number(first) > 2 ** 32) {
    throw Error('Expected <lab-directory> [seed-count] [start-seed]');
  }
  const lab = file => import(pathToFileURL(resolve(root, 'src', file)).href);
  const { defaults, preset, calculate, game } = await lab('shared/combat/model.js');
  const { createScenario, simulateMonster, simulationTick } = await lab('shared/combat/simulation.js');
  const { combatIncomeItems } = await lab('pages/mastery/mastery-optimizer.js');
  const { combatPotions } = await lab('shared/combat/combat-options.js');
  const source = readFileSync(resolve(root, 'vendor/game-original.js'), 'utf8');
  const compiled = compileGameFile(source);
  assert.deepEqual(compiled.diagnostics, []);
  const { gameFile } = await import('data:text/javascript;base64,' + Buffer.from(compiled.code).toString('base64'));
  const native = loadNative(source);
  const model = createCombatModel(gameFile);
  const seeds = Array.from({ length: Number(count) }, (_, i) => i + Number(first));
  const close = (a, b) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)), a + ' vs ' + b);

  function snapshot(state) {
    const { player: p, context } = createScenario({ ...state, manual: { ...state.manual, hotSetting: 'off' } });
    const { stats } = calculate(state);
    const itemId = game.withRarity(state.food.id, state.food.tier);
    const food = p.eatAt ? {
      itemId, healing: game.foodHealing(p, itemId), perTrip: native.foodLimit(p), eatAt: p.eatAt,
    } : { eatAt: 0, restTicksPerHp: 8 - p.perks.rest };
    if (p.eatAt && game.foodBuff(state.food.tier)) {
      food.fedMaxHit = game.maxHit({ ...p, brews: { ...p.brews, fed: Number.MAX_SAFE_INTEGER } });
    }
    if (p.eatAt && game.isCrop(itemId)) {
      food.rootedDamageReduction = game.damageReduction({ ...p, brews: { ...p.brews, rooted: Number.MAX_SAFE_INTEGER } }, p.lastTick);
    }
    const xp = native.combatXpMultipliers(p, context, p.lastTick);
    return {
      combat: {
        style: stats.style, accuracy: stats.accuracy, armourMultiplier: game.armourMultiplier(p),
        maxHit: stats.hit, baseAttackTicks: game.baseAttackTicks(p),
        attackProgressPerTick: native.attackProgressPerTick(p), evasion: stats.evasion,
        maxHp: stats.hp,
        damageReduction: game.damageReduction(p, p.lastTick), ironman: p.ironman,
        luck: game.equipmentLuck(p.equipment),
        rarityMultiplier: game.combine(game.combatRarityMultiplier(p, context, p.lastTick), game.houseRarityMultiplier(p)),
        goldMultiplier: 1 + game.abyssalGoldBonus * game.brewScale(p, 'abyssal'),
        xpMultiplier: xp.xpMult, defenceXpMultiplier: xp.guardMult, hitpointsXpMultiplier: xp.lifeMult,
      },
      movement: { strideSpeed: native.strideSpeed(p), playerId: p.id },
      food,
      potions: combatPotions.filter(b => p.brews[b.kind] > 0).map(b => game.withRarity(b.itemId, p.brewTier[b.kind] ?? 0)),
    };
  }

  function labPrices(state, monster) {
    const ids = combatIncomeItems(state, monster);
    return Object.fromEntries(ids.map(id => [id, { price: game.canSell(id) && !game.isPet(id) ? game.vendorPrice(id) : 0 }]));
  }

  const labVersion = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version;
  return {
    lab, labVersion, game, model, native, source: compiled.source, seeds, close, snapshot, labPrices,
    defaults, preset, calculate, createScenario, simulateMonster, simulationTick,
  };
}
