import { isButtonAction, type InputAction } from '../../core/input/actions';
import { rebind, unbind, type Binding, type BindingMap } from '../../core/input/bindings';

/** One line of the controls panel: a button action, or one direction of an axis action. */
export interface ControlRow {
  action: InputAction;
  /** +1 / −1 for axis halves (the binding scale sign), +1 for buttons. */
  sign: 1 | -1;
  label: string;
  /** Rows that only make sense on a gamepad (stick look). */
  padOnly?: boolean;
  debug?: boolean;
}

export const CONTROL_ROWS: readonly ControlRow[] = [
  { action: 'moveY', sign: 1, label: 'Move forward' },
  { action: 'moveY', sign: -1, label: 'Move back' },
  { action: 'moveX', sign: -1, label: 'Move left' },
  { action: 'moveX', sign: 1, label: 'Move right' },
  { action: 'sprint', sign: 1, label: 'Sprint' },
  { action: 'walk', sign: 1, label: 'Walk (hold)' },
  { action: 'jump', sign: 1, label: 'Jump / climb' },
  { action: 'crouch', sign: 1, label: 'Crouch' },
  { action: 'aim', sign: 1, label: 'Aim' },
  { action: 'fire', sign: 1, label: 'Fire / use' },
  { action: 'reload', sign: 1, label: 'Reload' },
  { action: 'cover', sign: 1, label: 'Take cover' },
  { action: 'nextWeapon', sign: 1, label: 'Next weapon' },
  { action: 'prevWeapon', sign: 1, label: 'Previous weapon' },
  { action: 'slot1', sign: 1, label: 'Melee (slot 1)' },
  { action: 'slot2', sign: 1, label: 'Pistol (slot 2)' },
  { action: 'slot3', sign: 1, label: 'SMG (slot 3)' },
  { action: 'slot4', sign: 1, label: 'Shotgun (slot 4)' },
  { action: 'slot5', sign: 1, label: 'Rifle (slot 5)' },
  { action: 'slot6', sign: 1, label: 'Sniper (slot 6)' },
  { action: 'slot7', sign: 1, label: 'Thrown (slot 7)' },
  { action: 'weaponWheel', sign: 1, label: 'Weapon wheel (hold)' },
  { action: 'swapShoulder', sign: 1, label: 'Swap shoulder' },
  { action: 'cameraMode', sign: 1, label: 'Camera distance' },
  { action: 'pause', sign: 1, label: 'Pause / menu' },
  { action: 'map', sign: 1, label: 'Map' },
  { action: 'job', sign: 1, label: 'Start / quit a side job' },
  { action: 'interact', sign: 1, label: 'Enter / exit vehicle' },
  { action: 'throttle', sign: 1, label: 'Accelerate (vehicle)' },
  { action: 'brake', sign: 1, label: 'Brake / reverse (vehicle)' },
  { action: 'steer', sign: -1, label: 'Steer left (vehicle)' },
  { action: 'steer', sign: 1, label: 'Steer right (vehicle)' },
  { action: 'handbrake', sign: 1, label: 'Handbrake (vehicle)' },
  { action: 'horn', sign: 1, label: 'Horn / siren (vehicle)' },
  { action: 'gearUp', sign: 1, label: 'Shift up (manual box)' },
  { action: 'gearDown', sign: 1, label: 'Shift down (manual box)' },
  { action: 'recover', sign: 1, label: 'Flip or free the vehicle' },
  { action: 'radioNext', sign: 1, label: 'Next radio station (vehicle)' },
  { action: 'radioPrev', sign: 1, label: 'Previous radio station (vehicle)' },
  { action: 'menuUp', sign: 1, label: 'Menu up' },
  { action: 'menuDown', sign: 1, label: 'Menu down' },
  { action: 'menuLeft', sign: 1, label: 'Menu left / decrease' },
  { action: 'menuRight', sign: 1, label: 'Menu right / increase' },
  { action: 'menuAccept', sign: 1, label: 'Menu select' },
  { action: 'menuBack', sign: 1, label: 'Menu back' },
  { action: 'skipScene', sign: 1, label: 'Skip a cutscene (hold)' },
  { action: 'choiceA', sign: 1, label: 'First choice (story)' },
  { action: 'choiceB', sign: 1, label: 'Second choice (story)' },
  { action: 'lookX', sign: -1, label: 'Look left (stick)', padOnly: true },
  { action: 'lookX', sign: 1, label: 'Look right (stick)', padOnly: true },
  { action: 'lookY', sign: 1, label: 'Look up (stick)', padOnly: true },
  { action: 'lookY', sign: -1, label: 'Look down (stick)', padOnly: true },
  { action: 'flyY', sign: 1, label: 'Fly up (debug camera)', debug: true },
  { action: 'flyY', sign: -1, label: 'Fly down (debug camera)', debug: true },
];

