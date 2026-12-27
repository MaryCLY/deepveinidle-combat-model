# 构建战斗规则

在 Node.js 中把可信的游戏 JavaScript 快照编译成 ESM。快照由调用方提供，编译器只解析文本，不联网、不执行输入。导入生成的模块会执行选中的游戏声明。请自行保管原文件和生成文件，使用和分发时遵守原游戏的授权条件。

```js
import { readFile, writeFile } from 'node:fs/promises';
import { compileGameFile } from '@dvi-lab/combat-model/game-file';

const source = await readFile(process.argv[2], 'utf8');
const result = compileGameFile(source);
if (result.diagnostics.length) {
  throw new Error(result.diagnostics.map(d => d.message).join('\n'));
}
await writeFile('./combat-rules.mjs', result.code);
```

生成的模块同时提供命名导出 `gameFile` 和默认导出。两者指向同一个对象。对象的 `source` 与构建结果的 `source` 记录 SHA-256、已知的游戏版本 `sourceVersion` 和来源 `sourceUrl`。

## 识别规则

`compileGameFile(source, { sourceVersion, sourceUrl, symbols })` 按传入的 UTF-8 文本计算 SHA-256。保留下载时的换行符和字节顺序标记。下列两个快照已核对压缩符号。

| 版本 | SHA-256 |
| --- | --- |
| 1.0.1237 | `5fe8e7619f4eeab5eca9f68aadf58f03068ec77399b7ded3820f77f45304059d` |
| 1.0.1238 | `490770fee8999086fb53657db0531b24ad7ccab44b1f208b017d54cfb8530b5d` |

其他快照可提供包含独立声明的 ESM，例如 `export { enemies as monsters }`，或显式指定顶层名称，例如 `symbols: { monsters: 'enemies' }`。同一项优先使用显式映射，然后查找语义命名导出，最后使用摘要对应的映射。仅传入版本号不会启用压缩符号。

| 用途 | 规则名称 |
| --- | --- |
| 战斗时钟、怪物、命中与伤害 | `tickMs`、`monsters`、`hitChance`、`rollPlayerDamage`、`rollMonsterDamage` |
| 经验 | `secondaryXp` |
| 物品品质 | `itemTier`、`rarityThresholds`、`withRarity` |
| 食物和药水 | `foodBuff`、`rootedDuration`、`potions` |
| 宠物、碎片和坐骑 | `combatPetItem`、`combatPetChance`、`voidShardChance`、`voidShardQuantity`、`voidShardItemId`、`mountChance`、`mountItemId`、`mountRarityThresholds` |
| 路线和预测周期 | `world`、`combatTargetTile`、`homeBank`、`nearestSite`、`siteEntrance`、`walkPath`、`predictionStartTick`、`predictionChunkTicks` |
| 热门 | `hotSkill` |

构建结果的 `features` 逐项标记可用性。`diagnostics` 按规则给出缺少映射、缺少声明或外部依赖等原因。只使用部分规则时，可以按所需的 `feature` 筛选诊断。编译失败的规则不会写入输出模块。源码语法错误和无效选项直接抛错。

编译器按原始顺序输出顶层声明及其依赖，输入需要把初始化包含在声明内。对未经核对的快照，编译器会拒绝依赖无初值变量、重复声明或额外顶层执行语句的规则，以免缺失初始化后仍返回空表。构建诊断只检查声明依赖，无法保证任意代码中的副作用均被识别。迁移新版本时，先核对规则的参数、返回值和模块初始化，再与原生战斗流程离线对照。开发脚本 `scripts/native.mjs` 只在上述两个快照上加载原生过程，使用合成角色，不随运行包分发。
