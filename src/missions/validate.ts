import type {
  ActionDef,
  ActorDef,
  Condition,
  FailRule,
  MissionDef,
  PlaceDef,
  StepDef,
  TriggerDef,
} from './mission-def';

/** Every id a mission may refer to. */
export interface MissionCatalog {
  readonly places: ReadonlySet<string>;
  readonly characters: ReadonlySet<string>;
  readonly vehicles: ReadonlySet<string>;
  readonly enemies: ReadonlySet<string>;
  readonly weapons: ReadonlySet<string>;
  readonly missions: ReadonlySet<string>;
}

/** Actors in the world at a point of the mission (id → definition). */
type Cast = Map<string, ActorDef>;

const finite = (n: number): boolean => Number.isFinite(n);

/**
 * Checks one mission against the catalogue: every place, character, vehicle model, fighter type,
 * weapon and required mission exists; every actor a step, condition or action names exists at
 * that point (on the first pass and after a retry from the latest checkpoint); numbers are sane.
 * Returns readable errors ([] when valid).
 */
export function validateMission(def: MissionDef, catalog: MissionCatalog): string[] {
  const errors: string[] = [];
  const err = (where: string, message: string): void => {
    errors.push(`${def.id}${where ? `/${where}` : ''}: ${message}`);
  };
  if (!def.id) err('', 'missing id');
  if (!def.title) err('', 'missing title');
  if (def.job === undefined && !(def.order >= 1)) err('', `order ${def.order} must be ≥ 1`);
  if (!catalog.characters.has(def.giver)) err('', `unknown giver "${def.giver}"`);
  if (!catalog.places.has(def.start)) err('', `unknown start place "${def.start}"`);
  if (!(def.reward >= 0)) err('', `reward ${def.reward} must be ≥ 0`);
  for (const r of def.requires) {
    if (r === def.id) err('', 'requires itself');
    else if (!catalog.missions.has(r)) err('', `requires unknown mission "${r}"`);
  }
  if (def.steps.length === 0) err('', 'has no steps');
  const ids = new Set<string>();
  for (const s of def.steps) {
    if (!s.id) err('', 'a step has no id');
    else if (ids.has(s.id)) err(s.id, 'duplicate step id');
    ids.add(s.id);
  }

  // ---- helpers bound to a cast -------------------------------------------------------------------
  const place = (where: string, id: string | undefined, what: string): void => {
    if (id === undefined || !catalog.places.has(id)) err(where, `unknown ${what} place "${id ?? ''}"`);
  };
  const actor = (
    where: string,
    cast: Cast,
    id: string,
    kinds?: readonly ActorDef['kind'][],
  ): ActorDef | null => {
    const a = cast.get(id);
    if (!a) {
      err(where, `actor "${id}" does not exist here`);
      return null;
    }
    if (kinds && !kinds.includes(a.kind))
      err(where, `actor "${id}" is a ${a.kind}, expected ${kinds.join(' or ')}`);
    return a;
  };
  const targets = (where: string, cast: Cast, list: readonly string[]): void => {
    if (list.length === 0) err(where, 'no targets');
    for (const t of list) {
      const hit = cast.has(t) || [...cast.values()].some((a) => a.group === t);
      if (!hit) err(where, `target "${t}" is neither an actor nor a group here`);
    }
  };
  const labelled = (where: string, a: ActorDef | null): void => {
    if (a && !a.label) err(where, `actor "${a.id}" needs a label (objective texts use it)`);
  };
  const checkActorDef = (where: string, a: ActorDef): void => {
    if (!a.id || a.id === 'player') err(where, `bad actor id "${a.id}"`);
    place(where, a.at, `actor "${a.id}"`);
    if (a.offset && !a.offset.every(finite)) err(where, `actor "${a.id}" offset is not finite`);
    switch (a.kind) {
      case 'vehicle':
        if (!catalog.vehicles.has(a.model)) err(where, `actor "${a.id}": unknown vehicle model "${a.model}"`);
        if (a.driver !== undefined && a.driver !== 'random' && !catalog.characters.has(a.driver))
          err(where, `actor "${a.id}": unknown driver "${a.driver}"`);
        if (a.health !== undefined && !(a.health > 0 && a.health <= 1))
          err(where, `actor "${a.id}": health ${a.health} must be in (0, 1]`);
        break;
      case 'person':
        if (a.character !== 'random' && !catalog.characters.has(a.character))
          err(where, `actor "${a.id}": unknown character "${a.character}"`);
        break;
      case 'enemy':
        if (!catalog.enemies.has(a.enemy)) err(where, `actor "${a.id}": unknown fighter "${a.enemy}"`);
        if (a.character !== undefined && !catalog.characters.has(a.character))
          err(where, `actor "${a.id}": unknown character "${a.character}"`);
        if (a.toughness !== undefined && !(a.toughness > 0))
          err(where, `actor "${a.id}": toughness must be > 0`);
        break;
      case 'pickup':
      case 'heli':
        break;
    }
  };
  const spawn = (where: string, cast: Cast, a: ActorDef): void => {
    checkActorDef(where, a);
    if (cast.has(a.id)) err(where, `actor "${a.id}" spawned while it already exists`);
    cast.set(a.id, a);
  };
  const condition = (where: string, cast: Cast, c: Condition): void => {
    switch (c.kind) {
      case 'near':
      case 'far': {
        if (c.who !== 'player') actor(where, cast, c.who);
        if ((c.place === undefined) === (c.actor === undefined))
          err(where, `${c.kind}: give a place or an actor`);
        if (c.place !== undefined) place(where, c.place, c.kind);
        if (c.actor !== undefined) actor(where, cast, c.actor);
        const r = c.kind === 'near' ? c.radius : c.distance;
        if (!(r > 0)) err(where, `${c.kind}: distance must be > 0`);
        break;
      }
      case 'after':
        if (!(c.seconds >= 0)) err(where, 'after: seconds must be ≥ 0');
        break;
      case 'dead':
        actor(where, cast, c.actor);
        break;
      case 'health':
        actor(where, cast, c.actor, ['vehicle', 'person', 'enemy']);
        if (!(c.below >= 0 && c.below <= 1)) err(where, 'health: below must be in [0, 1]');
        break;
      case 'cleared':
        targets(where, cast, c.targets);
        break;
      case 'inVehicle':
        if (c.vehicle !== undefined) actor(where, cast, c.vehicle, ['vehicle']);
        break;
      case 'heat':
        if ((c.min ?? 0) > (c.max ?? 6)) err(where, 'heat: min > max');
        break;
      case 'dialogueDone':
        break;
      case 'alerted':
        targets(where, cast, c.targets);
        break;
      case 'aboard':
        actor(where, cast, c.actor, ['person']);
        if (c.vehicle !== undefined) actor(where, cast, c.vehicle, ['vehicle']);
        break;
      case 'all':
      case 'any':
        if (c.of.length === 0) err(where, `${c.kind}: empty`);
        for (const x of c.of) condition(where, cast, x);
        break;
      case 'not':
        condition(where, cast, c.of);
        break;
    }
  };
  const rules = (where: string, cast: Cast, list: readonly FailRule[] | undefined): void => {
    for (const r of list ?? []) {
      condition(where, cast, r.when);
      if (!r.reason) err(where, 'fail rule without a reason');
      if (r.for !== undefined && !(r.for >= 0)) err(where, 'fail rule: for must be ≥ 0');
    }
  };
  const actions = (where: string, cast: Cast, list: readonly ActionDef[] | undefined): void => {
    for (const a of list ?? []) {
      switch (a.kind) {
        case 'spawn':
          spawn(where, cast, a.actor);
          break;
        case 'remove':
          if (!cast.delete(a.actor)) err(where, `remove: actor "${a.actor}" does not exist here`);
          break;
        case 'say':
          if (a.lines.length === 0) err(where, 'say: no lines');
          for (const l of a.lines) {
            if (!catalog.characters.has(l.speaker)) err(where, `say: unknown speaker "${l.speaker}"`);
            if (!l.text.trim()) err(where, 'say: empty line');
            if (l.seconds !== undefined && !(l.seconds > 0)) err(where, 'say: seconds must be > 0');
          }
          break;
        case 'drive': {
          const v = actor(where, cast, a.vehicle, ['vehicle']);
          if (v?.kind === 'vehicle' && v.driver === undefined)
            err(where, `drive: "${a.vehicle}" has no driver`);
          place(where, a.to, 'drive');
          for (const v of a.via ?? []) place(where, v, 'drive via');
          if (!(a.speed > 0)) err(where, 'drive: speed must be > 0');
          break;
        }
        case 'stop':
        case 'bail':
          actor(where, cast, a.vehicle, ['vehicle']);
          break;
        case 'attack':
          targets(where, cast, a.targets);
          break;
        case 'give':
          if (!catalog.weapons.has(a.weapon)) err(where, `give: unknown weapon "${a.weapon}"`);
          if (!(a.ammo >= 0)) err(where, 'give: ammo must be ≥ 0');
          break;
        case 'help':
          if (!a.text.trim()) err(where, 'help: empty text');
          break;
        case 'heat':
          if (!(a.level >= 0 && a.level <= 6)) err(where, 'heat: level must be 0..6');
          break;
        case 'teleport':
          place(where, a.place, 'teleport');
          if (a.back !== undefined) place(where, a.back, 'teleport back');
          break;
        case 'board':
          actor(where, cast, a.actor, ['person']);
          if (a.vehicle !== undefined) actor(where, cast, a.vehicle, ['vehicle']);
          break;
        case 'alight':
          actor(where, cast, a.actor, ['person']);
          break;
        case 'clock':
          if (!(a.hours >= 0 && a.hours < 24)) err(where, 'clock: hours must be in [0, 24)');
          break;
        case 'bonus':
          if (!(a.amount > 0)) err(where, 'bonus: amount must be > 0');
          if (!a.text.trim()) err(where, 'bonus: empty text');
          break;
      }
    }
  };
  const triggers = (where: string, cast: Cast, list: readonly TriggerDef[] | undefined): void => {
    for (const t of list ?? []) {
      condition(where, cast, t.when);
      if (t.do.length === 0) err(where, 'trigger without actions');
      actions(where, cast, t.do);
    }
  };
  const objective = (where: string, cast: Cast, s: StepDef): void => {
    switch (s.kind) {
      case 'talk':
      case 'steal':
      case 'exit':
        break;
      case 'evade':
        if (s.place !== undefined) place(where, s.place, 'evade');
        break;
      case 'until':
        condition(where, cast, s.when);
        break;
      case 'race': {
        if (s.checkpoints.length < 2) err(where, 'race: needs at least two checkpoints');
        for (const c of s.checkpoints) place(where, c, 'race checkpoint');
        for (const id of s.racers) {
          const v = actor(where, cast, id, ['vehicle']);
          if (v?.kind === 'vehicle' && v.driver === undefined) err(where, `race: "${id}" has no driver`);
        }
        if (!(s.radius > 0) || !(s.speed > 0)) err(where, 'race: radius and speed must be > 0');
        if (s.laps !== undefined && !(s.laps >= 1)) err(where, 'race: laps must be ≥ 1');
        break;
      }
      case 'wait':
      case 'survive':
        if (!(s.seconds > 0)) err(where, 'seconds must be > 0');
        break;
      case 'goTo':
        if ((s.place === undefined) === (s.actor === undefined)) err(where, 'goTo: give a place or an actor');
        if (s.place !== undefined) place(where, s.place, 'goTo');
        if (s.actor !== undefined) actor(where, cast, s.actor);
        if (!(s.radius > 0)) err(where, 'radius must be > 0');
        if (s.use !== undefined && !s.use.trim()) err(where, 'goTo: empty use text');
        break;
      case 'enter':
        labelled(where, actor(where, cast, s.vehicle, ['vehicle']));
        break;
      case 'deliver':
        labelled(where, actor(where, cast, s.vehicle, ['vehicle']));
        place(where, s.place, 'deliver');
        if (!(s.radius > 0)) err(where, 'radius must be > 0');
        break;
      case 'kill':
        targets(where, cast, s.targets);
        if (s.count !== undefined && !(s.count >= 1)) err(where, 'kill: count must be ≥ 1');
        break;
      case 'chase': {
        const v = actor(where, cast, s.vehicle, ['vehicle']);
        labelled(where, v);
        if (v?.kind === 'vehicle' && v.driver === undefined)
          err(where, `chase: "${s.vehicle}" has no driver`);
        if (!(s.disableAt > 0 && s.disableAt < 1)) err(where, 'chase: disableAt must be in (0, 1)');
        if (!(s.escape.distance > 0 && s.escape.seconds > 0) || !s.escape.text)
          err(where, 'chase: escape needs a distance, seconds and a text');
        break;
      }
      case 'escort': {
        const v = actor(where, cast, s.vehicle, ['vehicle']);
        labelled(where, v);
        if (v?.kind === 'vehicle' && v.driver === undefined)
          err(where, `escort: "${s.vehicle}" has no driver`);
        place(where, s.place, 'escort');
        if (!(s.radius > 0) || !(s.maxDistance > s.radius))
          err(where, 'escort: need 0 < radius < maxDistance');
        break;
      }
      case 'follow':
        labelled(where, actor(where, cast, s.target, ['vehicle', 'person']));
        place(where, s.place, 'follow');
        if (!(s.radius > 0) || !(s.minDistance >= 0 && s.minDistance < s.maxDistance))
          err(where, 'follow: need radius > 0 and 0 ≤ minDistance < maxDistance');
        break;
      case 'collect':
        if (s.pickups.length === 0) err(where, 'collect: no pickups');
        for (const id of s.pickups) actor(where, cast, id, ['pickup']);
        break;
    }
    if (s.time !== undefined && !(s.time > 0)) err(where, 'time must be > 0');
  };

  // ---- walk the steps: the cast as it is on the first pass, reset at each checkpoint ----------------
  let cast: Cast = new Map();
  for (const s of def.steps) {
    const where = s.id || '?';
    if (s.checkpoint) {
      // After a retry only the checkpoint's own actors exist: later steps must not rely on more.
      cast = new Map();
      for (const a of s.checkpoint.spawn ?? []) spawn(`${where}/checkpoint`, cast, a);
      actions(`${where}/checkpoint`, cast, s.checkpoint.actions);
      place(`${where}/checkpoint`, s.checkpoint.player.place, 'checkpoint player');
      if (s.checkpoint.player.vehicle !== undefined)
        actor(`${where}/checkpoint`, cast, s.checkpoint.player.vehicle, ['vehicle']);
    }
    actions(where, cast, s.start);
    rules(where, cast, s.fail);
    triggers(where, cast, s.triggers);
    objective(where, cast, s);
    actions(`${where}/done`, cast, s.done);
  }
  // Mission-wide fail rules may name any actor the mission ever spawns.
  const all: Cast = new Map();
  for (const s of def.steps) {
    for (const a of s.checkpoint?.spawn ?? []) all.set(a.id, a);
    for (const list of [s.start, s.done, ...(s.triggers ?? []).map((t) => t.do)])
      for (const a of list ?? []) if (a.kind === 'spawn') all.set(a.actor.id, a.actor);
  }
  rules('fail', all, def.fail);
  return errors;
}

