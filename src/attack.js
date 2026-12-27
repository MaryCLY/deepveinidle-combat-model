const draws = 2 ** 32;

export function positiveInt(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) throw Error('invalid ' + name);
  return value;
}

export function finite(value, name, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isFinite(value) || value < 0 || value > max) throw Error('invalid ' + name);
  return value;
}

// Native hit checks compare a uniform uint32 / 2^32 to a strict upper bound.
function hit(game, accuracy, defence) {
  const p = finite(game.hitChance(accuracy, defence), 'hitChance', 1);
  return Math.ceil(p * draws) / draws;
}

// Invert the monotone game roll on its discrete input grid. All lethal rolls
// share the same outcome for the remaining-HP calculation.
function damageLaw(roll, max, cap) {
  function damage(index) {
    const value = positiveInt(roll(index / draws), 'damage');
    if (value > max) throw Error('invalid damage');
    return value;
  }
  const minHit = damage(0), maxHit = damage(draws - 1);
  if (minHit > maxHit) throw Error('invalid damage range');
  const outcomes = [];
  let first = 0;
  for (let d = minHit; d < Math.min(cap, maxHit); d++) {
    let low = first, high = draws;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (damage(mid) <= d) low = mid + 1;
      else high = mid;
    }
    if (low > first) outcomes.push([d, (low - first) / draws]);
    first = low;
  }
  outcomes.push([Math.min(cap, maxHit), 1 - first / draws]);
  return { minHit, maxHit, outcomes };
}

function offensive(game, monster, combat) {
  const { accuracy, armourMultiplier, maxHit, baseAttackTicks, attackProgressPerTick } = combat;
  positiveInt(monster.hp, 'monster.hp');
  if (monster.armour !== undefined || monster.fears !== undefined || monster.strongAgainst !== undefined ||
      monster.blowShare !== undefined) throw Error('unsupported monster rules');
  if (!Number.isSafeInteger(accuracy) || accuracy < 0) throw Error('invalid accuracy');
  finite(armourMultiplier, 'armourMultiplier', 1);
  positiveInt(maxHit, 'maxHit');
  positiveInt(baseAttackTicks, 'baseAttackTicks');
  positiveInt(attackProgressPerTick, 'attackProgressPerTick');
  const defence = finite(monster.defence, 'monster.defence') * armourMultiplier;
  const hitChance = hit(game, accuracy, 10 + defence);
  const interval = Math.max(1, 1000 * baseAttackTicks / attackProgressPerTick);
  const attackSeconds = interval * positiveInt(game.tickMs, 'tickMs') / 1000;
  const { minHit, outcomes } = damageLaw(x => game.rollPlayerDamage(x, maxHit, baseAttackTicks), maxHit, monster.hp);
  const rate = { hitChance, minHit, maxHit, attackSeconds };
  if (hitChance === 0) {
    return { rate: { ...rate, status: 'unreachable', attacksPerKill: null, secondsPerKill: null, killsPerHour: 0 } };
  }

  // Solve the miss self-loop first. Overkill consumes one hit, never part of a hit.
  const attempts = new Float64Array(monster.hp + 1);
  for (let hp = 1; hp <= monster.hp; hp++) {
    let mean = 1 / hitChance;
    for (const [d, p] of outcomes) {
      if (d >= hp) break;
      mean += p * attempts[hp - d];
    }
    attempts[hp] = mean;
  }
  const attacksPerKill = attempts[monster.hp];
  const secondsPerKill = finite(attackSeconds * attacksPerKill, 'secondsPerKill');
  return {
    rate: { ...rate, status: 'ok', attacksPerKill, secondsPerKill, killsPerHour: 3600 / secondsPerKill },
    interval, outcomes,
  };
}

export function attackRate(game, monster, combat) {
  return offensive(game, monster, combat).rate;
}

// A probability vector indexed by remaining HP. A lethal hit leaves the
// vector. The caller can start another fight by putting that mass back at hp.
export function swing(current, next, hit, outcomes) {
  next.fill(0);
  let killed = 0;
  for (let hp = 1; hp < current.length; hp++) {
    const p = current[hp];
    if (!p) continue;
    next[hp] += p * (1 - hit);
    const landed = p * hit;
    for (let i = 0; i < outcomes.length; i++) {
      const roll = outcomes[i];
      if (roll[0] >= hp) killed += landed * roll[1];
      else next[hp - roll[0]] += landed * roll[1];
    }
  }
  return killed;
}

