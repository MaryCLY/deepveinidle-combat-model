import { swing } from './attack.js';
import { recover } from './supply.js';

// Probability of a fatal blow at each enemy attack index. When a single meal
// takes HP above the threshold, player-only swings cannot trigger another meal.
// With no such swings, eating can still occur on a miss.
function fatalBlows(fight, maxHp, food, route) {
  const line = maxHp * food.eatAt, retreat = Math.max(maxHp / 3, line);
  const width = maxHp + 1, full = food.perTrip * width;
  let alive = new Float64Array(full + width), next = new Float64Array(alive.length);
  alive[full + maxHp] = 1;
  const hit = fight.enemyHitChance, rolls = [[0, 1 - hit]];
  for (const [damage, chance] of fight.enemyDamage) rolls.push([damage, chance * hit]);
  // Precompute each reachable row once. Index 0 absorbs deaths.
  const transitions = [];
  function row(i) {
    const prior = i % width;
    const weights = new Map();
    const add = (to, p) => weights.set(to, (weights.get(to) ?? 0) + p);
    for (const [damage, chance] of rolls) {
      if (!chance) continue;
      let hp = prior - damage;
      if (hp <= 0) {
        add(0, chance);
        continue;
      }
      let bag = i - prior;
      if (bag && hp <= line) {
        bag -= width;
        hp = Math.min(maxHp, hp + food.healing);
      }
      if (!bag && hp <= retreat) {
        const start = recover(hp, maxHp, food, route).hp;
        add(full + Math.floor(start), chance * (1 - start % 1));
        if (start % 1) add(full + Math.ceil(start), chance * (start % 1));
      } else add(bag + hp, chance);
    }
    const edges = [];
    for (const [to, p] of weights) edges.push(to, p);
    return edges;
  }

  const law = [0];
  let survival = 1;
  // Bound the size of the renewal calculation. Fall back to the usual
  // moment approximation when the unresolved tail is too wide.
  for (let n = 1; n <= 2048; n++) {
    next.fill(0);
    for (let i = 1; i < alive.length; i++) {
      if (!alive[i]) continue;
      const edges = transitions[i] ??= row(i);
      for (let j = 0; j < edges.length; j += 2) next[edges[j]] += alive[i] * edges[j + 1];
    }
    law.push(next[0]);
    survival -= next[0];
    if (survival < 1e-12) return law;
    [alive, next] = [next, alive];
  }
}

// Before the m-th enemy swing, the player gets floor(m * speed / interval)
// attempts. Keep only the paths on which this monster is still alive.
// The others start fresh fights with fewer enemy swings left.
function stopOnBlow(fight, law) {
  const { interval, speed, hitChance, outcomes, hp } = fight;
  let alive = new Float64Array(hp + 1), next = new Float64Array(hp + 1);
  alive[hp] = 1;
  const cycles = [null], finishes = [];
  let n = 0, kills = 0, attempts = 0, delay = 0;
  for (let m = 1; m < law.length; m++) {
    while ((n + 1) * interval <= m * speed) {
      attempts += 1 - kills;
      const done = swing(alive, next, hitChance, outcomes);
      [alive, next] = [next, alive];
      const ticks = ++n * interval;
      const blows = Math.floor((ticks - 1) / speed);
      if (done) finishes.push([blows, done]);
      delay += done * (ticks - blows * speed);
      kills += done;
    }
    cycles.push({ attempts, kills, delay, alive: alive.slice() });
    if (kills >= 1 - 1e-12) break;
  }
  const starts = law.slice();
  const remaining = new Float64Array(hp + 1);
  const result = { kills: 0, attacks: 0, enemyAttacks: 0, working: 0, remaining };
  for (let m = starts.length - 1; m > 0; m--) {
    // Zero-blow kills repeat without reducing m. Sum that loop analytically.
    const mass = starts[m] / (1 - cycles[1].kills);
    result.enemyAttacks += m * law[m];
    if (!mass) continue;
    for (const [blows, chance] of finishes) {
      if (blows >= m) break;
      if (blows) starts[m - blows] += mass * chance;
    }
    const step = cycles[Math.min(m, cycles.length - 1)];
    result.kills += mass * step.kills;
    result.attacks += mass * step.attempts;
    result.working += mass * step.delay;
    for (let h = 1; h <= hp; h++) remaining[h] += mass * step.alive[h];
  }
  result.working += speed * result.enemyAttacks;
  return result;
}

export function earlyStop(fight, maxHp, food, route, supply, cache) {
  if (supply.deathProbability < 1 - 1e-6 || supply.activityTicks.working >= 5 * fight.ticksPerKill ||
      !food.eatAt || !Number.isInteger(fight.interval) ||
      (food.healing + 1 <= maxHp * food.eatAt && fight.playerOnlyPerKill)) return;
  if (!('early' in cache)) {
    const law = fatalBlows(fight, maxHp, food, route);
    cache.early = law && stopOnBlow(fight, law);
  }
  return cache.early;
}