/** Checks a set of missions: each one, unique ids and story orders, and no requirement cycles. */
export function validateMissions(defs: readonly MissionDef[], catalog: MissionCatalog): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  const orders = new Set<number>();
  for (const d of defs) {
    if (ids.has(d.id)) errors.push(`${d.id}: duplicate mission id`);
    if (orders.has(d.order)) errors.push(`${d.id}: duplicate story order ${d.order}`);
    ids.add(d.id);
    orders.add(d.order);
    errors.push(...validateMission(d, catalog));
  }
  const byId = new Map(defs.map((d) => [d.id, d]));
  for (const d of defs) {
    // Depth-first walk of the requirements: reaching d again is a cycle.
    const seen = new Set<string>();
    const stack = [...d.requires];
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (id === d.id) {
        errors.push(`${d.id}: requirement cycle`);
        break;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(byId.get(id)?.requires ?? []));
    }
  }
  return errors;
}

/** Checks the place catalogue: unique ids, `from` naming an earlier place, sane ranges. */
export function validatePlaces(places: readonly PlaceDef[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>(['spawn']);
  for (const p of places) {
    if (seen.has(p.id)) errors.push(`place ${p.id}: duplicate id`);
    if (!p.name) errors.push(`place ${p.id}: missing name`);
    if (!finite(p.near.x) || !finite(p.near.z)) errors.push(`place ${p.id}: near is not finite`);
    if (p.from) {
      if (!seen.has(p.from.place))
        errors.push(`place ${p.id}: from "${p.from.place}" is not an earlier place`);
      if (!(p.from.min >= 0 && p.from.min <= p.from.max))
        errors.push(`place ${p.id}: from needs 0 ≤ min ≤ max`);
    }
    seen.add(p.id);
  }
  return errors;
}

/** Every place id a mission refers to (start, actors, objectives, conditions, drives, checkpoints). */
export function placesOf(def: MissionDef): Set<string> {
  const out = new Set<string>([def.start]);
  const condition = (c: Condition): void => {
    if ((c.kind === 'near' || c.kind === 'far') && c.place !== undefined) out.add(c.place);
    if (c.kind === 'all' || c.kind === 'any') for (const x of c.of) condition(x);
    if (c.kind === 'not') condition(c.of);
  };
  const actions = (list: readonly ActionDef[] | undefined): void => {
    for (const a of list ?? []) {
      if (a.kind === 'spawn') out.add(a.actor.at);
      if (a.kind === 'drive') {
        out.add(a.to);
        for (const v of a.via ?? []) out.add(v);
      }
      if (a.kind === 'teleport') {
        out.add(a.place);
        if (a.back !== undefined) out.add(a.back);
      }
    }
  };
  for (const r of def.fail ?? []) condition(r.when);
  for (const s of def.steps) {
    actions(s.start);
    actions(s.done);
    for (const t of s.triggers ?? []) {
      condition(t.when);
      actions(t.do);
    }
    for (const r of s.fail ?? []) condition(r.when);
    if (s.checkpoint) {
      out.add(s.checkpoint.player.place);
      for (const a of s.checkpoint.spawn ?? []) out.add(a.at);
      actions(s.checkpoint.actions);
    }
    if (
      (s.kind === 'goTo' && s.place !== undefined) ||
      (s.kind === 'evade' && s.place !== undefined) ||
      s.kind === 'deliver' ||
      s.kind === 'escort' ||
      s.kind === 'follow'
    )
      if (s.place !== undefined) out.add(s.place);
    if (s.kind === 'race') for (const c of s.checkpoints) out.add(c);
  }
  return out;
}