// Average over the carried attack phase. A foe's timer starts at zero on
// every kill. A player attack on a lethal tick preempts the foe's attack.
function timing(hp, speed, { interval, outcomes, rate }) {
  const hit = rate.hitChance;
  let alive = new Float64Array(hp + 1), next = new Float64Array(hp + 1);
  const remaining = new Float64Array(hp + 1);
  alive[hp] = 1;
  const finishes = Number.isInteger(interval) && interval <= 12 && speed % interval ? [] : null;
  let enemy = 0, playerOnly = 0, survival = 1, second = 0, enemySecond = 0, cross = 0;
  let phase = 0, phaseSum = 0, sampled = 0;
  for (let n = 1; survival > 1e-12; n++) {
    for (let left = 1; left <= hp; left++) remaining[left] += alive[left] / rate.attacksPerKill;
    const killed = swing(alive, next, hit, outcomes);
    if (finishes) finishes.push(killed);
    second += n * n * killed;
    [alive, next] = [next, alive];
    survival = 0;
    for (let left = 1; left <= hp; left++) survival += alive[left];
    const ticks = interval * n, floor = Math.floor(ticks), fraction = ticks - floor;
    for (const [tick, weight] of [[floor, 1 - fraction], [floor + 1, fraction]]) {
      const blows = Math.floor((tick - 1) / speed);
      // Accumulated attack progress immediately after each possible
      // enemy swing. Drinking at a fountain clears exactly this remainder.
      if (Number.isInteger(interval) && weight) {
        while (sampled < blows) phaseSum += (++sampled * speed) % interval;
        phase += phaseSum * killed;
      }
      enemy += weight * killed * blows;
      enemySecond += weight * killed * blows ** 2;
      cross += weight * killed * blows * tick;
      if (tick % speed !== 0) playerOnly += weight * survival;
    }
  }
  const avg = rate.attacksPerKill;
  // Lattice renewal correction for the unfinished monster after N attempts.
  const correction = (second + avg) / (2 * avg ** 2) - 1;
  const ticksPerBlow = enemy ? avg * interval / enemy : 0;
  const tickVariance = enemy
    ? Math.max(0, (second * interval ** 2 - 2 * ticksPerBlow * cross + ticksPerBlow ** 2 * enemySecond) / enemy)
    : 0;
  const resetTicks = Number.isInteger(interval) && enemy ? phase / enemy : interval / 2;
  // A fight ending on an enemy swing excludes the trailing time between
  // that swing and a kill. Use the renewal reward of those trailing ticks.
  const terminalOffset = enemy ? (avg * interval - speed * enemy) * (enemySecond - enemy) / (2 * enemy ** 2)
    - (cross - speed * enemySecond) / enemy : 0;
  return {
    finishes, resetTicks, terminalOffset,
    enemyAttacksPerKill: enemy, playerOnlyPerKill: playerOnly, tickVariance,
    speed, interval, outcomes, remaining, correction, hp,
    earliestKill: Math.ceil(hp / outcomes.at(-1)[0]) * interval,
  };
}

// For a short, fixed window the initial state still matters. Reinsert each
// kill at full HP. For long hunts use the stationary occupancy from timing().
export function completed(fight, attempts, dispersed = false) {
  const { hitChance, outcomes, hp, attacksPerKill: avg } = fight;
  if (!dispersed && hitChance === 1 && outcomes.length === 1 && Number.isInteger(attempts)) {
    const remaining = new Float64Array(hp + 1);
    remaining[hp - (attempts % avg) * outcomes[0][0]] = 1;
    return { kills: Math.floor(attempts / avg), remaining };
  }
  if (attempts >= 5 * avg || (dispersed && attempts >= avg)) {
    return { kills: attempts / avg + fight.correction, remaining: fight.remaining };
  }
  let current = new Float64Array(hp + 1), next = new Float64Array(hp + 1);
  current[hp] = 1;
  let kills = 0;
  for (let i = 0; i < attempts; i++) {
    const killed = swing(current, next, hitChance, outcomes);
    next[hp] += killed;
    const weight = Math.min(1, attempts - i);
    kills += weight * killed;
    if (weight < 1) {
      for (let left = 1; left <= hp; left++) next[left] = next[left] * weight + current[left] * (1 - weight);
    }
    [current, next] = [next, current];
  }
  return { kills, remaining: current };
}

export function encounter(game, monster, combat) {
  const attack = offensive(game, monster, combat);
  if (attack.rate.status !== 'ok') return attack.rate;
  const { maxHp, damageReduction, evasion } = combat;
  positiveInt(maxHp, 'maxHp');
  finite(damageReduction, 'damageReduction', 1);
  finite(evasion, 'evasion');
  const top = positiveInt(monster.maxHit, 'monster.maxHit');
  const enemyHitChance = hit(game, 10 + finite(monster.attack, 'monster.attack'), evasion);
  const enemy = damageLaw(x => game.rollMonsterDamage(null, x, top, 1 - damageReduction, 1), top, top);
  return {
    ...attack.rate,
    ...timing(monster.hp, positiveInt(monster.speed, 'monster.speed'), attack),
    enemyHitChance, enemyMaxHit: enemy.maxHit, enemyDamage: enemy.outcomes,
    ticksPerKill: attack.rate.attacksPerKill * attack.interval,
  };
}
