import { mealTiming } from './cadence.js';
import { finite, positiveInt } from './attack.js';

export function validateFood(food) {
  const eatAt = finite(food?.eatAt, 'food.eatAt', 1);
  if (!eatAt) {
    positiveInt(food.restTicksPerHp, 'food.restTicksPerHp');
    return;
  }
  positiveInt(food.healing, 'food.healing');
  positiveInt(food.itemId, 'food.itemId');
  positiveInt(food.perTrip, 'food.perTrip');
}

// Average over the two integer values of passive regeneration on the way out.
// The bank fills without overhealing first, then eats down to the configured line.
export function recover(hp, maxHp, food, route) {
  const passive = (route.outboundTicks + 4) / 100;
  if (!food.eatAt) {
    const ticks = Math.max(0, maxHp - hp - passive) / (1 / food.restTicksPerHp + 1 / 100);
    return { hp: maxHp, meals: 0, ticks };
  }
  const low = Math.floor(passive), fraction = passive - low;
  let meals = 0, nextHp = 0;
  for (const [gain, weight] of [[low, 1 - fraction], [low + 1, fraction]]) {
    let current = Math.min(maxHp, hp + gain);
    let eaten = Math.floor((maxHp - current) / food.healing);
    current += eaten * food.healing;
    if (current <= maxHp * food.eatAt && current < maxHp) {
      current = Math.min(maxHp, current + food.healing);
      eaten++;
    }
    meals += weight * eaten;
    nextHp += weight * Math.min(maxHp, current + (route.returnTicks + 3) / 100);
  }
  return { hp: nextHp, meals, ticks: 0 };
}

// Each state stores its probability and the probability-weighted first
// two moments of the number of enemy swings before reaching that state.
function record(row, index, mass, mean, second) {
  row[index] += mass;
  row[index + 1] += mass * mean;
  row[index + 2] += mass * second;
}

function event(fight, [probability, first, second]) {
  if (!probability) return { probability: 0, mean: 0, variance: 0 };
  const swings = first / probability;
  if (second / probability - swings ** 2 < 1e-10 && swings * fight.speed < fight.earliestKill) {
    return { probability, mean: swings * fight.speed, variance: 0 };
  }
  const perSwing = fight.ticksPerKill / fight.enemyAttacksPerKill;
  const variance = Math.max(0, second / probability - swings ** 2);
  return {
    probability: Math.min(1, probability), mean: swings * perSwing,
    variance: variance * perSwing ** 2 + swings * (fight.tickVariance ?? 0),
  };
}

// A transition either consumes food or lowers HP. Eliminate the wait
// for the next hit before doing a descending pass over those states.
export function trip(fight, maxHp, food, route, initialHp = maxHp, returning = false) {
  const hit = fight.enemyHitChance;
  const carry = food.eatAt ? food.perTrip : 0;
  const line = maxHp * food.eatAt, retreat = Math.max(maxHp / 3, line);
  const { phases, waits } = mealTiming(fight, food, maxHp);
  const size = phases.length;
  const states = Array.from({ length: carry + 1 }, () => new Float64Array(3 * size * (maxHp + 1)));
  const meals = Array.from({ length: carry }, () => [0, 0, 0]);
  const died = [0, 0, 0], returned = [0, 0, 0];
  const totalWeight = phases.reduce((sum, phase) => sum + phase.weight, 0);
  for (let j = 0; j < size; j++) {
    const mass = returning ? phases[j].weight / totalWeight : Number(j === 0);
    const index = 3 * (Math.floor(initialHp) * size + j);
    states[carry][index] = mass * (1 - initialHp % 1);
    if (initialHp % 1) states[carry][index + 3 * size] = mass * (initialHp % 1);
  }

  let bankFood = 0, drinking = 0, returnedHp = 0;
  for (let left = carry; left >= 0; left--) {
    const row = states[left];
    const damageLaw = left === carry && fight.beforeMeal ? fight.beforeMeal : fight.enemyDamage;
    for (let hp = maxHp; hp > 0; hp--) {
      const base = 3 * hp * size;
      if (!left && hp <= retreat) {
        const recovery = recover(hp, maxHp, food, route);
        for (let j = 0; j < size; j++) {
          const index = base + 3 * j, prob = row[index];
          returnedHp += prob * recovery.hp;
          bankFood += prob * recovery.meals;
          drinking += prob * recovery.ticks;
          for (let k = 0; k < 3; k++) returned[k] += row[index + k];
        }
        continue;
      }
      const canEat = left > 0 && hp <= line;
      for (let j = 0; j < size; j++) {
        let prob = 0, first = 0, second = 0;
        if (canEat) {
          // A miss still triggers a meal, so advance exactly one swing.
          const index = base + 3 * j;
          prob = row[index];
          first = row[index + 1] + prob;
          second = row[index + 2] + 2 * row[index + 1] + prob;
        } else {
          for (let i = 0; i < size; i++) {
            const index = base + 3 * i;
            if (!row[index]) continue;
            const [p, m, s] = waits[i][j];
            prob += row[index] * p;
            first += row[index + 1] * p + row[index] * m;
            second += row[index + 2] * p + 2 * row[index + 1] * m + row[index] * s;
          }
        }
        if (!prob) continue;
        const mean = first / prob;
        second /= prob;
        const landed = canEat ? prob * hit : prob;
        const edges = phases[j].edges;
        if (canEat) advance(hp, prob - landed, mean, second, edges);
        for (let i = 0; i < damageLaw.length; i++) {
          const [damage, chance] = damageLaw[i];
          advance(hp - damage, landed * chance, mean, second, edges);
        }
      }
    }

    function advance(hp, mass, mean, second, edges) {
      if (!mass) return;
      if (hp <= 0) return record(died, 0, mass, mean, second);
      const due = left && hp <= line ? Math.min(left, 1 + Math.floor((line - hp) / food.healing)) : 0;
      for (const edge of edges) {
        const count = Math.min(due, edge.meals);
        const part = mass * edge.chance;
        for (let i = 0; i < count; i++) record(meals[carry - left + i], 0, part, mean, second);
        const after = count ? Math.min(maxHp, hp + count * food.healing) : hp;
        record(states[left - count], 3 * (after * size + edge.to), part, mean, second);
      }
    }
  }
  const fatal = event(fight, died), leave = event(fight, returned);
  const death = fatal.probability;
  return {
    fatal, leave, death, meals: meals.map(row => event(fight, row)),
    working: death * fatal.mean + (1 - death) * leave.mean,
    fieldFood: meals.reduce((sum, row) => sum + row[0], 0),
    bankFood, drinking,
    nextHp: returned[0] ? Math.min(maxHp, returnedHp / returned[0]) : maxHp,
  };
}
