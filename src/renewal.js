import { trip } from './supply.js';

// Abramowitz and Stegun 26.2.17. Keep the negative tail directly instead
// of subtracting nearly equal probabilities for early meals.
function normal(x) {
  const a = Math.abs(x), k = 1 / (1 + 0.2316419 * a);
  const series = k * (0.319381530 + k * (-0.356563782 + k * (1.781477937 + k * (-1.821255978 + k * 1.330274429))));
  const tail = Math.exp(-0.5 * a * a) * series / Math.sqrt(2 * Math.PI);
  return x < 0 ? tail : 1 - tail;
}

// Moment-match a non-negative event time. The integral of its CDF gives
// the expected time left after the event, truncated at the horizon.
function arrival(limit, mean, variance) {
  if (limit <= 0) return { chance: 0, left: 0 };
  if (variance < 1e-10 || !mean) {
    return { chance: Number(limit >= mean), left: Math.max(0, limit - mean) };
  }
  const sigma = Math.sqrt(Math.log1p(variance / mean ** 2));
  const z = Math.log(limit / mean) / sigma + sigma / 2;
  const chance = normal(z);
  return { chance, left: Math.max(0, limit * chance - mean * normal(z - sigma)) };
}

// A native predictor notices a death only at the next chunk boundary.
// For concentrated distributions integrate the probability of reaching each
// boundary. Once the spread spans several chunks the phase is nearly uniform.
function waitingTicks(duration, chunk, mean, variance, fatal) {
  if (chunk === 1 || !fatal.chance) return 0;
  if (variance < 1e-10) return Math.max(0, Math.min(duration, Math.ceil(mean / chunk) * chunk) - mean);
  const spread = Math.sqrt(variance);
  const average = (chunk - 1) / 2 * fatal.chance;
  if (spread >= 2 * chunk) return Math.min(fatal.left, average);
  const end = Math.min(duration, Math.ceil((mean + 12 * spread) / chunk) * chunk);
  let lost = duration - end;
  for (let at = Math.max(chunk, Math.floor((mean - 8 * spread) / chunk) * chunk); at < end; at += chunk) {
    lost += Math.min(chunk, duration - at) * arrival(at, mean, variance).chance;
  }
  return Math.max(0, Math.min(fatal.left - lost, (chunk - 1) * fatal.chance));
}

