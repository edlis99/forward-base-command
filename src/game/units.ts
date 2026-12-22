import { screenedByArmour } from './rampGeometry';
import { availableSpeed, routeRemaining } from './movement';
import { Unit, UnitType, Team, Position, GameState, Stance } from './types';
import { random } from './rng';
import { HIGH_GROUND } from './terrain';
import { isHumanTeam } from './controllers';
import { CONVOY_RELEASE, convoyGap } from './playerSquads';
import {
  UNIT_STATS, CELL_SIZE, VETERANCY_THRESHOLDS, VETERANCY_BONUSES, MOVING_ACC_PENALTY, STATIONARY_ACC_BONUS,
  RETARGET_INTERVAL, RETARGET_HYSTERESIS, MAX_ENGAGE_TIME, DISENGAGE_GRACE, CHASE_STANDOFF, TARGET_LOST_TIMEOUT,
  TARGET_THREAT, SUPPRESSION_RESIST, HEAVY_WEAPON_DAMAGE, SMALL_ARMS_VS_VEHICLE,
} from './constants';
import { getTerrainAt, hasLineOfSight, losInfo, isWorldFootprintPassable, findNearestPassableWorld, deckUnder, deckLane, railings, spanAxis, spanCoords, canStep, crossesRailing } from './terrain';
import { alignBridgeCrossings, canRoundBend, findPath, type RouteBatch } from './pathfinding';
import { COMMITTED, crossingOf, deckFree, LANE_ZONE, lanesOf, laneSpeedFactor, laneSteer, outOfLane, waitingBay } from './bridgeTraffic';
import { isVisibleTo } from './awareness';
import { getUnitGrid, queryNeighbors } from './spatialGrid';
import { spacingRadius, getSquad, cohesionSpeedFactor, catchUpFactor, heldForBoarding } from './playerSquads';

let nextId = 1;
/** Id counter control: a match owns its counter (state.nextUnitId) so ids never depend on other matches in the process. */
export function resetUnitIds(next = 1) { nextId = next; }
export function peekUnitId() { return nextId; }

export function createUnit(type: UnitType, team: Team, x: number, y: number): Unit {
  const stats = UNIT_STATS[type];
  return {
    id: `unit_${nextId++}`,
    type, team,
    pos: { x, y },
    vel: { x: 0, y: 0 },
    targetPos: null,
    path: [],
    waypoints: [],
    attackTarget: null,
    health: stats.maxHealth, maxHealth: stats.maxHealth,
    speed: stats.speed, range: stats.range, damage: stats.damage, armor: stats.armor,
    sightRange: stats.sightRange,
    attackCooldown: stats.attackCooldown, attackTimer: 0,
    reloadTimer: 0, ammo: stats.ammo, maxAmmo: stats.ammo,
    suppression: 0, alive: true, selected: false, inCover: false,
    accuracy: stats.accuracy, critChance: stats.critChance,
    morale: 1.0,
    facing: team === 'player' ? 0 : Math.PI,
    turnRate: stats.turnRate,
    kills: 0, veterancy: 0,
    stance: 'defend', order: 'idle',
    homePos: { x, y },
    fatigue: 0, stuckTimer: 0, lastDamageTime: -999,
    passengers: [], insideOf: null,
    boardTarget: null, groupSpeedCap: null, moveGroupId: null,
    squadId: null, settled: false,
    finalDest: null, lastProgressDist: Infinity, lastProgressTime: 0,
    reactionDelay: 0, prone: false, ambushReady: false, rallyUntil: 0,
    digTimer: 0, coverSeekCooldown: 0, lastAllyDeathTime: -999,
    spottedByEnemy: false, detectionLevel: 0,
    lastKnownPos: null, lastKnownTime: -999,
    engaging: false, aiming: false, engageTime: 0, disengageUntil: 0, retargetTimer: 0,
    lastFireTime: -999, chaseGoal: null, targetLostTimer: 0, chaseRepathTimer: 0,
  };
}

export function distance(a: Position, b: Position): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}

export function angleBetween(from: Position, to: Position): number {
  return Math.atan2(to.y - from.y, to.x - from.x);
}

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function getFlankingBonus(attacker: Unit, target: Unit): number {
  const attackAngle = angleBetween(target.pos, attacker.pos);
  const facingDiff = Math.abs(normalizeAngle(attackAngle - target.facing));
  if (facingDiff > Math.PI * 0.67) return 0.4;
  if (facingDiff > Math.PI * 0.33) return 0.2;
  return 0;
}

export function checkVeterancy(unit: Unit): string | null {
  const newLevel = VETERANCY_THRESHOLDS.findIndex((threshold, i) =>
    i === VETERANCY_THRESHOLDS.length - 1 || unit.kills < VETERANCY_THRESHOLDS[i + 1]
  );
  if (newLevel > unit.veterancy) {
    unit.veterancy = newLevel;
    const bonus = VETERANCY_BONUSES[newLevel];
    unit.accuracy = Math.min(0.95, UNIT_STATS[unit.type].accuracy * bonus);
    unit.damage = UNIT_STATS[unit.type].damage * bonus;
    if (unit.team === 'player') {
      return `${unit.type} promoted to ${['Rookie', 'Regular', 'Veteran', 'Elite'][newLevel]}`;
    }
  }
  return null;
}

function isVehicle(u: Unit) { return u.type === 'tank' || u.type === 'apc'; }
/** How far ahead a driver watches for the vehicle in front (px): a little over a march interval. */
const VEHICLE_LOOKAHEAD = 2.6 * CELL_SIZE;

/** Cancel deferred actions as well as movement when replacing a player order. */
export function clearUnitOrders(unit: Unit) {
  unit.targetPos = null;
  unit.path = [];
  unit.waypoints = [];
  unit.finalDest = null;
  unit.attackTarget = null;
  unit.boardTarget = null;
  if (unit.alive && !unit.insideOf && unit.transfer && unit.transfer.lift > 0) {
    unit.transfer.finishAtFoot = true;
  } else unit.transfer = undefined;
  unit.digOnArrive = false;
  unit.holdOnArrive = false;
  unit.coverTarget = undefined; unit.arrivalFacing = undefined; unit.waiting = undefined;
  unit.groupSpeedCap = null;
  unit.moveGroupId = null;
  unit.squadId = null;
  unit.settled = false;
  unit.vel = { x: 0, y: 0 };
  unit.engaging = false; unit.aiming = false; unit.engageTime = 0; unit.reversing = false;
  unit.convoyAhead = undefined; unit.convoyGap = undefined;
  unit.chaseGoal = null; unit.targetLostTimer = 0;
  unit.order = 'idle';
}

/**
 * Set destination using A* pathfinding. Stores `finalDest` for re-paths.
 * `via`: checkpoints to pass on the way, in order (a group's shared route),
 * so units sent together cannot pick different ways round a lake or a wood.
 */
