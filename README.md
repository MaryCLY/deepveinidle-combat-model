# Deep Vein Idle Combat Model

`@dvi-lab/combat-model` 用角色最终属性、游戏规则和目标怪物估算普通战斗。可在 Node.js 和浏览器打包项目中使用。计算过程无需随机种子，不连接游戏。适合批量比较配装、精通和狩猎目标。

## 安装

自 v0.1.0 起，所有使用方统一通过 [GitHub Releases](https://github.com/MaryCLY/deepveinidle-combat-model/releases) 中的 `.tgz` 附件引用 `@dvi-lab/combat-model`。使用带版本号的固定下载地址。

```sh
pnpm add 'https://github.com/MaryCLY/deepveinidle-combat-model/releases/download/v0.1.0/dvi-lab-combat-model-0.1.0.tgz'
```

使用 npm 的项目可用 `npm install` 安装同一地址。升级时，从目标 Release 复制新版 `.tgz` 附件的下载地址，重新安装并提交更新后的依赖清单和锁文件。

## 准备游戏规则

在 Node.js 20.9+ 的构建脚本中传入可信游戏快照。运行入口无需 Node.js 解析器。已核对 1.0.1237 与 1.0.1238，详见[构建说明](https://github.com/MaryCLY/deepveinidle-combat-model/blob/v0.1.0/docs/game-file.md)。

```js
import { readFile, writeFile } from 'node:fs/promises';
import { compileGameFile } from '@dvi-lab/combat-model/game-file';

const compiled = compileGameFile(await readFile(process.argv[2], 'utf8'));
if (compiled.diagnostics.length) throw Error(JSON.stringify(compiled.diagnostics));
await writeFile('./generated-game.mjs', compiled.code);
```

## 估算战斗

```js
import { createCombatModel } from '@dvi-lab/combat-model';
import { gameFile } from './generated-game.mjs';

const model = createCombatModel(gameFile);
const character = {
  combat: {
    style: 'ranged', accuracy: 120, armourMultiplier: 1, maxHit: 24,
    baseAttackTicks: 3, attackProgressPerTick: 1000,
    evasion: 110, maxHp: 85, damageReduction: 0,
    ironman: false, goldMultiplier: 1, luck: 0, rarityMultiplier: 1,
    xpMultiplier: 1, defenceXpMultiplier: 1, hitpointsXpMultiplier: 1,
  },
  movement: { strideSpeed: 1000, playerId: 1 },
  food: { itemId: 66, healing: 20, perTrip: 28, eatAt: 0.5 },
  potions: [],
};
const task = { monsterId: 20, hours: 24 };
const rate = model.estimateCombatRate({ character, task });
const result = model.estimateCombat({ character, task });
if (result.status === 'ok') {
  console.log(rate.secondsPerKill, result.kills, result.deathProbability);
  console.log(result.coins, result.normalItems, result.rareItems, result.extraItems);
}
```

- `estimateCombatRate` 仅需示例中的命中值、护甲倍率、最大伤害、武器基础间隔和每刻攻击进度，以及目标编号。返回站场连续击杀的 `attacksPerKill`、`secondsPerKill`、`killsPerHour` 等。攻击进度沿用游戏千分单位，1000 表示每刻推进一个基础 Tick。
- `estimateCombat` 从满血空包出发，扣除赶路和补给，估算死亡前的战斗量。返回 `kills`、`attacks`、`bySkill`、`xp`、`coins`、`normalItems`、`rareItems`、`extraItems`、`foodItems`、`potionItems`、`restocks`、`deathProbability` 和 `activityTicks`。数量允许小数。`task.hours` 按整分钟传入，例如 15 分钟填 `0.25`。用 `estimateAll({character, hours: 24})` 估算全部普通怪物。
- 各项数量均为所选时长的累计期望，物品保留完整编号及品质。经验和掉落分组见[奖励说明](https://github.com/MaryCLY/deepveinidle-combat-model/blob/v0.1.0/docs/rewards.md)。无法命中时返回 `status: 'unreachable'`。无效输入抛出错误。

`movement.playerId` 是选站位用的模拟编号。自动选择仓库，也可指定 `movement.bankId`。食物用完整编号、最终单次治疗量、每趟实际可携带份数和进食血量比例。仅用泉水时改为 `food: {eatAt: 0, restTicksPerHp: 8}`。`potions` 列出已启用的战斗药剂完整编号，每小时各计一瓶，不满一小时按比例折算。

角色属性由调用方汇总，完整字段和单位见[输入约定](https://github.com/MaryCLY/deepveinidle-combat-model/blob/v0.1.0/docs/inputs.md)。技能、装备、精通、家园、天赋、药水和世界加成都应折入对应的最终值。倍率 1 表示原值，幸运、减伤等比例用小数。热门窗口和学者耳环、连续进食、食物临时增益、早期阵亡及近似范围见[模型设计](https://github.com/MaryCLY/deepveinidle-combat-model/blob/v0.1.0/docs/design.md)。

## 在 Lab 中使用

精通模拟给每套候选传入生效后的最终属性，调用 `estimateCombat` 并将 `task.hours` 设为 24。Lab 使用 `xp` 比较经验，用三组掉落比较收藏，用金币和掉落计算收入。食物与药剂也只返回数量。物价、利润、风险筛选、升级规划和精通排序由调用方负责，见[字段对照](https://github.com/MaryCLY/deepveinidle-combat-model/blob/v0.1.0/docs/mastery.md)。

## 开发和验证

开发时可用 `pnpm pack` 验证包内容。每个正式版本都将该命令生成的 `dvi-lab-combat-model-<版本>.tgz` 上传到对应的 `v<版本>` GitHub Release。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm pack
node scripts/replay.mjs /path/to/game-original.js
node scripts/compare-lab.mjs /path/to/lab
node scripts/compare-mastery.mjs /path/to/lab
node scripts/check-hot.mjs /path/to/lab
node scripts/summarize.mjs /path/to/report.json
```

游戏及 Lab 对照需要本地游戏快照或 Lab 项目。`check-hot.mjs` 直接检查热门经验取整。其余三个回放脚本将逐次结果保留在本机 `.test-artifacts/`，并输出对应的 JSON 路径。`summarize.mjs` 可直接汇总这些文件。样本规模和实测偏差见[验证记录](https://github.com/MaryCLY/deepveinidle-combat-model/blob/v0.1.0/docs/verification.md)。

模型只覆盖普通战斗，不含组队地牢、账号操作或页面。游戏文件及由其生成的模块不随项目分发。参见 [MIT 许可证](LICENSE) 和[资源说明](NOTICE.md)。
