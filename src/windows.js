import { finite, positiveInt } from './attack.js';

const epoch = Date.UTC(2026, 0, 1);

// The input character already includes permanent world bonuses.
export function hotWindows(game, environment, ticks) {
  const { hot = 'off', now, scholarBonus = 0 } = environment;
  if (hot === 'off') return [];
  if (hot !== 'current' && hot !== 'game') throw Error('invalid hot');
  finite(scholarBonus, 'scholarBonus');
  if (hot === 'current' && !Number.isFinite(now)) throw Error('invalid hot time');
  // The prediction starts with the *next* game tick. Current schedules
  // instead map the caller's first wall-clock tick to that first event.
  const start = hot === 'game' ? positiveInt(game.predictionStartTick, 'predictionStartTick') + 1
    : Math.floor((now - epoch) / game.tickMs);
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(start + ticks)) throw Error('invalid hot time');
  const windows = [];
  for (let at = start; at < start + ticks; ) {
    const entry = game.hotSkill(at);
    if (!Number.isSafeInteger(entry.until) || entry.until <= at) throw Error('invalid hotSkill.until');
    const end = Math.min(entry.until, start + ticks);
    if (entry.skill === 'combat') {
      if (!['xp', 'rarity'].includes(entry.kind) || finite(entry.mult, 'hotSkill.mult') < 1) throw Error('invalid hotSkill');
      // Lab builds current windows from a multiplier and game windows from
      // a bonus. Preserve that order before rounding XP on a half point.
      const multiplier = hot === 'current' ? entry.mult + scholarBonus : 1 + (entry.mult - 1 + scholarBonus);
      windows.push({ from: at - start, until: end - start, kind: entry.kind, bonus: multiplier - 1 });
    }
    at = end;
  }
  return windows;
}

export function potionItemsForWindow(game, potions, hours) {
  if (!Array.isArray(potions)) throw Error('invalid potions');
  const used = new Set(), items = {};
  for (const id of potions) {
    positiveInt(id, 'potion itemId');
    const tier = game.itemTier(id);
    const potion = game.potions.find(p => game.withRarity(p.itemId, tier) === id);
    if (!potion || ['bosskeeper', 'gatherer'].includes(potion.kind) || used.has(potion.kind)) {
      throw Error('invalid combat potion ' + id);
    }
    used.add(potion.kind);
    items[id] = hours;
  }
  return items;
}