export function setDestination(unit: Unit, state: GameState, dest: Position, repath = false, batch?: RouteBatch, via?: Position[]) {
  // A recovery path must not reset formation progress and strand the leaders.
  const fractionLeft = repath ? Math.min(1, routeRemaining(unit) / Math.max(1, unit.routeLength ?? 1)) : 1;
  if (!repath) {
    unit.coverTarget = undefined; unit.holdOnArrive = false; unit.reversing = false;
    unit.noProgressRepaths = 0; unit.stuckTimer = 0; unit.trafficWait = 0; unit.pivotTime = 0;
  }
  const vehicle = isVehicle(unit);
  const helicopter = unit.type === 'helicopter';
  const reachableDest = findNearestPassableWorld(state.terrain, dest.x, dest.y, vehicle, helicopter, 12);
  unit.finalDest = { ...reachableDest };
  // Over a bridge, units drive the deck end to end (rule M14).
  let route: Position[] = [];
  if (via?.length && !helicopter) {
    let from = unit.pos;
    for (const p of via) {
      const leg = findPath(state.terrain, from, p, unit.type, true, batch);
      if (!leg.length) continue;
      route.push(...leg); from = route[route.length - 1];
    }
    const last = findPath(state.terrain, from, reachableDest, unit.type, true, batch);
    route = last.length ? route.concat(last) : [];
  }
  if (!route.length) route = findPath(state.terrain, unit.pos, reachableDest, unit.type, true, batch);
  const path = helicopter ? route : alignBridgeCrossings(state.terrain, unit.pos, route, vehicle);
  if (path.length === 0) {
    unit.targetPos = null;
    unit.path = [];
    unit.finalDest = null;
    unit.groupSpeedCap = null;
    unit.moveGroupId = null; unit.squadId = null;
    return;
  }
  unit.inCover = false;
  unit.path = path;
  unit.targetPos = unit.path.shift() ?? null;
  unit.routeLength = routeRemaining(unit) / Math.max(.01, fractionLeft);
  unit.lastProgressDist = distance(unit.pos, unit.targetPos);
  unit.lastProgressTime = state.time;
}

/** Local avoidance via spatial grid: keeps per-type personal spacing. */
function separation(unit: Unit, state: GameState) {
  let sx = 0, sy = 0, pace = 1;
  const veh = isVehicle(unit) && unit.targetPos != null;
  // A driver looks a full march interval ahead, not just past the bumper.
  const radius = veh ? VEHICLE_LOOKAHEAD : Math.max(32, spacingRadius(unit) * 2);
  const grid = getUnitGrid(state);
  const to = unit.targetPos ?? unit.pos;
  const routeLength = Math.hypot(to.x - unit.pos.x, to.y - unit.pos.y) || 1;
  const forwardX = (to.x - unit.pos.x) / routeLength, forwardY = (to.y - unit.pos.y) / routeLength;
  for (const o of queryNeighbors(grid, unit.pos.x, unit.pos.y, radius, unit)) {
    if (!o.alive || o.team !== unit.team || o.insideOf || unit.boardTarget === o.id) continue;
    if ((o.type === 'helicopter') !== (unit.type === 'helicopter')) continue;
    const min = spacingRadius(unit) + spacingRadius(o);
    const dx = unit.pos.x - o.pos.x;
    const dy = unit.pos.y - o.pos.y;
    const d = Math.hypot(dx, dy);
    // Anticipate traffic before touching. Pass on the right when directly
    // opposed; otherwise choose the open side of the nearby friendly.
    const along = -dx * forwardX - dy * forwardY;
    const lateral = dx * forwardY - dy * forwardX;
    // March discipline: a vehicle behind another friendly vehicle in its lane,
    // going the same way (or halted on the move), keeps its interval and
    // follows. It does not nose up to the hull ahead and swerve round it.
    // A group-mate held for the group with this vehicle right behind it in its
    // lane is waiting for the queue it is blocking: tell it to drive on.
    if (veh && isVehicle(o) && o.targetPos && o.squadId != null && o.squadId === unit.squadId && along > 0
      && along < convoyGap(unit, o) * 1.2 && Math.abs(lateral) < min * 1.15) o.tailgatedAt = state.time;
    // One held for the group may be waiting for this very unit: pass it instead.
    if (veh && isVehicle(o) && o.targetPos && o.waiting !== 'formation' && (o.groupHold ?? 1) > .6 && !unit.convoyAhead && along > 0 && Math.abs(lateral) < min * 1.15) {
      const speed = Math.hypot(o.vel.x, o.vel.y);
      const sameWay = speed > 2 ? (o.vel.x * forwardX + o.vel.y * forwardY) > speed * .5
        : Math.cos(o.facing - Math.atan2(forwardY, forwardX)) > .5;
      // Only behind one further on (nearer its destination): the queue has a
      // head that is never waiting on anyone, so it cannot close in a loop.
      const remaining = routeRemaining(unit), theirs = routeRemaining(o);
      if (sameWay && (theirs < remaining || (theirs === remaining && o.id < unit.id))) {
        const gap = convoyGap(unit, o);
        const follow = Math.max(0, Math.min(1, (along - gap * .45) / (gap * .55)));
        pace = Math.min(pace, follow);
        if (d < min) { const w = (min - d) / min; sx += (dx / d) * w; sy += (dy / d) * w; }
        continue;
      }
    }
    if (along > 0 && along < min + 18 && Math.abs(lateral) < min && d < min + 18) {
      const side = lateral > 2 ? -1 : 1;
      // Ease into avoidance on approach instead of switching on a full sidestep at the radius.
      const approach = Math.min(1, (min + 18 - d) / 14);
      // Friends already heading our way should form a queue through gaps.
      // Ease back instead of alternately overtaking them on either side.
      const following = !unit.convoyAhead && o.targetPos && !o.waiting && (o.vel.x * forwardX + o.vel.y * forwardY) > 2;
      if (following && along > min * .45 && Math.abs(lateral) < min * .84) {
        pace = Math.min(pace, Math.max(.22, (d - min * .62) / min));
      }
      const strength = (following ? .52 : 1.6) * (1 - Math.abs(lateral) / min) * approach;
      sx += -forwardY * side * strength; sy += forwardX * side * strength;
    }
    if (d === 0) { const side = unit.id < o.id ? 1 : -1; sx += side; sy += side * .5; }
    if (d > 0 && d < min) {
      const w = (min - d) / min;
      sx += (dx / d) * w;
      sy += (dy / d) * w;
    }
  }
  const len = Math.hypot(sx, sy);
  if (len > 1.5) { sx = (sx / len) * 1.5; sy = (sy / len) * 1.5; }
  return { x: sx, y: sy, pace };
}

