import { completed, finite, positiveInt } from './attack.js';
import { earlyStop } from './early.js';
import { maxUptime, supplyWindow } from './renewal.js';

function mixBuffs(fight, fedBattle, rootedBattle, fed, rooted) {
  const mixed = { ...fight };
  if (fed) {
    // Time-weight the two kill rates. A point of max hit can change the
    // number of swings even when the attack interval stays unchanged.
    mixed.finishes = null;
    const baseRate = (1 - fed) / fight.ticksPerKill;
    const fedRate = fed / fedBattle.ticksPerKill;
    mixed.ticksPerKill = 1 / (baseRate + fedRate);
    for (const key of ['attacksPerKill', 'enemyAttacksPerKill', 'playerOnlyPerKill']) {
      mixed[key] = (baseRate * fight[key] + fedRate * fedBattle[key]) * mixed.ticksPerKill;
    }
    for (const key of ['tickVariance', 'terminalOffset', 'resetTicks']) {
      mixed[key] = (1 - fed) * fight[key] + fed * fedBattle[key];
    }
  }
  if (rooted) {
    const law = new Map();
    for (const [battle, weight] of [[fight, 1 - rooted], [rootedBattle, rooted]]) {
      for (const [d, p] of battle.enemyDamage) law.set(d, (law.get(d) ?? 0) + weight * p);
    }
    mixed.enemyDamage = [...law].filter(([, p]) => p > 0);
    mixed.beforeMeal = fight.enemyDamage;
  }
  return mixed;
}

function progress(fight, fedBattle, battle, supply, available, fed) {
  const { deathProbability, stalled, resets, activityTicks } = supply;
  const work = activityTicks.working;
  const fixed = work === available || work < fight.interval;
  const endPhase = deathProbability * battle.resetTicks + (1 - deathProbability) * (fight.interval - 1) / 2;
  const usable = Math.max(0, work - resets * fight.resetTicks - (fixed ? 0 : endPhase));
  const attempts = usable / fight.interval;
  const attacks = stalled ? 0 : fixed ? Math.floor(attempts + 1e-10) : attempts;
  const dispersed = deathProbability > 0 && supply.lostTicks >= battle.ticksPerKill;
  const result = completed(fight, attacks, dispersed);
  if (fed) {
    const boosted = completed(fedBattle, attacks, dispersed);
    result.kills = (1 - fed) * result.kills + fed * boosted.kills;
    result.remaining = result.remaining.map((p, hp) => (1 - fed) * p + fed * boosted.remaining[hp]);
  }
  return { ...result, attacks };
}

// XP and rarity bonuses share the same supply distribution and attack progress.
export function combatWindow(game, resolveFight, character, route, ticks) {
  const combat = character.combat, maxHp = combat.maxHp;
  const food = { ...character.food };
  const fight = resolveFight(combat);
  if (fight.status !== 'ok') return { result: fight };
  const chunk = positiveInt(game.predictionChunkTicks, 'predictionChunkTicks');
  let battle = fight, trips = {};
  const supplyAt = time => supplyWindow(battle, maxHp, food, route, time, chunk, trips);
  let supply = supplyAt(ticks);
  const initialMeal = supply.firstMeal;
  const cap = part => maxUptime({ firstMeal: initialMeal, activityTicks: part.activityTicks });
  const fedTicks = food.eatAt && food.fedMaxHit !== undefined
    ? finite(game.foodBuff(game.itemTier(food.itemId))?.ticks ?? 0, 'foodBuff.ticks') : 0;
  const rootedTicks = food.eatAt && food.rootedDamageReduction !== undefined
    ? finite(game.rootedDuration(food.itemId), 'rootedDuration') : 0;
  const fedBattle = fedTicks ? resolveFight({ ...combat, maxHit: food.fedMaxHit }) : null;
  const rootedBattle = rootedTicks ? resolveFight({ ...combat, damageReduction: food.rootedDamageReduction }) : null;
  let fed = 0, rooted = 0;
  // Fewer incoming hits can reduce the rate at which the food buff is
  // renewed. A second pass accounts for this feedback.
  for (let pass = 0; pass < 2; pass++) {
    const available = cap(supply);
    const uptime = duration => Math.min(available, duration * supply.food / (supply.elapsedTicks - supply.activityTicks.waiting));
    const nextFed = uptime(fedTicks);
    const nextRooted = available > 0 ? uptime(rootedTicks) / available : 0;
    if (nextFed === fed && nextRooted === rooted) break;
    fed = nextFed;
    rooted = nextRooted;
    battle = mixBuffs(fight, fedBattle, rootedBattle, fed, rooted);
    trips = {};
    supply = supplyAt(ticks);
  }
  function stoppingPoint(part) {
    if (fed || rooted) return;
    return earlyStop(fight, maxHp, food, route, part, trips);
  }
  const early = stoppingPoint(supply);
  const { activityTicks, stalled, resets, firstMeal, lostTicks, ...rest } = supply;
  const work = activityTicks.working;
  if (early) {
    // A more precise stop within the same prediction chunk changes how
    // much of that chunk is spent fighting rather than waiting.
    const change = early.working - work;
    const wait = Math.max(0, activityTicks.waiting - change);
    rest.extraTicks += wait - activityTicks.waiting;
    activityTicks.waiting = wait;
    activityTicks.working = early.working;
    rest.elapsedTicks = rest.extraTicks + early.working;
  }
  const enemyAttacks = early?.enemyAttacks ?? (work < battle.speed ? 0 : stalled || work < battle.earliestKill
    ? Math.floor(work / battle.speed) : work / battle.ticksPerKill * battle.enemyAttacksPerKill);
  const rootedUptime = rooted * cap(supply);
  const meanDamage = rolls => rolls.reduce((sum, [d, probability]) => sum + d * probability, 0);
  const damage = rootedUptime ? (1 - rootedUptime) * meanDamage(fight.enemyDamage)
    + rootedUptime * meanDamage(rootedBattle.enemyDamage) : meanDamage(fight.enemyDamage);
  const { kills, attacks, remaining } = early ?? progress(fight, fedBattle, battle, supply, ticks - route.startTicks, fed);
  const result = {
    ...rest, activityTicks, status: 'ok',
    kills, attacks, remaining,
    enemyAttacks, incomingDamage: enemyAttacks * battle.enemyHitChance * damage,
    hitChance: fight.hitChance, enemyHitChance: fight.enemyHitChance, enemyMaxHit: fight.enemyMaxHit,
    maxHit: fight.maxHit, minHit: fight.minHit, attackSeconds: fight.attackSeconds,
    fedUptime: fed, rootedUptime,
  };

  function progressAt(time) {
    if (time <= route.startTicks) return { kills: 0, attacks: 0 };
    if (time === ticks) return result;
    const part = supplyAt(time);
    return stoppingPoint(part) ?? progress(fight, fedBattle, battle, part, time - route.startTicks, Math.min(fed, cap(part)));
  }
  return { result, progressAt };
}
