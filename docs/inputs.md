# 输入与单位

只传合成角色的计算值。运行入口接收 `createCombatModel(gameFile)`，不会读取角色存档或加载游戏文件。[构建说明](game-file.md)介绍在 Node.js 中生成规则的方法。

## 目标和时长

| 方法 | 目标 | 时间口径 |
| --- | --- | --- |
| `estimateCombatRate({ character, task })` | `task.monsterId` | 连续攻击同一目标的长期平均，包含未命中和过杀 |
| `estimateCombat({ character, task, environment })` | `task.monsterId` | `task.hours` 小时，包含首趟、补给、恢复和阵亡风险 |
| `estimateAll({ character, hours, environment })` | 规则中的全部普通怪物 | 每个目标独立从满血空包开始，按怪物表次序返回数组 |

`monsterId` 为正整数。时长最短一分钟，按整分钟除以 60 传入。已核对快照中每刻 600 毫秒，一小时为 6,000 刻。时间换算使用传入规则的 `tickMs`。

## 最终属性

`character.combat` 中前五项即可估算连续击杀。整段战斗还需其余各项。数值在进入模型前就应完成游戏规定的取整。

| 字段 | 含义 |
| --- | --- |
| `accuracy` | 最终命中值，非负整数。模型按目标防御再算命中率 |
| `armourMultiplier` | 怪物防御参与命中计算的比例，例如忽略一半防御时填 0.5 |
| `maxHit` | 攻击伤害上限，正整数 |
| `baseAttackTicks` | 武器基础出手间隔，正整数。伤害分布和坐骑概率用此值 |
| `attackProgressPerTick` | 加速后每刻的攻击进度，正整数。无加速填 1000 |
| `style` | 当前训练的攻击技能，取 `melee`、`ranged` 或 `magic` |
| `maxHp`、`evasion` | 满血时的生命上限与最终闪避值 |
| `damageReduction` | 初始受到伤害的减免比例，0 到 1 |
| `xpMultiplier` | 当前攻击技能的最终经验倍率 |
| `defenceXpMultiplier`、`hitpointsXpMultiplier` | 防御和生命的最终经验倍率，分别取整 |
| `goldMultiplier` | 每次金币随机金额的倍率 |
| `luck` | 装备幸运加成，20% 填 0.2，无加成填 0 |
| `rarityMultiplier` | 除装备幸运及另算的热门外的最终品质倍率 |
| `ironman` | 布尔值。铁人不产生按出手计算的坐骑掉落 |

倍率以 1 为基准。装备、精通、家园、天赋、药水、祝福、公会和常驻世界增益都由调用方折入最终属性。模型不会根据药水编号再加一次效果。升级后可用新的属性重新计算，见[分段示例](mastery.md)。

## 路线和补给

- `character.movement` 传入 `strideSpeed` 每刻步行进度和 `playerId` 模拟站位编号。一格为 1000 进度。省略 `bankId` 时自动选择仓库。详见[路线](routes.md)。
- `character.food` 用 `itemId` 指定实际食物的完整编号，`healing` 为单份最终治疗量，`perTrip` 为计算背包容量和预留格后的可携带份数，`eatAt` 为进食比例。自动选择或按品质限制时，先由调用方选出实际可用的一种食物。假定仓库有充足库存和存放空间。
- 若该食物会改变最大伤害，提供 `food.fedMaxHit`。若会触发作物减伤，提供 `food.rootedDamageReduction`。均填生效后的最终值。省略某项表示不引入该项临时变化。开局已有常驻效果时直接计入 `combat`。
- 仅泉水恢复时改用 `food: { eatAt: 0, restTicksPerHp: 8 }`。填入休息天赋生效后的单点恢复刻数。
- `character.potions` 是已启用的战斗药剂完整物品编号数组，空数组表示不用药。每类只能指定一种品质。

## 热门

可省略 `environment`，默认关闭热门。若要加入热门，常驻倍率只计算不含热门的部分。

| `environment.hot` | 取值方式 |
| --- | --- |
| `off` | 使用给定倍率 |
| `game` | 从游戏自身的预测起始刻向后计算 |
| `current` | 按 `environment.now` 所给的 Unix 毫秒时间开始计算 |

`environment.scholarBonus` 是额外的热门加成，例如 10% 填 0.1。多套候选共用相同起点。返回的 `windows` 使用相对任务起点的零基区间 `[from, until)`，长度为 `until - from` 刻。

## 结果边界

正常结果的 `status` 为 `ok`。命中率为零时为 `unreachable`，连续击杀耗时和出手数为 `null`。缺失目标、无效输入、不可达路线或游戏规则不完整时应检查抛出的错误。所有物品表均保留品质、完整编号和期望小数。用 `deathProbability` 单独评估风险，按所选时长比较收益。末只怪物经验、补给和生存近似见[模型设计](design.md)。