export function moveUnit(unit: Unit, dt: number, state: GameState) {
  if (!unit.alive) return;
  if (unit.insideOf) return;

  // Refresh cover even while idle/holding. Previously this only happened at
  // the end of active movement, so a unit that finished digging never gained
  // the trench's armor benefit.
  unit.waiting = undefined;
  const occupiedTerrain = getTerrainAt(state.terrain, unit.pos.x, unit.pos.y);
  unit.inCover = unit.type === 'infantry' && (!unit.targetPos || unit.engaging) && (occupiedTerrain?.coverBonus ?? 0) > 0;

  // Entrenching: stay still, accrue dig progress
  if (unit.order === 'entrench') {
    unit.vel.x *= 0.6; unit.vel.y *= 0.6;
    unit.targetPos = null; unit.path = []; unit.finalDest = null;
    return;
  }

  // Suppressed/pinned units don't move
  if (unit.prone && unit.suppression > 0.5) {
    unit.vel.x *= 0.7; unit.vel.y *= 0.7;
    return;
  }

  // Ordered to move out once its infantry are aboard: wait for them.
  if (unit.targetPos && heldForBoarding(state, unit)) {
    unit.vel.x *= .5; unit.vel.y *= .5;
    unit.waiting = 'formation'; unit.lastProgressTime = state.time; unit.stuckTimer = 0;
    return;
  }

  // Attack-move: stand and fight instead of walking through the contact. The
  // destination and queued legs are kept, so the advance resumes by itself.
  if (unit.engaging && unit.targetPos) {
    unit.vel.x *= 0.5; unit.vel.y *= 0.5;
    unit.lastProgressTime = state.time;
    unit.stuckTimer = 0;
    return;
  }

  // Pop user waypoint when current target reached
  if (!unit.targetPos) {
    if (unit.path.length > 0) {
      const nextPathPoint = unit.path.shift();
      if (nextPathPoint) unit.targetPos = nextPathPoint;
      unit.lastProgressDist = distance(unit.pos, unit.targetPos);
      unit.lastProgressTime = state.time;
    } else if (unit.waypoints.length > 0) {
      if (getSquad(state, unit)?.coordinated) { unit.vel = { x: 0, y: 0 }; unit.waiting = 'formation'; return; }
      const next = unit.waypoints.shift();
      if (next) {
        setDestination(unit, state, next);
        unit.arrivalFacing = next.facing;
        unit.order = next.attackMove ? 'attack_move' : 'move';
        const sq = getSquad(state, unit);
        if (sq) { sq.slots[unit.id] = next; sq.state = 'moving'; }
      }
      if (!unit.targetPos) return;
    } else {
      unit.vel.x = 0; unit.vel.y = 0;
      unit.fatigue = Math.max(0, unit.fatigue - dt * 0.15);
      if (unit.arrivalFacing != null) {
        const turn = normalizeAngle(unit.arrivalFacing - unit.facing);
        unit.facing += Math.sign(turn) * Math.min(Math.abs(turn), unit.turnRate * dt);
      }
      return;
    }
  }

  if (!unit.targetPos) return;

  const veh = isVehicle(unit);
  const heli = unit.type === 'helicopter';
  const popRadius = unit.path.length > 0
    ? (veh ? 6 : 4)
    : (unit.holdOnArrive ? 2 : veh ? 4 : 2.5);

  let distToTarget = distance(unit.pos, unit.targetPos);
  // A corner is guidance, not a parking place. Round clear bends before
  // steering hard towards a point that a friendly may already occupy.
  const rounding = unit.path.length > 0 && distToTarget < (veh ? 22 : 13)
    && canRoundBend(state.terrain, unit.pos, unit.targetPos, unit.path[0], veh);
  if (distToTarget < popRadius || rounding) {
    if (unit.path.length > 0) {
      const nextPathPoint = unit.path.shift();
      if (nextPathPoint) unit.targetPos = nextPathPoint;
      distToTarget = unit.lastProgressDist = distance(unit.pos, unit.targetPos);
      unit.lastProgressTime = state.time;
    } else {
      // Rule M3: a vehicle that backed into place keeps its front where it was.
      if (unit.reversing) { unit.arrivalFacing = unit.facing; unit.reversing = false; }
      arriveHere(unit);
      return;
    }
  }

  const terrain = getTerrainAt(state.terrain, unit.pos.x, unit.pos.y);

  // Rule M15: vehicles keep to a bridge's lanes (see bridgeTraffic). On the
  // deck and lining up for it, a vehicle drives its lane, holds its interval
  // behind the one ahead and, before a one-lane deck, waits pulled over while
  // traffic comes the other way.
  const crossing = veh && !heli ? crossingOf(unit, state) : null;
  // Driving off the deck a vehicle is past the narrows: it passes the queue
  // waiting there as on any road, but never backs up onto the deck.
  const lane = !!crossing && !crossing.leaving && crossing.s > -LANE_ZONE;
  let steerTo: Position = unit.targetPos, laneFactor = 1;
  const waitingFor = !!crossing && lane && !crossing.onDeck && (crossing.s < COMMITTED || !!unit.bay) && !deckFree(unit, crossing, state);
  if (!waitingFor) unit.bay = undefined;
  if (crossing && lane) {
    if (crossing.dir && (crossing.onDeck || crossing.s > -1.2 || lanesOf(crossing.span) === 2)) steerTo = laneSteer(unit, crossing);
    if (waitingFor) {
      const bay = waitingBay(unit, crossing, state);
      if (bay) {
        steerTo = bay;
        laneFactor = Math.max(0, Math.min(1, (distance(unit.pos, bay) - 3) / (CELL_SIZE * .6)));
      } else laneFactor = Math.max(0, Math.min(1, (-crossing.s - 1.1) / .5));
    }
    if (!unit.bay) laneFactor = Math.min(laneFactor, laneSpeedFactor(unit, crossing, state));
    if (laneFactor < .03) {
      // Holding the interval, or waiting for the deck: never backing away or squeezing past.
      unit.vel.x *= .5; unit.vel.y *= .5; unit.waiting = 'traffic';
      unit.lastProgressTime = state.time; unit.stuckTimer = 0;
      return;
    }
  }

  const dx = steerTo.x - unit.pos.x;
  const dy = steerTo.y - unit.pos.y;
  const dlen = Math.hypot(dx, dy) || 1;
  const dirX = dx / dlen, dirY = dy / dlen;

  // separation as small positional nudge, weaker close to final dest (none in a bridge lane)
  const sep = lane ? { x: 0, y: 0, pace: 1 } : separation(unit, state);
  const finalDist = unit.finalDest ? distance(unit.pos, unit.finalDest) : 999;
  const sepWeight = .12 + .68 * Math.max(0, Math.min(1, (Math.min(finalDist, distToTarget) / CELL_SIZE - .55) / .95));

  const travelAngle = Math.atan2(dirY + sep.y * sepWeight, dirX + sep.x * sepWeight);
  // Rule M3: a vehicle whose destination is a short, straight hop behind it
  // backs up instead of turning round on the spot.
  const goal = unit.finalDest ?? unit.targetPos;
  const goalDist = distance(unit.pos, goal);
  if (veh && !heli && !lane) {
    const behind = Math.abs(normalizeAngle(travelAngle - unit.facing)) > REVERSE_BEHIND;
    if (!unit.reversing && behind && goalDist < REVERSE_MAX_DIST && unit.path.length <= 1 && unit.waypoints.length === 0) unit.reversing = true;
    else if (unit.reversing && (goalDist >= REVERSE_MAX_DIST * 1.3 || unit.path.length > 1)) unit.reversing = false;
  } else unit.reversing = false;
  const desiredAngle = unit.reversing ? normalizeAngle(travelAngle + Math.PI) : travelAngle;

  const facingDelta = normalizeAngle(desiredAngle - unit.facing);
  const maxTurn = unit.turnRate * dt;
  // A soldier (or helicopter) with a target keeps facing it; only hulls must steer by heading.
  if (!(unit.aiming && !veh)) {
    if (Math.abs(facingDelta) > maxTurn) unit.facing += Math.sign(facingDelta) * maxTurn;
    else unit.facing = desiredAngle;
  }

  // A slow pivot is progress. Re-running A* before a hull can face its route wastes
  // a frame, resets its waypoint, and can keep it pivoting forever at a corner.
  if (veh) {
    const pivoting = maxTurn > 0 && Math.abs(facingDelta) > Math.PI / 3 && !unit.stuckTimer;
    unit.pivotTime = pivoting ? (unit.pivotTime ?? 0) + dt : 0;
    if (pivoting && unit.pivotTime < Math.PI / unit.turnRate) {
      unit.lastProgressTime = state.time;
      unit.lastProgressDist = distToTarget;
    }
  }
  const alignment = Math.cos(facingDelta);
  const alignFactor = veh ? Math.max(0, alignment) ** 2 : (alignment > 0 ? 1 : 0.6);

  const squad = getSquad(state, unit);
  // Never hold for the group on a bridge or just off its ends: a unit waiting
  // there blocks the deck for everyone behind it (rule M14).
  const onCrossing = lane || (!heli && !!deckUnder(state.terrain, unit.pos.x, unit.pos.y, veh ? BRIDGE_CLEARANCE + 2 : BRIDGE_CLEARANCE, 6));
  let cohesionFactor = squad && !onCrossing ? cohesionSpeedFactor(unit, squad) : 1;
  // A vehicle with a group-mate queued right behind it drives on: holding it
  // for the stragglers would hold up the very vehicle it is waiting for.
  if (unit.tailgatedAt !== undefined && state.time - unit.tailgatedAt < .3) cohesionFactor = Math.max(cohesionFactor, .9);
  unit.groupHold = cohesionFactor;
  const attainable = availableSpeed(unit, state);
  const catchUp = squad ? catchUpFactor(unit, squad) : 1;
  const pacedSpeed = unit.groupSpeedCap == null ? attainable : Math.min(attainable, unit.groupSpeedCap * catchUp);
  if (cohesionFactor === 0 || (squad?.coordinated && pacedSpeed < .01)) {
    unit.waiting = 'formation'; unit.vel = { x: 0, y: 0 };
    unit.lastProgressTime = state.time; return;
  }
  // Arrival easing: ramp down over the last stretch so units settle in slot
  // instead of overshooting and circling.
  const remaining = unit.finalDest ? distance(unit.pos, unit.finalDest) : 999;
  const brakeDistance = Math.max(10, pacedSpeed * (veh ? .95 : .55));
  const arrivalFactor = unit.path.length === 0 ? Math.min(1, Math.max(.19, remaining / brakeDistance)) : 1;
  // Rule M10, road march: keep the interval behind the unit ahead in the column.
  let convoyFactor = 1;
  if (unit.convoyAhead) {
    const ahead = state.units.find(o => o.id === unit.convoyAhead);
    const deploying = remaining < CONVOY_RELEASE;
    if (!ahead || !ahead.alive || ahead.insideOf || !ahead.targetPos || deploying) { unit.convoyAhead = undefined; unit.convoyGap = undefined; }
    // Keep moving on a crossing, and never wait for a leader that has fallen
    // behind (on a narrow deck it can only come past once this unit moves on)
    // or that is itself held up by traffic (often by this unit, standing on
    // its way: both would wait for good).
    else if (!onCrossing && ahead.waiting !== 'traffic' && (ahead.pos.x - unit.pos.x) * dirX + (ahead.pos.y - unit.pos.y) * dirY > -CELL_SIZE * .25) {
      const gap = unit.convoyGap ?? CELL_SIZE * 1.5, d = distance(unit.pos, ahead.pos);
      convoyFactor = Math.max(0, Math.min(1, (d - gap * .6) / (gap * .4)));
      if (convoyFactor < .05) {
        // Holding the interval is waiting, not being stuck.
        unit.vel.x *= .6; unit.vel.y *= .6; unit.waiting = 'formation'; unit.lastProgressTime = state.time; return;
      }
    }
  }
  if (sep.pace < .03) {
    // Holding the interval behind the vehicle ahead is waiting, not being stuck.
    unit.vel.x *= .6; unit.vel.y *= .6; unit.waiting = 'interval'; unit.lastProgressTime = state.time; return;
  }
  const speed = pacedSpeed * sep.pace * alignFactor * cohesionFactor * arrivalFactor * convoyFactor * laneFactor * (unit.reversing ? REVERSE_SPEED : 1);


  // Infantry can sidestep and should track the route directly. Driving them by
  // facing caused wide arcs that clipped obstacles and repeatedly rebuilt A*.
  const steerX = dirX + sep.x * sepWeight, steerY = dirY + sep.y * sepWeight;
  const steerLength = Math.hypot(steerX, steerY) || 1;
  // Rule M1: hulls only ever move along their heading (forwards, or backwards
  // when reversing); they never slide sideways.
  if (veh) {
    const fx = Math.cos(unit.facing), fy = Math.sin(unit.facing);
    const along = unit.vel.x * fx + unit.vel.y * fy;
    const target = unit.reversing ? -speed : speed;
    // Keep inertia along the hull, even while the heading changes.
    const velocity = along + (target - along) * (1 - Math.exp(-dt * 5.8));
    unit.vel.x = fx * velocity;
    unit.vel.y = fy * velocity;
  } else {
    const response = 1 - Math.exp(-dt * 13);
    unit.vel.x += (steerX / steerLength * speed - unit.vel.x) * response;
    unit.vel.y += (steerY / steerLength * speed - unit.vel.y) * response;
  }

  const nextX = unit.pos.x + unit.vel.x * dt;
  const nextY = unit.pos.y + unit.vel.y * dt;
  const nextT = getTerrainAt(state.terrain, nextX, nextY);
  const stepOk = heli || canStep(state.terrain, unit.pos.x, unit.pos.y, nextX, nextY, veh);
  const neighbors = heli ? [] : queryNeighbors(getUnitGrid(state), nextX, nextY, 32, unit)
    .filter(other => other.alive && !other.insideOf && other.team === unit.team && other.type !== 'helicopter' && unit.boardTarget !== other.id
      && !(lane && crossing && outOfLane(other, crossing)));
  const trafficAt = (x: number, y: number) => neighbors.some(other => {
    const limit = (spacingRadius(unit) + spacingRadius(other)) * .6;
    const before = distance(unit.pos, other.pos), after = Math.hypot(x - other.pos.x, y - other.pos.y);
    return after < limit && after < before - .001;
  });
  // Rule M12: soldiers give way to vehicles. A stationary friendly soldier in
  // a vehicle's way steps aside (a short, passable sidestep), instead of the
  // vehicle waiting for him or stopping short of its slot.
  if (veh && trafficAt(nextX, nextY)) {
    const fx = Math.cos(unit.facing), fy = Math.sin(unit.facing);
    for (const other of neighbors) {
      // Also a soldier only standing for his group or for traffic: on a bridge
      // or a narrow street he would otherwise hold the vehicle up for good.
      if (other.type !== 'infantry' || (other.targetPos && !other.waiting) || other.insideOf || other.team !== unit.team) continue;
      const limit = (spacingRadius(unit) + spacingRadius(other)) * .6;
      if (Math.hypot(nextX - other.pos.x, nextY - other.pos.y) >= limit) continue;
      const side = (other.pos.x - unit.pos.x) * -fy + (other.pos.y - unit.pos.y) * fx >= 0 ? 1 : -1;
      const step = Math.min(limit, 40 * dt);
      const x = other.pos.x - fy * side * step, y = other.pos.y + fx * side * step;
      if (canStep(state.terrain, other.pos.x, other.pos.y, x, y, false)) {
        other.pos = { x, y };
        if (other.homePos) other.homePos = { ...other.pos };
      }
    }
  }
  // Rule M13: a vehicle blocked by a parked friendly vehicle drives round it:
  // a short detour point beside the blocker, on the side towards the goal.
  if (veh && !lane && trafficAt(nextX, nextY) && state.time >= (unit.detourAt ?? 0)) {
    const blocker = neighbors.find(o => (o.type === 'tank' || o.type === 'apc') && !o.targetPos && o.team === unit.team &&
      Math.hypot(nextX - o.pos.x, nextY - o.pos.y) < (spacingRadius(unit) + spacingRadius(o)) * .6);
    if (blocker && unit.targetPos) {
      const goalPos = unit.finalDest ?? unit.targetPos;
      const bx = blocker.pos.x - unit.pos.x, by = blocker.pos.y - unit.pos.y, bl = Math.hypot(bx, by) || 1;
      const px = -by / bl, py = bx / bl;
      const side = (goalPos.x - blocker.pos.x) * px + (goalPos.y - blocker.pos.y) * py >= 0 ? 1 : -1;
      const clear = (spacingRadius(unit) + spacingRadius(blocker)) * 1.6;
      for (const sgn of [side, -side]) {
        const d = { x: blocker.pos.x + px * sgn * clear + bx / bl * clear * .5, y: blocker.pos.y + py * sgn * clear + by / bl * clear * .5 };
        if (isWorldFootprintPassable(state.terrain, d.x, d.y, true)) {
          unit.path.unshift({ ...unit.targetPos });
          unit.targetPos = d;
          unit.detourAt = state.time + 2;
          unit.lastProgressDist = distance(unit.pos, d); unit.lastProgressTime = state.time;
          break;
        }
      }
    }
  }
  if (trafficAt(nextX, nextY)) {
    // Sidestep / reverse out of a bottleneck while keeping the same route.
    // Vehicles use a slow reverse; infantry may sidestep freely. This is a
    // continuous step, never a teleport or permission to cross another hull.
    // In a bridge lane a vehicle only waits: there is no room to step aside.
    const step = speed * dt * (veh ? .35 : .7);
    const offsets = lane ? [] : crossing ? [.35, -.35, 1.15, -1.15] : veh ? [Math.PI, .35, -.35] : [Math.PI / 2, -Math.PI / 2, 2.1, -2.1, Math.PI];
    for (const offset of offsets) {
      const angle = unit.facing + offset;
      const x = unit.pos.x + Math.cos(angle) * step, y = unit.pos.y + Math.sin(angle) * step;
      if (!trafficAt(x, y) && canStep(state.terrain, unit.pos.x, unit.pos.y, x, y, veh)) {
        unit.pos = { x, y }; break;
      }
    }
    unit.vel = { x: 0, y: 0 }; unit.waiting = 'traffic';
    unit.lastProgressTime = state.time;
    // A soldier held up close to a route point (a parked vehicle standing on
    // it) takes the next one: route points are only guidance on the way.
    if (!veh && unit.path.length > 0 && distToTarget < CELL_SIZE && (unit.trafficWait ?? 0) > 1.5) {
      unit.targetPos = unit.path.shift() ?? unit.targetPos;
      unit.lastProgressDist = distance(unit.pos, unit.targetPos!);
    }
    // A friendly has settled beside the slot: close enough is arrived, instead
    // of yielding forever one step short of a crowded square.
    unit.trafficWait = (unit.trafficWait ?? 0) + dt;
    const toGo = unit.finalDest ? distance(unit.pos, unit.finalDest) : Infinity;
    const lastLeg = unit.waypoints.length === 0;
    if (lastLeg && ((unit.path.length <= 1 && toGo < CELL_SIZE * 1.3 && unit.trafficWait > 2.5) ||
        (toGo < CELL_SIZE * 4 && unit.trafficWait > 6))) {
      // Close enough in a jammed square: stop here instead of yielding forever.
      unit.trafficWait = 0; unit.waiting = undefined;
      arriveHere(unit);
    } else if (unit.trafficWait > 10 && unit.finalDest) {
      // Long jam further out: plan the route again; another way round may be free.
      unit.trafficWait = 0;
      setDestination(unit, state, unit.finalDest, true);
    }
    return;
  }
  // Decay rather than reset: a unit that alternates between yielding and
  // creeping is still stuck in traffic.
  unit.trafficWait = Math.max(0, (unit.trafficWait ?? 0) - dt * .5);
  if (stepOk) {
    unit.pos.x = nextX; unit.pos.y = nextY;
    if (!heli) keepOnDeck(unit, state);
    unit.stuckTimer = 0;
    if (!heli && nextT && (nextT.type === 'tall_grass' || (nextT.type === 'forest' && veh))) {
      nextT.trampled = true;
    }
  } else {
    // Try a lateral slide before giving up: walking along a wall/hedge edge is
    // what a real squad does instead of stalling and rebuilding the whole route.
    const perpX = -unit.vel.y, perpY = unit.vel.x;
    const plen = Math.hypot(perpX, perpY) || 1;
    let slid = false;
    // On a deck there is no sliding sideways (nor recovering) off it; lining up on land there is.
    const onDeck = !!crossing?.onDeck;
    for (const sign of onDeck ? [] : [1, -1]) {
      const sx = unit.pos.x + (perpX / plen) * speed * dt * sign;
      const sy = unit.pos.y + (perpY / plen) * speed * dt * sign;
      const ok = canStep(state.terrain, unit.pos.x, unit.pos.y, sx, sy, veh);
      if (ok) {
        unit.pos.x = sx; unit.pos.y = sy;
        unit.vel.x = (perpX / plen) * speed * sign * 0.6;
        unit.vel.y = (perpY / plen) * speed * sign * 0.6;
        slid = true;
        break;
      }
    }
    if (!slid) { unit.vel.x = 0; unit.vel.y = 0; }
    unit.stuckTimer += dt;
    if (unit.stuckTimer > 0.45) {
      // Recover from terrain changes or an invalid edge before rebuilding.
      const recovered = findNearestPassableWorld(state.terrain, unit.pos.x, unit.pos.y, veh, heli, 4);
      // Never through a bridge railing, nor off a deck: then the unit only plans afresh from where it is.
      if (heli || (!onDeck && !crossesRailing(state.terrain, unit.pos.x, unit.pos.y, recovered.x, recovered.y))) { unit.pos.x = recovered.x; unit.pos.y = recovered.y; }
      const dest = unit.finalDest ?? unit.targetPos;
      if (dest) setDestination(unit, state, dest, true);
      unit.stuckTimer = 0;
    }
  }


  // No-progress detector: if dist to target hasn't shrunk in ~0.7s, re-path to final dest.
  if (unit.targetPos && state.time - unit.lastProgressTime > 0.7) {
    const newDist = distance(unit.pos, unit.targetPos);
    // A very slow final approach on rough ground is still progress.
    if (newDist + Math.min(2, Math.max(.25, speed * .22)) >= unit.lastProgressDist) {
      // Boxed in a few cells short of a crowded destination (e.g. two hulls
      // nose to nose in a square): stop there instead of re-planning forever.
      unit.noProgressRepaths = (unit.noProgressRepaths ?? 0) + 1;
      if (unit.noProgressRepaths >= 6 && unit.waypoints.length === 0 && unit.finalDest && distance(unit.pos, unit.finalDest) < CELL_SIZE * 3) {
        unit.noProgressRepaths = 0;
        arriveHere(unit);
        return;
      }
      const dest = unit.finalDest ?? unit.targetPos;
      if (dest) setDestination(unit, state, dest, true);
    } else {
      unit.noProgressRepaths = 0;
      unit.lastProgressDist = newDist;
      unit.lastProgressTime = state.time;
    }
  }

  const fatigueGain = (terrain ? terrain.fatigueRate : 1) * (heli ? 0.05 : veh ? 0.08 : 0.12) * dt;
  unit.fatigue = Math.min(1, unit.fatigue + fatigueGain);

  const cur = getTerrainAt(state.terrain, unit.pos.x, unit.pos.y);
  unit.inCover = unit.type === 'infantry' && (!unit.targetPos || unit.engaging) && (cur?.coverBonus ?? 0) > 0;
}

