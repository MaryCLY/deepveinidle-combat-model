import { attackRate, encounter, positiveInt } from './attack.js';
import { combatWindow } from './battle.js';
import { resolveRoute } from './routes.js';
import { validateFood } from './supply.js';
import { combatRewards } from './rewards.js';
import { hotWindows, potionItemsForWindow } from './windows.js';

// Mastery candidates often share a route or all physical attributes. Keep
// caches scoped to a single rule set and bounded over a page's lifetime.
function numericCache() {
  const entries = new Map();
  return (fields, compute) => {
    if (fields.some(x => x !== undefined && !Number.isFinite(x))) return compute();
    const key = fields.join(',');
    if (entries.has(key)) return entries.get(key);
    const value = compute();
    if (entries.size >= 256) entries.delete(entries.keys().next().value);
    entries.set(key, value);
    return value;
  };
}

function fightKey(monster, c) {
  return [
    monster.id, c.accuracy, c.armourMultiplier, c.maxHit, c.baseAttackTicks, c.attackProgressPerTick,
    c.evasion, c.maxHp, c.damageReduction,
  ];
}

export function createCombatModel(game) {
  if (!Array.isArray(game?.monsters)) throw Error('invalid game.monsters');
  const source = game.source ?? null;
  const routes = numericCache(), fights = numericCache(), battles = numericCache();
  function target(id) {
    positiveInt(id, 'monsterId');
    const monster = game.monsters.find(m => m.id === id);
    if (!monster) throw Error('unknown monsterId ' + id);
    return monster;
  }

  function estimateCombatRate({ character, task }) {
    const monster = target(task.monsterId);
    return { source, monsterId: monster.id, ...attackRate(game, monster, character.combat) };
  }

  function estimateCombat({ character, task, environment = {} }) {
    const monster = target(task.monsterId);
    const minutes = Math.round(task.hours * 60);
    if (!Number.isFinite(task.hours) || Math.abs(task.hours * 60 - minutes) > 1e-6) throw Error('invalid hours');
    const durationSeconds = positiveInt(minutes, 'hours') * 60;
    const ticks = positiveInt(Math.round(durationSeconds * 1000 / positiveInt(game.tickMs, 'tickMs')), 'durationTicks');
    const { combat, movement, food, potions } = character;
    validateFood(food);
    const withFood = food.eatAt > 0;
    const travel = [monster.id, movement?.strideSpeed, movement?.playerId, movement?.bankId, Number(withFood)];
    const route = routes(travel, () => resolveRoute(game, monster, movement, withFood));
    const windows = hotWindows(game, environment, ticks);
    const potionItems = potionItemsForWindow(game, potions, minutes / 60);
    const resolveFight = c => fights(fightKey(monster, c), () => encounter(game, monster, c));
    const { result, progressAt } = battles([
      ...fightKey(monster, combat), ...travel, ticks, food.itemId, food.healing, food.perTrip, food.eatAt,
      food.restTicksPerHp, food.fedMaxHit, food.rootedDamageReduction,
    ], () => combatWindow(game, resolveFight, character, route, ticks));
    const base = { source, monsterId: monster.id, durationSeconds, durationTicks: ticks, homeBank: route.bankId, route: { ...route } };
    if (result.status !== 'ok') return { ...base, ...result };
    const rewards = combatRewards(game, monster, combat, result, windows, progressAt);
    const { remaining, ...totals } = result;
    return {
      ...base, ...totals, ...rewards, activityTicks: { ...totals.activityTicks }, windows, potionItems,
      foodItems: result.food > 0 ? { [food.itemId]: result.food } : {},
      killsPerHour: result.kills * 60 / minutes,
    };
  }

  return Object.freeze({
    estimateCombatRate, estimateCombat,
    estimateAll: ({ hours, ...options }) => game.monsters.map(({ id }) =>
      estimateCombat({ ...options, task: { monsterId: id, hours } })),
  });
}
