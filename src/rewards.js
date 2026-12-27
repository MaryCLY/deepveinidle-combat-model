const styles = ['melee', 'ranged', 'magic'];
const tiers = ['uncommon', 'rare', 'epic', 'legendary'];

function amount(value, name, limit = Number.MAX_SAFE_INTEGER) {
  if (!Number.isFinite(value) || value < 0 || value > limit) throw Error(`invalid ${name}`);
  return value;
}

function integer(value, name, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw Error(`invalid ${name}`);
  return value;
}

function add(items, id, quantity) {
  integer(id, 'itemId', 1);
  if (quantity !== 0) items[id] = amount((items[id] ?? 0) + quantity, 'item quantity');
}

function distribute(game, items, id, quantity, multiplier, thresholds) {
  let remaining = 1;
  for (const [tier, key] of tiers.entries()) {
    const chance = Math.min(1, multiplier * amount(thresholds[key], key, 1));
    if (chance > remaining) throw Error('invalid rarity thresholds');
    add(items, game.withRarity(id, tier), quantity * (remaining - chance));
    remaining = chance;
  }
  add(items, game.withRarity(id, 4), quantity * remaining);
}

function goldPerKill([min, max], multiplier) {
  integer(min, 'monster.gold');
  integer(max, 'monster.gold', min);
  const range = max - min + 1;
  // The game takes a uint32 modulo the range before boosting and flooring each roll.
  const samples = 2 ** 32;
  const weight = Math.floor(samples / range);
  const extra = samples % range;
  let total = 0;
  for (let offset = 0; offset < range; offset++) {
    total += Math.floor((min + offset) * multiplier) * (weight + (offset < extra ? 1 : 0)) / samples;
  }
  return total;
}

function experience(game, monster, combat, { kills, remaining }, bonus = 0) {
  const secondary = integer(game.secondaryXp(monster.xp), 'secondaryXp');
  function gain(base, key) {
    const full = Math.round(base * (amount(combat[key], key) + bonus));
    let total = full * kills;
    if (remaining) {
      for (let hp = 1; hp < monster.hp; hp++) {
        total += remaining[hp] * Math.round(full * (monster.hp - hp) / monster.hp);
      }
    }
    return amount(total, 'xp');
  }
  return {
    [combat.style]: gain(monster.xp, 'xpMultiplier'),
    defence: gain(secondary, 'defenceXpMultiplier'),
    hitpoints: gain(secondary, 'hitpointsXpMultiplier'),
  };
}

// XP is earned on damage, while rarity is decided on the killing blow.
// Use cumulative progress at each boundary to keep those clocks separate.
export function combatRewards(game, monster, combat, totals, windows = [], progressAt) {
  const { kills, attacks } = totals;
  amount(kills, 'kills');
  amount(attacks, 'attacks');
  if (!styles.includes(combat.style)) throw Error('invalid combat.style');
  if (typeof combat.ironman !== 'boolean') throw Error('invalid combat.ironman');
  const bySkill = experience(game, monster, combat, totals);
  let ordinary = kills;
  const groups = new Map();
  for (const window of windows) {
    const start = progressAt(window.from), end = progressAt(window.until);
    if (window.kind === 'xp') {
      for (const [at, sign] of [[start, -1], [end, 1]]) {
        const base = experience(game, monster, combat, at);
        const hot = experience(game, monster, combat, at, window.bonus);
        for (const key of Object.keys(bySkill)) bySkill[key] += sign * (hot[key] - base[key]);
      }
    } else {
      const count = Math.max(0, Math.min(ordinary, end.kills - start.kills));
      if (!count) continue;
      groups.set(window.bonus, (groups.get(window.bonus) ?? 0) + count);
      ordinary -= count;
    }
  }
  groups.set(0, (groups.get(0) ?? 0) + ordinary);
  const xp = amount(Object.values(bySkill).reduce((sum, value) => sum + value, 0), 'xp');
  const coins = amount(kills * goldPerKill(monster.gold, amount(combat.goldMultiplier, 'goldMultiplier')), 'coins');
  const normalItems = {}, rareItems = {}, extraItems = {};
  const luck = 1 + amount(combat.luck, 'luck');
  const multiplier = amount(combat.rarityMultiplier, 'rarityMultiplier');
  const dropChance = monster.dropChance === undefined ? 1 : amount(monster.dropChance, 'dropChance', 1);
  const bonusChance = amount(monster.bonus.chance, 'bonus.chance', 1);
  for (const [bonus, count] of groups) {
    const rarity = luck * (multiplier + bonus);
    distribute(game, normalItems, monster.drop, count * dropChance, rarity, game.rarityThresholds);
    add(rareItems, monster.bonus.itemId, count * Math.min(1, bonusChance * rarity));
  }
  add(extraItems, game.combatPetItem(monster.id), kills * amount(game.combatPetChance, 'combatPetChance', 1));
  const shards = amount(game.voidShardChance(monster.level), 'voidShardChance', 1)
    * integer(game.voidShardQuantity(monster.level), 'voidShardQuantity');
  add(extraItems, game.voidShardItemId, kills * shards);
  if (!combat.ironman) {
    const ticks = integer(combat.baseAttackTicks, 'baseAttackTicks', 1);
    const mounts = attacks * amount(game.mountChance(ticks), 'mountChance', 1);
    distribute(game, extraItems, game.mountItemId, mounts, luck, game.mountRarityThresholds);
  }
  return { coins, normalItems, rareItems, extraItems, bySkill, xp };
}