function speedMagnitude(unit: Unit) { return Math.hypot(unit.vel.x, unit.vel.y); }

/** Cells beyond a bridge's ends where units still keep moving instead of waiting for their group. */
const BRIDGE_CLEARANCE = 2.5;
/** Half a unit's width in cells (a tank is about 3.5 m wide, a cell 16 m). */
const HALF_WIDTH: Record<string, number> = { tank: .11, apc: .1, infantry: .03, helicopter: 0 };
/**
 * Rule M14: on a bridge a unit stays on the deck, inside its railings,
 * instead of walking across the river beside it; on a narrow deck vehicles
 * are kept to its centre line.
 */
function keepOnDeck(unit: Unit, state: GameState) {
  // Only a unit on the deck: one beside it is never pulled through the railing.
  const span = deckUnder(state.terrain, unit.pos.x, unit.pos.y);
  if (!span) return;
  const { along, across } = spanCoords(span, unit.pos.x, unit.pos.y), rail = railings(span);
  // Past the railings the deck lies on the bank, open at the sides.
  if (along < rail.from || along > rail.to) return;
  const room = Math.max(0, deckLane(span) - (HALF_WIDTH[unit.type] ?? .05));
  if (Math.abs(across) <= room) return;
  const { ax, ay, ux, uy } = spanAxis(span), side = Math.sign(across) * room;
  unit.pos.x = (ax + ux * along - uy * side) * CELL_SIZE;
  unit.pos.y = (ay + uy * along + ux * side) * CELL_SIZE;
}

