import { actionsConflict, AXIS_ACTIONS, BUTTON_ACTIONS, type InputAction } from './actions';

/**
 * A binding maps one physical control to an action. For axis actions, `scale` gives the
 * contribution (e.g. W → moveY +1, S → moveY -1). Pad axes use the standard gamepad mapping:
 * 0/1 left stick X/Y, 2/3 right stick X/Y (Y is +down).
 */
export type Binding =
  | { kind: 'key'; code: string; scale: number }
  | { kind: 'mouseButton'; button: number; scale: number }
  | { kind: 'padButton'; index: number; scale: number }
  | { kind: 'padAxis'; index: number; scale: number }
  /** A wheel notch: direction +1 = scrolled down / toward the user, −1 = up. Pressed only, never held. */
  | { kind: 'mouseWheel'; direction: 1 | -1; scale: number };

export type BindingMap = Record<InputAction, Binding[]>;

const key = (code: string, scale = 1): Binding => ({ kind: 'key', code, scale });
const mouse = (button: number): Binding => ({ kind: 'mouseButton', button, scale: 1 });
const padButton = (index: number, scale = 1): Binding => ({ kind: 'padButton', index, scale });
const padAxis = (index: number, scale = 1): Binding => ({ kind: 'padAxis', index, scale });
const wheel = (direction: 1 | -1): Binding => ({ kind: 'mouseWheel', direction, scale: 1 });

export const DEFAULT_BINDINGS: BindingMap = {
  moveX: [key('KeyD'), key('KeyA', -1), key('ArrowRight'), key('ArrowLeft', -1), padAxis(0)],
  moveY: [key('KeyW'), key('KeyS', -1), key('ArrowUp'), key('ArrowDown', -1), padAxis(1, -1)],
  flyY: [key('KeyE'), key('KeyQ', -1), padButton(12), padButton(13, -1)],
  lookX: [padAxis(2)],
  lookY: [padAxis(3, -1)],
  sprint: [key('ShiftLeft'), key('ShiftRight'), padButton(10)],
  walk: [key('KeyZ')],
  jump: [key('Space'), padButton(0)],
  crouch: [key('KeyC'), key('ControlLeft'), padButton(1)],
  aim: [mouse(2), padButton(6)],
  fire: [mouse(0), padButton(7)],
  swapShoulder: [key('KeyX'), padButton(11)],
  cameraMode: [key('KeyV'), padButton(8)],
  pause: [key('KeyP'), key('Escape'), padButton(9)],
  throttle: [key('KeyW'), key('ArrowUp'), padButton(7)],
  brake: [key('KeyS'), key('ArrowDown'), padButton(6)],
  steer: [key('KeyD'), key('KeyA', -1), key('ArrowRight'), key('ArrowLeft', -1), padAxis(0)],
  interact: [key('KeyF'), key('Enter'), padButton(3)],
  handbrake: [key('Space'), padButton(5)],
  horn: [key('KeyH'), padButton(10)],
  gearUp: [key('KeyE'), padButton(1)],
  gearDown: [key('KeyQ'), padButton(2)],
  recover: [key('KeyG'), padButton(0)],
  radioNext: [key('KeyR'), padButton(15)],
  radioPrev: [key('KeyT'), padButton(14)],
  reload: [key('KeyR'), padButton(2)],
  cover: [key('KeyQ'), padButton(5)],
  nextWeapon: [wheel(1), key('BracketRight'), padButton(15)],
  prevWeapon: [wheel(-1), key('BracketLeft'), padButton(14)],
  slot1: [key('Digit1')],
  slot2: [key('Digit2')],
  slot3: [key('Digit3')],
  slot4: [key('Digit4')],
  slot5: [key('Digit5')],
  slot6: [key('Digit6')],
  slot7: [key('Digit7')],
  weaponWheel: [key('Tab'), padButton(4)],
  map: [key('KeyM')],
  job: [key('KeyJ'), padButton(13)],
  menuUp: [key('ArrowUp'), key('KeyW'), padButton(12)],
  menuDown: [key('ArrowDown'), key('KeyS'), padButton(13)],
  menuLeft: [key('ArrowLeft'), key('KeyA'), padButton(14)],
  menuRight: [key('ArrowRight'), key('KeyD'), padButton(15)],
  menuAccept: [key('Space'), padButton(0)],
  menuBack: [key('Backspace'), padButton(1)],
  skipScene: [key('Space'), padButton(0)],
  choiceA: [key('Digit1'), key('ArrowLeft'), padButton(14)],
  choiceB: [key('Digit2'), key('ArrowRight'), padButton(15)],
};

