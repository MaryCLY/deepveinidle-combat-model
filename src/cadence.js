// For each possible enemy swing, keep the player's attack progress modulo
// the weapon interval. A kill restarts the enemy timer and skips eating.
function phaseRows({ speed, interval, finishes }) {
  if (!finishes) return;
  let period = 1;
  while (period * speed % interval) period++;
  const rows = Array.from({ length: period }, () => ({ weight: 0, edges: [] }));
  function add(from, to, meals, mass) {
    const row = rows[from];
    const edge = row.edges.find(e => e.to === to && e.meals === meals);
    if (edge) edge.chance += mass;
    else row.edges.push({ to, meals, chance: mass });
    row.weight += mass;
  }
  const beforeFirst = Math.floor((speed - 1) / interval);
  for (let n = 1; n <= finishes.length; n++) {
    const mass = finishes[n - 1];
    if (!mass) continue;
    const blows = Math.floor((n * interval - 1) / speed);
    // A fight with multiple player-only attacks and no enemy swings
    // can itself add meals between encounters. Use the average in that case.
    if (!blows && n > 1) return;
    if (!blows) continue;
    for (let k = 1; k <= period && k < blows; k++) {
      const count = 1 + Math.floor((blows - 1 - k) / period);
      const between = Math.floor(((k + 1) * speed - 1) / interval) - Math.floor(k * speed / interval);
      add(k - 1, k % period, 1 + between, mass * count);
    }
    const afterLast = n - 1 - Math.floor(blows * speed / interval);
    add((blows - 1) % period, 0, 1 + afterLast + beforeFirst, mass);
  }
  for (const row of rows) {
    for (const edge of row.edges) edge.chance /= row.weight;
  }
  return rows.filter(row => row.weight);
}

// The first three entries of i -> j describe a first hit in phase j:
// probability, weighted wait, weighted squared wait. The fourth is the
// probability of reaching j after missing the entire block. Double the
// block length until the unresolved miss probability is negligible.
function firstHits(rows, hit) {
  const matrix = init => rows.map((_, i) => rows.map((_, j) => init(i, j)));
  let block = matrix((i, j) => i === j ? [hit, hit, hit, 0] : [0, 0, 0, 0]);
  rows.forEach((row, i) => {
    for (const edge of row.edges) block[i][edge.to][3] += (1 - hit) * edge.chance;
  });
  for (let length = 1, tail = 1 - hit; tail > 1e-15; length *= 2, tail *= tail) {
    block = matrix((i, j) => {
      let [prob, mean, second] = block[i][j];
      let missed = 0;
      for (let k = 0; k < rows.length; k++) {
        const via = block[i][k][3];
        const [p, m, s, q] = block[k][j];
        prob += via * p;
        mean += via * (m + length * p);
        second += via * (s + 2 * length * m + length * length * p);
        missed += via * q;
      }
      return [prob, mean, second, missed];
    });
  }
  return block;
}

export function mealTiming(fight, food, maxHp) {
  const { enemyHitChance: hit, playerOnlyPerKill: solo, enemyAttacksPerKill: enemy } = fight;
  const multiple = food.eatAt && food.healing + 1 <= maxHp * food.eatAt &&
    (fight.enemyDamage.some(([d]) => d > food.healing) || fight.beforeMeal?.some(([d]) => d > food.healing));
  const phases = multiple && phaseRows(fight);
  if (phases?.length) return { phases, waits: firstHits(phases, hit) };

  const extra = multiple ? solo / enemy : 0;
  const count = 1 + Math.floor(extra), fraction = extra % 1;
  const edges = [{ to: 0, meals: count, chance: 1 - fraction }];
  if (fraction) edges.push({ to: 0, meals: count + 1, chance: fraction });
  const mean = 1 / hit;
  return {
    phases: [{ weight: 1, edges }],
    waits: [[[1, mean, mean * (2 * mean - 1)]]],
  };
}