/** Movement rule M3: reverse when the goal is behind (over 110° off the hull) and closer than this. */
export const REVERSE_BEHIND = 110 * Math.PI / 180;
export const REVERSE_MAX_DIST = 6 * CELL_SIZE;
/** Vehicles back up at this share of their speed. */
export const REVERSE_SPEED = 0.45;

/** Treat the current spot as the end of the move (used when the exact slot cannot be reached). */
function arriveHere(unit: Unit) {
  unit.reversing = false;
  unit.targetPos = null; unit.path = []; unit.finalDest = null; unit.homePos = { ...unit.pos };
  unit.vel = { x: 0, y: 0 };
  if (unit.waypoints.length === 0 && unit.order !== 'hold_position' && unit.order !== 'patrol' && unit.order !== 'attack') {
    unit.order = unit.holdOnArrive ? 'hold_position' : 'idle';
    unit.holdOnArrive = false; unit.groupSpeedCap = null; unit.moveGroupId = null;
  }
}

/**
 * How strongly `attacker`'s fire shakes `target`. Rifle fire pins infantry but
 * barely rattles armour; main guns and rockets shake everything a little.
 */
export function suppressionScale(attacker: Unit, target: Unit): number {
  let scale = SUPPRESSION_RESIST[target.type];
  if (isVehicle(target) || target.type === 'helicopter') {
    if (attacker.damage < HEAVY_WEAPON_DAMAGE) scale *= SMALL_ARMS_VS_VEHICLE;
  }
  return scale;
}

