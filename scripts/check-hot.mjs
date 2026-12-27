import assert from 'node:assert/strict';
import { loadLab } from './lab-scenario.mjs';
import { combatRewards } from '../src/rewards.js';
import { hotWindows } from '../src/windows.js';

const { game, native, preset, createScenario, snapshot } = await loadLab(process.argv[2], '1', '1');
const hotTick = 1047000;
const now = Date.UTC(2026, 0, 1) + hotTick * game.tickMs;
const start = game.predictionStartTick + 1;
const windowTicks = hotTick - start + 1;
const one = { kills: 1, attacks: 1 };
let checks = 0;

// A single completed kill isolates XP rounding from uncertainty in combat time.
function verify(state) {
  const { combat } = snapshot(state);
  for (const hot of ['current', 'game']) {
    const manual = { ...state.manual, hotSetting: hot };
    const { player, context } = createScenario({ ...state, manual }, null, { now });
    const scholarBonus = game.worldEarringBonus(player.equipment, 'scholar');
    const tick = hot === 'game' ? hotTick : start;
    const xp = native.combatXpMultipliers(player, context, tick);
    const window = hotWindows(native, { hot, now, scholarBonus }, windowTicks)
      .find(w => w.from === tick - start && w.kind === 'xp');
    assert.ok(window, 'Expected the combat XP period for this snapshot');
    const progress = t => t === window.from ? { kills: 0 } : one;
    for (const monster of game.monsters) {
      const secondary = native.secondaryXp(monster.xp);
      const { bySkill } = combatRewards(native, monster, combat, one, [window], progress);
      assert.equal(bySkill[combat.style], Math.round(monster.xp * xp.xpMult));
      assert.equal(bySkill.defence, Math.round(secondary * xp.guardMult));
      assert.equal(bySkill.hitpoints, Math.round(secondary * xp.lifeMult));
      checks += 3;
    }
  }
}

for (const style of ['melee', 'ranged', 'magic']) {
  for (const tier of [-1, 0, 1, 2, 3, 4]) {
    for (const weeklyXp of [0, 3, 7, 8, 12, 15, 17, 30, 53]) {
      for (const guildXp of [0, 3, 5, 13]) {
        const state = preset(style);
        state.masteries.xp = 1 + weeklyXp % 4;
        if (tier >= 0) state.gear.earring = { id: game.earringIds.scholar, tier, plus: guildXp % 4 };
        Object.assign(state.manual, { weeklyXp, guildXp, hotSetting: 'off', simulationHours: 24 });
        for (const elixir of [-1, 0, 2, 3, 4]) {
          state.brews.elixir = elixir;
          for (const blessing of [false, true]) {
            state.manual.blessing = blessing;
            verify(state);
          }
        }
      }
    }
  }
  console.log(style, checks, 'cumulative skill XP checks');
}