// Sum independent trips conditional on having survived all earlier ones.
// Only the first starts with full HP. Long windows can skip the complete
// cycles in the interior, including the probability of never reaching them.
export function supplyWindow(fight, maxHp, food, route, ticks, chunk = 1, trips = {}) {
  const stock = food.eatAt > 0;
  const initial = Math.min(ticks, route.startTicks);
  const banking = stock && initial >= 2 ? 1 : 0;
  const startWalk = Math.min(route.startWalkTicks, Math.max(0, initial - (stock ? 4 : 1)));
  const activityTicks = {
    working: 0, walking: startWalk, banking, recovery: 0, stunned: 0, waiting: 0,
    transitions: initial - startWalk - banking,
  };
  const available = ticks - initial;
  let waiting = 0, resets = 0, stalled = false, firstMeal;
  let foodUsed = 0, death = 0, reach = 1, start = 0, variance = 0, lost = 0;
  const walk = route.outboundTicks + route.returnTicks;

  function addTrips(t, repeat) {
    const survival = 1 - t.death;
    const drink = survival > 0 ? t.drinking / survival : 0;
    const cycle = t.leave.mean + route.refillTicks + drink;
    const periods = Math.max(0, (available - start) / cycle);

    // A full refill includes all recovery and both legs. Leave the
    // uncertain boundary to the truncated event calculations below.
    const margin = 8 * Math.sqrt(variance + periods * t.leave.variance) / cycle;
    const full = repeat ? Math.max(0, Math.floor(periods - margin) - 1) : 0;
    if (full) {
      const stopped = t.death ? -Math.expm1(full * Math.log1p(-t.death)) : 0;
      const weight = reach * (t.death ? stopped / t.death : full);
      const trips = weight * survival;
      if (!stock) resets += trips;
      activityTicks.walking += trips * walk;
      activityTicks.recovery += weight * t.drinking;
      activityTicks.banking += stock ? trips : 0;
      activityTicks.transitions += trips * (route.refillTicks - walk - Number(stock));
      foodUsed += weight * (t.fieldFood + t.bankFood);
      death += reach * stopped;
      waiting += reach * stopped * (chunk - 1) / 2;
      lost += reach * stopped * (available - start - t.fatal.mean)
        - cycle * (survival * weight - full * reach * (1 - stopped));
      reach *= 1 - stopped;
      start += full * cycle;
      variance += full * t.leave.variance;
    }

    do {
      if (!reach || start > available + 8 * Math.sqrt(variance)) break;
      const when = e => arrival(available, start + e.mean, variance + e.variance);
      if (t.death) {
        const offset = t.fatal.mean < fight.earliestKill ? 0 : Math.min(0, fight.terminalOffset ?? 0);
        const mean = initial + start + Math.max(fight.speed ?? 0, t.fatal.mean + offset);
        const spread = variance + t.fatal.variance;
        const fatal = arrival(ticks, mean, spread);
        death += reach * t.death * fatal.chance;
        lost += reach * t.death * fatal.left;
        waiting += reach * t.death * waitingTicks(ticks, chunk, mean, spread, fatal);
      }
      for (const meal of t.meals) foodUsed += reach * meal.probability * when(meal).chance;
      if (!survival) {
        reach = 0;
        break;
      }
      const mean = start + t.leave.mean, spread = variance + t.leave.variance;
      const left = offset => arrival(available - offset, mean, spread).left;
      const segment = (offset, length) => Math.min(length, Math.max(0, left(offset) - left(offset + length)));
      const stop = route.outboundTicks + 3;
      const service = stock ? 1 : drink;
      const walking = segment(2, route.outboundTicks) + segment(stop + service + 2, route.returnTicks);
      const atSite = segment(stop, service);
      const elapsed = segment(0, route.refillTicks + drink);
      reach *= survival;
      if (!stock) resets += reach * arrival(available, mean, spread).chance;
      activityTicks.walking += reach * walking;
      activityTicks.banking += stock ? reach * atSite : 0;
      activityTicks.recovery += stock ? 0 : reach * atSite;
      activityTicks.transitions += reach * Math.max(0, elapsed - walking - atSite);
      if (stock) foodUsed += reach * atSite * t.bankFood / survival;
      start += cycle;
      variance = spread;
    } while (repeat);
  }

  if (available > 0 && available >= (fight.speed ?? 0) && fight.enemyAttacksPerKill && fight.enemyHitChance) {
    const first = trips.first ??= trip(fight, maxHp, food, route);
    firstMeal = first.meals[0];
    stalled = !stock && first.leave.mean === fight.speed && fight.speed < fight.interval;
    addTrips(first, false);
    if (reach && start <= available + 8 * Math.sqrt(variance)) {
      const next = trips.next ??= first.nextHp === maxHp && !fight.beforeMeal && !fight.finishes ? first
        : trip({ ...fight, beforeMeal: null }, maxHp, food, route, first.nextHp, true);
      addTrips(next, true);
    }
  }
  const overhead = Object.values(activityTicks).reduce((sum, n) => sum + n, 0);
  const active = Math.max(overhead + Math.min(available, fight.speed ?? 0), ticks - Math.max(0, lost));
  activityTicks.working = active - overhead;
  activityTicks.waiting = Math.max(0, Math.min(ticks - active, waiting));
  const elapsedTicks = active + activityTicks.waiting;
  const extraTicks = overhead + activityTicks.waiting;
  return {
    resets, stalled, firstMeal, lostTicks: Math.max(0, ticks - active),
    activityTicks, elapsedTicks, extraTicks, movingTicks: activityTicks.walking,
    restocks: activityTicks.banking, food: foodUsed, deathProbability: Math.min(1, death),
  };
}

// Duration stacks on each meal. The first meal is a hard lower bound
// on when a buff can begin, even for food lasting longer than the run.
export function maxUptime({ firstMeal, activityTicks }) {
  const work = activityTicks.working;
  if (!firstMeal || !work) return 0;
  return firstMeal.probability * arrival(work, firstMeal.mean, firstMeal.variance).left / work;
}