/** Higher = more worth shooting right now. Combines proximity, threat, effectiveness and urgency. */
export function scoreTarget(unit: Unit, enemy: Unit, dist: number, state: GameState): number {
  const proximity = 1 - Math.min(1, dist / Math.max(1, unit.range));
  const smallArms = unit.damage < HEAVY_WEAPON_DAMAGE;
  const effectiveness = 1 - enemy.armor / (enemy.armor + 50) * (smallArms ? 1.4 : 0.6);
  const shootingMe = enemy.attackTarget === unit.id && state.time - enemy.lastFireTime < 3 ? 0.5 : 0;
  const wounded = 1 - enemy.health / enemy.maxHealth;
  return proximity * 0.9 + TARGET_THREAT[enemy.type] * 0.6 + Math.max(0, effectiveness) * (smallArms ? 0.9 : 0.5) + wounded * 0.3 + shootingMe;
}

/** Best visible, in-range enemy with a clear line of fire; the current target keeps its place unless clearly outscored. */
function pickTarget(unit: Unit, state: GameState, current?: Unit): Unit | undefined {
  const heli = unit.type === 'helicopter';
  let best: Unit | undefined, bestScore = -Infinity, currentScore = -Infinity;
  for (const enemy of state.units) {
    if (enemy.team === unit.team || !enemy.alive || enemy.insideOf || !isVisibleTo(enemy, unit.team)) continue;
    const dist = distance(unit.pos, enemy.pos);
    if (dist > unit.range || dist > unit.sightRange) continue;
    if (screenedByArmour(state, unit, enemy)) continue;
    if (!hasLineOfSight(state.terrain, unit.pos.x, unit.pos.y, enemy.pos.x, enemy.pos.y, heli)) continue;
    const score = scoreTarget(unit, enemy, dist, state);
    if (enemy === current) currentScore = score;
    if (score > bestScore) { bestScore = score; best = enemy; }
  }
  // Riflemen can switch from the hull to a better target as soon as someone
  // steps out. Keep the usual hysteresis for other targets and ordered fire.
  const exposed = unit.damage < HEAVY_WEAPON_DAMAGE && best?.transfer?.carrier === current?.id &&
    best?.transfer?.direction === 'out';
  if (!exposed && current && currentScore > -Infinity && bestScore < currentScore + RETARGET_HYSTERESIS) return current;
  return best;
}

/** Prepared buildings shelter stationary infantry on either side of the exercise. */
export function isGarrisoned(state: GameState, unit: Unit, terrain = getTerrainAt(state.terrain, unit.pos.x, unit.pos.y)): boolean {
  return !!state.defence && unit.type === 'infantry' && unit.alive && !unit.insideOf &&
    unit.inCover && !unit.targetPos && terrain?.type === 'urban';
}

