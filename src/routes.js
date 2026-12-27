// Native routing chooses a fresh entrance when coming back from a fight.
export function resolveRoute(game, monster, movement, withFood) {
  const { strideSpeed, playerId, bankId } = movement ?? {};
  if (!Number.isSafeInteger(strideSpeed) || strideSpeed <= 0) throw Error('invalid movement.strideSpeed');
  if (!Number.isSafeInteger(playerId) || playerId < 0) throw Error('invalid movement.playerId');
  if (bankId !== undefined && (!Number.isSafeInteger(bankId) || bankId < 0)) throw Error('invalid movement.bankId');

  const { world } = game;
  const zone = world.zones.find(entry => entry.monsterId === monster.id);
  if (!zone) throw Error('unreachable: combat zone');
  const target = game.combatTargetTile(zone, playerId);
  if (!target) throw Error('unreachable: combat target');
  const bank = game.homeBank({ world }, { ...target, homeBank: bankId });
  if (!bank || (bankId !== undefined && bank.id !== bankId)) throw Error('unreachable: bank');
  const supply = withFood ? bank : game.nearestSite({ world }, 'fountain', target.x, target.y);
  if (!supply) throw Error('unreachable: fountain');

  const start = game.siteEntrance(world, bank.x, bank.y, playerId);
  const stop = game.siteEntrance(world, supply.x, supply.y, withFood ? 0 : playerId, target);
  if (!start || !stop) throw Error('unreachable: site entrance');
  function walk(from, to) {
    const path = game.walkPath(world, from.x, from.y, to.x, to.y);
    if (!Number.isSafeInteger(path?.length) || path.length < 0) throw Error('unreachable: combat path');
    return Math.ceil(path.length * 1000 / strideSpeed);
  }

  const startWalkTicks = walk(start, target);
  const outboundTicks = walk(target, stop);
  const returnTicks = walk(stop, target);
  // Entering the bank, stocking food and switching back add three ticks at startup.
  // A refill includes one banking tick, while time spent drinking is counted separately.
  return {
    zoneId: zone.id, bankId: bank.id, supplyId: supply.id,
    startWalkTicks, outboundTicks, returnTicks,
    startTicks: startWalkTicks + (withFood ? 6 : 3),
    refillTicks: outboundTicks + returnTicks + (withFood ? 8 : 7),
  };
}
