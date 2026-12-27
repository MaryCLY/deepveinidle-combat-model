# 普通战斗的经验与掉落

## 期望产出

`estimateCombat` 按同一时间段内的期望击杀数和期望出手数计算。两者可以是小数，出手包含未命中。每次调用使用固定倍率，热门与常态分段计算后合并。按固定属性估算，末只怪物的部分伤害计经验。

| 结果 | 计算方法 |
| --- | --- |
| `bySkill`、`xp` | `style` 为 `melee`、`ranged` 或 `magic`。该技能使用怪物基础经验，防御和生命使用 `secondaryXp`。分别乘 `xpMultiplier`、`defenceXpMultiplier`、`hitpointsXpMultiplier` 后逐项四舍五入，再乘击杀数，另加按末只怪物已损失生命折算的经验。总经验为三项之和。 |
| `coins` | 枚举怪物金币闭区间，按 32 位无符号随机数取余的概率加权，每种金额乘 `goldMultiplier` 后向下取整。 |
| `normalItems` | 普通掉落概率乘各品质的互斥概率。品质累计阈值乘 `(1 + luck) × rarityMultiplier` 后封顶为 1，再相减。 |
| `rareItems` | 怪物专属掉落概率乘与普通品质相同的倍率，上限为 1。 |
| `extraItems` | 战斗宠物和虚空碎片按击杀计，碎片另乘每次掉落件数。非铁人按所有出手计算坐骑，掉率取决于武器基础间隔 `baseAttackTicks`，品质只取决于 `1 + luck` 和坐骑品质表。 |

物品按完整编号汇总期望数量，保留品质和小数。`luck` 是装备幸运加成，如 20% 填 0.2。`rarityMultiplier` 已计入装备幸运以外的增益。金币和三项经验倍率同样填最终值，均以 1 表示无增益。`ironman` 为布尔值。