export function updateCombat(unit: Unit, dt: number, state: GameState): { killMsg: string | null; killedTeam: Team | null } {
  if (!unit.alive || unit.insideOf) return { killMsg: null, killedTeam: null };

  unit.engaging = false; unit.aiming = false;
  unit.attackTimer = Math.max(0, unit.attackTimer - dt);
  unit.reloadTimer = Math.max(0, unit.reloadTimer - dt);
  unit.suppression = Math.max(0, unit.suppression - dt * 0.18);
  unit.morale = Math.min(1, unit.morale + dt * 0.05);
  if (unit.ammo <= 0 && unit.reloadTimer <= 0) unit.ammo = unit.maxAmmo;

  // Engagement rules
  // hold_fire: never shoots
  // tight: only return fire (must have been damaged recently and ordered attack)
  // defend/aggressive: auto-acquire
  const canAcquire =
    unit.stance === 'aggressive' || unit.stance === 'defend' ||
    (unit.stance === 'tight' && state.time - unit.lastDamageTime < 5);
  if (unit.transfer || unit.stance === 'hold_fire') return { killMsg: null, killedTeam: null };

  // A player-ordered target is followed (see updateOrders); anything else is a
  // soft, automatically chosen target that must stay in range and in sight.
  const ordered = unit.order === 'attack' && !!unit.attackTarget;
  let target: Unit | undefined;
  if (unit.attackTarget) {
    const current = state.units.find(e => e.id === unit.attackTarget && e.alive && e.team !== unit.team &&
      !e.insideOf && isVisibleTo(e, unit.team));
    if (current && (ordered || distance(unit.pos, current.pos) <= unit.range * 1.05)) target = current;
    else if (!ordered) unit.attackTarget = null;
  }

  unit.retargetTimer = Math.max(0, unit.retargetTimer - dt);
  if (canAcquire && !ordered && (!target || unit.retargetTimer <= 0)) {
    unit.retargetTimer = RETARGET_INTERVAL;
    const best = pickTarget(unit, state, target);
    if (best !== target) { target = best; unit.attackTarget = best?.id ?? null; }
  }

  // Attack-move fights where it stands. After MAX_ENGAGE_TIME of stalemate the
  // unit pushes on for a short grace period so a stand-off cannot freeze an advance.
  if (target && (state.defence || isHumanTeam(state, unit.team)) && unit.order === 'attack_move' && state.time >= unit.disengageUntil) {
    unit.engageTime += dt;
    if (unit.engageTime > MAX_ENGAGE_TIME) {
      unit.engageTime = 0; unit.disengageUntil = state.time + DISENGAGE_GRACE;
    } else unit.engaging = true;
  } else {
    unit.engageTime = Math.max(0, unit.engageTime - dt * 2);
  }
  unit.aiming = !!target && !isVehicle(unit) && !(unit.order === 'retreat' && unit.targetPos != null);

  if (target) {
    const desired = angleBetween(unit.pos, target.pos);
    const delta = normalizeAngle(desired - unit.facing);
    const maxTurn = unit.turnRate * dt;
    // Hulls steer by heading while driving; soldiers and halted vehicles can turn to fire.
    const hullDriving = isVehicle(unit) && !unit.engaging && unit.targetPos != null &&
      (unit.order === 'move' || unit.order === 'attack_move' || unit.order === 'retreat');
    const running = unit.order === 'retreat' && unit.targetPos != null;
    if (!unit.ramp && !hullDriving && !running) {
      if (Math.abs(delta) > maxTurn) unit.facing += Math.sign(delta) * maxTurn;
      else unit.facing = desired;
    }

    // Only abandon current path if unit was idle/holding/patrolling — never override a player order.
    if ((unit.order === 'hold_position' || unit.order === 'idle' || unit.order === 'patrol')
        && (unit.stance === 'defend' || unit.stance === 'aggressive')) {
      unit.targetPos = null; unit.path = []; unit.finalDest = null;
    }
  }

  if (!target || unit.attackTimer > 0 || unit.reloadTimer > 0 || unit.ammo <= 0) {
    if (target && unit.ammo <= 0 && unit.reloadTimer <= 0) {
      unit.reloadTimer = UNIT_STATS[unit.type].reloadTime;
    }
    return { killMsg: null, killedTeam: null };
  }

  const targDist = distance(unit.pos, target.pos);
  if (targDist > unit.range) return { killMsg: null, killedTeam: null };

  const losData = losInfo(state.terrain, unit.pos.x, unit.pos.y, target.pos.x, target.pos.y, unit.type === 'helicopter');
  if (!losData.clear || screenedByArmour(state, unit, target)) return { killMsg: null, killedTeam: null };

  const aimDiff = Math.abs(normalizeAngle(angleBetween(unit.pos, target.pos) - unit.facing));
  const aimCone = isVehicle(unit) ? 0.45 : 0.8;
  if (aimDiff > aimCone) return { killMsg: null, killedTeam: null };

  const vetBonus = VETERANCY_BONUSES[unit.veterancy];
  const suppressionAccPenalty = 1 - unit.suppression * 0.4;
  const moraleAccBonus = 0.8 + unit.morale * 0.2;
  const distancePenalty = 1 - (targDist / unit.range) * 0.3;
  const speedMag = speedMagnitude(unit);
  const movingFactor = speedMag > 5
    ? MOVING_ACC_PENALTY + (1 - MOVING_ACC_PENALTY) * Math.max(0, 1 - speedMag / unit.speed)
    : STATIONARY_ACC_BONUS;
  const concealmentPenalty = 1 / (1 + losData.concealmentSum * 0.6);

  const attackerTerrain = getTerrainAt(state.terrain, unit.pos.x, unit.pos.y);
  const targetTerrain = getTerrainAt(state.terrain, target.pos.x, target.pos.y);
  const targetEntrenched = target.type === 'infantry' && targetTerrain?.type === 'trench';
  const garrisoned = isGarrisoned(state, target, targetTerrain);
  let positionBonus = 1.0;
  if (attackerTerrain) {
    if (attackerTerrain.type === 'trench' && unit.type === 'infantry') positionBonus = 1.18;
    else if (attackerTerrain.type === 'sandbag') positionBonus = 1.1;
    else if (attackerTerrain.type === 'urban') positionBonus = 1.05;
  }
  let coverPenalty = 1.0;
  if (targetTerrain) {
    if (targetEntrenched) coverPenalty = 0.42;
    else if (targetTerrain.prop && target.type === 'infantry') coverPenalty = 1 - targetTerrain.coverBonus * 0.65;
    else if (targetTerrain.type === 'sandbag') coverPenalty = 0.7;
    else if (targetTerrain.type === 'urban') coverPenalty = 0.7;
    else if (targetTerrain.type === 'rubble' || targetTerrain.type === 'crater') coverPenalty = 0.78;
    else if (targetTerrain.type === 'forest' || targetTerrain.type === 'hedgerow') coverPenalty = 0.7;
    else if (targetTerrain.type === 'tall_grass' && target.type === 'infantry') coverPenalty = 0.85;
  }
  let hitChance = unit.accuracy * suppressionAccPenalty * moraleAccBonus * distancePenalty * vetBonus *
                  positionBonus * coverPenalty * movingFactor * concealmentPenalty;
  const flankBonus = getFlankingBonus(unit, target);
  hitChance = Math.min(0.95, hitChance + flankBonus * 0.1);

  unit.ammo -= 1;
  const isHit = random(state) <= hitChance;
  const isCrit = isHit && random(state) < unit.critChance * (1 + flankBonus);
  const projTarget = isHit
    ? { ...target.pos }
    : { x: target.pos.x + (random(state) - 0.5) * 30, y: target.pos.y + (random(state) - 0.5) * 30 };

  const flight = unit.type === 'tank' ? 0.4 : 0.2;
  state.projectiles.push({
    from: { ...unit.pos }, to: projTarget,
    timer: flight, life: flight,
    shooterId: unit.id, firedAt: state.time,
    shooterHeight: unit.type === 'infantry' ? unit.prone ? .022 : unit.inCover ? .068 : .098 : undefined,
    targetHeight: target.type === 'infantry' ? target.prone ? .019 : target.inCover ? .054 : .08 : undefined,
    targetFacing: target.facing,
    hit: isHit, crit: isCrit, team: unit.team, shooter: unit.type, targetType: target.type, targetLift: target.transfer?.lift,
  });
  // The squad can react to the origin of a shot (even a miss), never to
  // a hidden enemy's subsequent movements or to a shot blocked by armour.
  const unloading = target.ramp?.direction === 'out' ? target.id :
    target.transfer?.direction === 'out' ? target.transfer.carrier : undefined;
  if (unloading) {
    for (const ally of state.units) {
      const transfer = ally.transfer;
      if (transfer?.carrier !== unloading || transfer.direction !== 'out' || transfer.finishAtFoot ||
          state.time >= transfer.steps[2].at) continue;
      transfer.threat = { type: unit.type, pos: { ...unit.pos } };
    }
  }
  unit.attackTimer = unit.attackCooldown;
  unit.lastFireTime = state.time;
  if (unit.ammo <= 0) unit.reloadTimer = UNIT_STATS[unit.type].reloadTime;
  const suppressScale = suppressionScale(unit, target) * (garrisoned ? .55 : 1);

  if (!isHit) {
    const suppressionGain = (targetEntrenched ? 0.025 : 0.08) * suppressScale;
    target.suppression = Math.min(1, target.suppression + suppressionGain);
    return { killMsg: null, killedTeam: null };
  }

  let dmg = unit.damage * vetBonus;
  if (isCrit) dmg *= 1.8;
  dmg *= 1 + flankBonus;
  const elevDiff = (attackerTerrain?.elevation ?? 1) - (targetTerrain?.elevation ?? 1);
  // High ground: plunging fire into exposed targets; shooting uphill at a crest is harder.
  if (elevDiff > HIGH_GROUND) dmg *= 1.15;
  if (elevDiff < -HIGH_GROUND) dmg *= 0.9;
  const coverBonus = target.inCover ? targetTerrain?.coverBonus ?? 0 : 0;
  const effectiveArmor = target.armor * (1 + coverBonus);
  dmg = Math.max(dmg * (1 - effectiveArmor / (effectiveArmor + 50)), 1);
  if (unit.type === 'infantry' && target.type === 'infantry') dmg *= 1.2;
  if (unit.type === 'tank' && (target.type === 'tank' || target.type === 'apc')) dmg *= 1.3;
  if (unit.type === 'helicopter') dmg *= 1.1;
  if (target.type === 'helicopter' && unit.type === 'infantry') dmg *= 0.5;
  if (targetEntrenched) dmg *= 0.42;
  if (garrisoned) dmg *= .5;
  if (targetTerrain?.type === 'sandbag' && !targetTerrain.prop) dmg *= 0.75;
  if (targetTerrain?.prop && target.inCover) dmg *= 1 - targetTerrain.coverBonus * .5;
  if (targetTerrain?.type === 'crater') dmg *= 0.7;

  target.health -= dmg;
  target.lastDamageTime = state.time;
  if (target.type === 'infantry') target.impactSide = Math.sin(angleBetween(target.pos,unit.pos)-target.facing) < 0 ? -1 : 1;
  target.suppression = Math.min(1, target.suppression + (targetEntrenched ? 0.1 : 0.3) * suppressScale);
  for (const ally of state.units) {
    if (ally.alive && ally.team === target.team && ally.id !== target.id) {
      const allyDist = distance(ally.pos, target.pos);
      if (allyDist < 100) ally.morale = Math.max(0.2, ally.morale - 0.05);
    }
  }
  if (target.alive && !target.attackTarget && target.stance !== 'hold_fire') {
    target.attackTarget = unit.id;
  }

  if (target.health <= 0) {
    target.alive = false;
    if (target.transfer) clearUnitOrders(target);
    target.ramp = undefined;
    unit.kills++;
    if (target.passengers.length > 0) {
      for (const pid of target.passengers) {
        const p = state.units.find(u => u.id === pid);
        if (p) {
          p.insideOf = null;
          p.transfer = undefined;
          p.pos = { x: target.pos.x + (random(state) - 0.5) * 20, y: target.pos.y + (random(state) - 0.5) * 20 };
          p.health *= 0.6;
          // Survivors of a selected APC are selected in its place.
          if (target.selected && p.team === 'player') p.selected = true;
        }
      }
      target.passengers = [];
    }
    for (const ally of state.units) {
      if (ally.alive && ally.team === target.team) {
        const allyDist = distance(ally.pos, target.pos);
        if (allyDist < 150) ally.morale = Math.max(0.1, ally.morale - 0.15);
      }
    }
    state.explosions.push({ pos: { ...target.pos }, radius: 24, timer: 0.8, maxTimer: 0.8, kind: target.type });
    state.wreckage.push({ pos: { ...target.pos }, type: target.type, timer: 90, team: target.team });
    const critText = isCrit ? ' (CRIT)' : '';
    return {
      killMsg: `${unit.team === 'player' ? 'Friendly' : 'Enemy'} ${unit.type} killed ${target.team} ${target.type}${critText}`,
      killedTeam: target.team,
    };
  }
  return { killMsg: null, killedTeam: null };
}


