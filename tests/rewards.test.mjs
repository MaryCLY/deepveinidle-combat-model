import assert from 'node:assert/strict';
import test from 'node:test';
import { combatRewards } from '../src/rewards.js';

const game = {
  secondaryXp: xp => Math.max(1, Math.floor(xp / 3)),
  rarityThresholds: { uncommon: 0.5, rare: 0.25, epic: 0.125, legendary: 0.0625 },
  mountRarityThresholds: { uncommon: 0.25, rare: 0.125, epic: 0.0625, legendary: 0.03125 },
  withRarity: (id, tier) => id + 1000 * tier,
  combatPetItem: () => 30, combatPetChance: 0.01,
  voidShardItemId: 31, voidShardChance: () => 0.125, voidShardQuantity: () => 3,
  mountItemId: 32, mountChance: ticks => ticks / 100,
};
const monster = {
  id: 1, level: 50, xp: 8, gold: [2, 4], drop: 10, dropChance: 0.5,
  bonus: { itemId: 20, chance: 0.3 },
};
const combat = {
  style: 'magic', baseAttackTicks: 4, ironman: false, luck: 1,
  rarityMultiplier: 2, goldMultiplier: 1.25, xpMultiplier: 1.1,
  defenceXpMultiplier: 1.5, hitpointsXpMultiplier: 1.25,
};

test('fractional kills preserve per-kill XP rounding, weighted coins and exclusive drop tiers', () => {
  const result = combatRewards(game, monster, combat, { kills: 1.5, attacks: 10 });
  assert.deepEqual(result.bySkill, { magic: 13.5, defence: 4.5, hitpoints: 4.5 });
  assert.equal(result.xp, 22.5);
  assert.equal(result.coins, 1.5 * (2 * 1431655766 + 3 * 1431655765 + 5 * 1431655765) / 2 ** 32);
  assert.deepEqual(result.normalItems, { 2010: 0.375, 3010: 0.1875, 4010: 0.1875 });
  assert.deepEqual(result.rareItems, { 20: 1.5 });
  assert.equal(result.extraItems[30], 0.015);
  assert.equal(result.extraItems[31], 0.5625);
});

test('mounts use attempts, base speed and luck even without kills and are disabled for ironman', () => {
  const counts = { kills: 0, attacks: 10 };
  assert.deepEqual(combatRewards(game, monster, combat, counts).extraItems, {
    32: 0.2, 1032: 0.1, 2032: 0.05, 3032: 0.025, 4032: 0.025,
  });
  assert.deepEqual(combatRewards(game, monster, { ...combat, ironman: true }, counts).extraItems, {});
});
