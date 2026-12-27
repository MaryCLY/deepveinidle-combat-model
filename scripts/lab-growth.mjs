// Example consumer for a safe hunt with steady bonuses. The caller supplies
// Lab's level thresholds and the function that rebuilds final attributes.
export function estimateLevelSegments({ model, game, state, snapshot, monsterId }) {
  if (state.manual.hotSetting !== 'off') throw Error('This example expects a constant bonus window');
  const levels = { ...state.levels };
  const xp = Object.fromEntries(Object.entries(levels).map(([key, level]) => [key, game.levelXp(level)]));
  const totals = { kills: 0, attacks: 0, food: 0, xp: 0 };
  const parts = [];
  const task = { monsterId, hours: state.manual.simulationHours };
  let left = 1;
  while (left > 1e-10) {
    const result = model.estimateCombat({ character: snapshot({ ...state, levels }), task });
    if (result.status !== 'ok' || result.deathProbability > 0) throw Error('Requires a sustainable target');
    let share = left;
    for (const [key, gain] of Object.entries(result.bySkill)) {
      if (gain > 0 && levels[key] < game.maxLevel) {
        share = Math.min(share, (game.levelXp(levels[key] + 1) - xp[key]) / gain);
      }
    }
    if (!(share > 0)) throw Error('Invalid XP thresholds');
    parts.push({ levels: { ...levels }, share });
    for (const key of Object.keys(totals)) totals[key] += share * result[key];
    for (const [key, gain] of Object.entries(result.bySkill)) {
      xp[key] += gain * share;
      if (levels[key] < game.maxLevel && xp[key] + 1e-8 >= game.levelXp(levels[key] + 1)) levels[key]++;
    }
    left -= share;
  }
  return { totals, parts };
}