export type SlotDevice = 'kbm' | 'pad';

/** Keyboard/mouse slots and gamepad slots shown per row. */
export const SLOTS_PER_DEVICE: Readonly<Record<SlotDevice, number>> = { kbm: 2, pad: 1 };

export function deviceOf(binding: Binding): SlotDevice {
  return binding.kind === 'key' || binding.kind === 'mouseButton' || binding.kind === 'mouseWheel'
    ? 'kbm'
    : 'pad';
}

/**
 * Absolute indices into `map[row.action]` of the bindings shown in this row, by device. A stick
 * axis bound to an axis action drives both directions, so it shows in both of its rows.
 */
export function rowSlots(map: BindingMap, row: ControlRow, device: SlotDevice): number[] {
  const out: number[] = [];
  const button = isButtonAction(row.action);
  map[row.action].forEach((b, i) => {
    if (deviceOf(b) !== device) return;
    if (button || b.kind === 'padAxis' || Math.sign(b.scale) === row.sign) out.push(i);
  });
  return out;
}

/** A captured physical control, before it is given the row's direction. */
export type CapturedControl =
  | { kind: 'key'; code: string }
  | { kind: 'mouseButton'; button: number }
  | { kind: 'mouseWheel'; direction: 1 | -1 }
  | { kind: 'padButton'; index: number }
  /** `direction` is the sign the axis was pushed (pad Y axes are +down). */
  | { kind: 'padAxis'; index: number; direction: 1 | -1 };

export function bindingFor(row: ControlRow, control: CapturedControl): Binding {
  switch (control.kind) {
    case 'key':
      return { kind: 'key', code: control.code, scale: row.sign };
    case 'mouseButton':
      return { kind: 'mouseButton', button: control.button, scale: row.sign };
    case 'mouseWheel':
      return { kind: 'mouseWheel', direction: control.direction, scale: row.sign };
    case 'padButton':
      return { kind: 'padButton', index: control.index, scale: row.sign };
    case 'padAxis':
      return { kind: 'padAxis', index: control.index, scale: row.sign * control.direction };
  }
}

/**
 * Assigns a captured control to the n-th slot of a row's device column (replacing what is there
 * or adding a new binding). The control is removed from every other action and slot.
 */
export function assignSlot(
  map: BindingMap,
  row: ControlRow,
  device: SlotDevice,
  ordinal: number,
  control: CapturedControl,
): BindingMap {
  const binding = bindingFor(row, control);
  if (deviceOf(binding) !== device)
    throw new Error(`assignSlot: ${binding.kind} cannot go in a ${device} slot`);
  const slots = rowSlots(map, row, device);
  const absolute = ordinal < slots.length ? slots[ordinal] : map[row.action].length;
  return rebind(map, row.action, absolute, binding);
}

export function clearSlot(map: BindingMap, row: ControlRow, device: SlotDevice, ordinal: number): BindingMap {
  const slots = rowSlots(map, row, device);
  if (ordinal >= slots.length) return map;
  return unbind(map, row.action, slots[ordinal]);
}
