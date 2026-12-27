# Lab 战斗与精通模拟的字段对照

一套生效后的角色属性对应一次 `estimateCombat({character, task, environment})`。按怪物编号选择目标。战斗页传入选定的小时数，精通模拟传入 24 小时。多个目标可以复用同一份结果。

| Lab 使用处 | 期望模型提供的值 | Lab 负责的计算 |
| --- | --- | --- |
| 战斗进度与耗时 | `kills`、`attacks`、`activityTicks`、`elapsedTicks`、`homeBank`、`restocks` | 单位换算、耗时比例与展示 |
| 经验与升级 | `bySkill`、`xp` | 按等级差反推所需击杀、时间及材料 |
| 物品收入 | `coins`、`normalItems`、`rareItems`、`extraItems` | 查价、缺价提示与总收入 |
| 消耗品 | `foodItems`、`potionItems` | 材料成本及利润 |
| 精通 `combatIncome` | 金币和三组掉落 | 用同一份价格表算毛收入 |
| 精通 `combatCollection` | 三组掉落的完整物品编号和数量 | 排除不可收藏物品，按品质计首档收藏点数 |
| 精通 `combatXp` | `xp` | 比较总经验 |

物品表用完整物品编号作键，值为本窗口内的期望件数。小数参与后续计算，最终展示时再取舍。按天显示可乘 `24 / task.hours`。提前阵亡已影响窗口内的产量，折算时仍使用所选小时数。

一次原生模拟以实际阵亡事件判断是否提前结束。静态估算提供 `deathProbability` 和期望运行刻数，由调用方决定可接受的风险。遇到 `status: 'unreachable'` 时跳过该目标。精通预算、候选生成和筛选沿用 Lab 的业务逻辑。
## 接入示例

[scripts/lab-scenario.mjs](../scripts/lab-scenario.mjs) 的 `snapshot` 展示如何从 Lab 的合成角色取得最终属性。[scripts/compare-mastery.mjs](../scripts/compare-mastery.mjs) 把两种估算方式分别交给 Lab 自己的 `optimizeMastery` 搜索，再用未参与筛选的种子逐对复核。可以在本仓库运行以下命令。

```sh
node scripts/compare-mastery.mjs /path/to/lab 8 60001
```

脚本假定 Lab 检出已生成 `src/upstream.js`，并带有对应的 `vendor/game-original.js`。两个数值依次是复核种子个数和首个编号。示例固定普通怪物 20，关闭热门，给 800 点预算。仅在静态估算的阵亡概率为零时，才为 Lab 的筛选器提供 `deaths: 0` 和 `endedEarly: false`。脚本的价格由 Lab 本地生成，模型不需要价格表。

同一候选的静态结果可供三个目标复用。对固定属性重复传入不同种子不会改变估算值。比较接近的候选时，原生复测可检验升级、临时增益、补给间隔和阵亡带来的差异。[验证记录](verification.md)列出了这次对照的样本和结果。

## 低等级角色

单次估算固定当前属性。若目标会使角色多次升级，可以用 Lab 的 `levelXp` 和属性计算器分段。示例在 [scripts/lab-growth.mjs](../scripts/lab-growth.mjs)，适用于无阵亡、常驻倍率不变的配置。

1. 用当前最终属性估算整个时长，以各技能 `bySkill` 和距离下一级的经验差，求最先升级所占的时长比例。
2. 取这个比例的击杀、出手、经验和食物。按实际进度同时更新三个技能，调用 Lab 重新生成属性。
3. 对剩余时间重复。所有分段的权重合计为 1，首趟开销也只摊入一次。

这种做法用整段平均效率近似各等级阶段的效率。不同阶段间的怪物残血、背包余量和攻击进度没有逐项传递。跨热门时段或有阵亡风险时，需要调用方另行处理这些条件。