export function cloneBindings(map: BindingMap): BindingMap {
  const copy = {} as BindingMap;
  for (const action of [...AXIS_ACTIONS, ...BUTTON_ACTIONS]) {
    copy[action] = map[action].map((b) => ({ ...b }));
  }
  return copy;
}

export function bindingsEqual(a: Binding, b: Binding): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'key':
      return b.kind === 'key' && a.code === b.code;
    case 'mouseButton':
      return b.kind === 'mouseButton' && a.button === b.button;
    case 'padButton':
      return b.kind === 'padButton' && a.index === b.index;
    case 'padAxis':
      return b.kind === 'padAxis' && a.index === b.index && Math.sign(a.scale) === Math.sign(b.scale);
    case 'mouseWheel':
      return b.kind === 'mouseWheel' && a.direction === b.direction;
  }
}

/**
 * Returns a new map where slot `slot` of `action` is replaced by `binding` (or appended if
 * slot === length). The same physical control is removed from every action that can be live at
 * the same time (see `actionsConflict`) and from the action's other slots, so one key never
 * triggers two things at once (or both halves of an axis).
 */
export function rebind(map: BindingMap, action: InputAction, slot: number, binding: Binding): BindingMap {
  const next = cloneBindings(map);
  const own = next[action];
  if (slot < 0 || slot > own.length) throw new Error(`rebind: slot ${slot} out of range for ${action}`);
  for (const other of [...AXIS_ACTIONS, ...BUTTON_ACTIONS]) {
    if (other === action || !actionsConflict(action, other)) continue;
    next[other] = next[other].filter((b) => !bindingsEqual(b, binding));
  }
  const list: Binding[] = [];
  for (let i = 0; i <= own.length; i++) {
    if (i === slot) list.push({ ...binding });
    else if (i < own.length && !bindingsEqual(own[i], binding)) list.push(own[i]);
  }
  next[action] = list;
  return next;
}

export function unbind(map: BindingMap, action: InputAction, slot: number): BindingMap {
  const next = cloneBindings(map);
  next[action] = next[action].filter((_, i) => i !== slot);
  return next;
}

function isBinding(value: unknown): value is Binding {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v['scale'] !== 'number' || !Number.isFinite(v['scale'])) return false;
  switch (v['kind']) {
    case 'key':
      return typeof v['code'] === 'string' && v['code'].length > 0;
    case 'mouseButton':
      return Number.isInteger(v['button']);
    case 'padButton':
    case 'padAxis':
      return Number.isInteger(v['index']);
    case 'mouseWheel':
      return v['direction'] === 1 || v['direction'] === -1;
    default:
      return false;
  }
}

export function serializeBindings(map: BindingMap): string {
  return JSON.stringify(map);
}

/**
 * Parses stored bindings. Unknown actions are dropped, invalid entries are skipped, and any
 * action missing from the stored data falls back to the defaults (so new actions added in
 * later versions get default bindings automatically).
 */
export function parseBindings(json: string, defaults: BindingMap = DEFAULT_BINDINGS): BindingMap {
  const result = cloneBindings(defaults);
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return result;
  }
  if (typeof data !== 'object' || data === null) return result;
  const record = data as Record<string, unknown>;
  for (const action of [...AXIS_ACTIONS, ...BUTTON_ACTIONS]) {
    const stored = record[action];
    if (Array.isArray(stored)) result[action] = stored.filter(isBinding).map((b) => ({ ...b }));
  }
  return result;
}

const PAD_BUTTON_NAMES = [
  'A',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'Back',
  'Start',
  'LS',
  'RS',
  'D-Up',
  'D-Down',
  'D-Left',
  'D-Right',
  'Home',
];
const PAD_AXIS_NAMES = ['LS X', 'LS Y', 'RS X', 'RS Y'];

export function describeBinding(binding: Binding): string {
  switch (binding.kind) {
    case 'key':
      return binding.code.replace(/^Key/, '').replace(/^Digit/, '');
    case 'mouseButton':
      return (
        ['Mouse L', 'Mouse M', 'Mouse R', 'Mouse 4', 'Mouse 5'][binding.button] ?? `Mouse ${binding.button}`
      );
    case 'padButton':
      return `Pad ${PAD_BUTTON_NAMES[binding.index] ?? binding.index}`;
    case 'padAxis':
      return `Pad ${PAD_AXIS_NAMES[binding.index] ?? `Axis ${binding.index}`}${binding.scale < 0 ? '-' : '+'}`;
    case 'mouseWheel':
      return binding.direction > 0 ? 'Wheel down' : 'Wheel up';
  }
}