// ============ ORDERS THAT REACT TO THE BATTLE ============

function endAttackOrder(unit: Unit) {
  unit.attackTarget = null;
  unit.order = 'idle';
  unit.targetPos = null; unit.path = []; unit.finalDest = null;
  unit.chaseGoal = null; unit.targetLostTimer = 0;
}

/**
 * Explicit attack order: close to firing range with a clear line of fire,
 * stop and shoot, follow the target if it moves, search its last known
 * position if it disappears, and stand down when it dies or stays lost.
 */
function pursueOrderedTarget(unit: Unit, dt: number, state: GameState) {
  const target = state.units.find(u => u.id === unit.attackTarget);
  if (!target || !target.alive) { endAttackOrder(unit); return; }
  const visible = !target.insideOf && isVisibleTo(target, unit.team);
  if (visible) { unit.chaseGoal = { ...target.pos }; unit.targetLostTimer = 0; }
  else unit.targetLostTimer += dt;
  if (unit.targetLostTimer > TARGET_LOST_TIMEOUT) { endAttackOrder(unit); return; }

  const dist = distance(unit.pos, target.pos);
  const heli = unit.type === 'helicopter';
  const inPosition = visible && dist <= unit.range * 0.95 && !screenedByArmour(state, unit, target) &&
    hasLineOfSight(state.terrain, unit.pos.x, unit.pos.y, target.pos.x, target.pos.y, heli);
  if (inPosition) {
    // Stand and fire; combat handles aiming. Do not keep walking into the target.
    if (unit.targetPos || unit.path.length) { unit.targetPos = null; unit.path = []; unit.finalDest = null; }
    return;
  }

  let goal: Position | null = null;
  if (visible) {
    const len = dist || 1;
    // Out of range: close to the standoff distance. In range but blocked: get right up to it.
    const standoff = dist > unit.range * 0.95 ? unit.range * CHASE_STANDOFF : unit.range * 0.35;
    goal = { x: target.pos.x - ((target.pos.x - unit.pos.x) / len) * standoff, y: target.pos.y - ((target.pos.y - unit.pos.y) / len) * standoff };
  } else if (unit.chaseGoal && distance(unit.pos, unit.chaseGoal) > CELL_SIZE) {
    goal = unit.chaseGoal;
  }
  if (!goal) return;
  const moving = !!unit.targetPos || unit.path.length > 0;
  const drifted = !unit.finalDest || distance(unit.finalDest, goal) > CELL_SIZE * 1.5;
  if (unit.chaseRepathTimer <= 0 && (!moving || drifted)) {
    unit.chaseRepathTimer = 0.6;
    setDestination(unit, state, goal);
  }
}

/** Per-frame order upkeep that has to look at the battlefield. Runs before movement. */
export function updateOrders(unit: Unit, dt: number, state: GameState) {
  if (!unit.alive || unit.insideOf) return;
  unit.chaseRepathTimer = Math.max(0, unit.chaseRepathTimer - dt);
  if (unit.order === 'attack' && unit.attackTarget) pursueOrderedTarget(unit, dt, state);
}

export function getUnitsInRect(units: Unit[], x1: number, y1: number, x2: number, y2: number, team: Team): Unit[] {
  const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
  return units.filter(u => u.alive && u.team === team && u.pos.x >= minX && u.pos.x <= maxX && u.pos.y >= minY && u.pos.y <= maxY);
}
