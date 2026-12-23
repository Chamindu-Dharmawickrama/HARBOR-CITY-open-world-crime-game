/**
 * Every rebindable input action. Axis actions produce a value in [-1, 1]; button actions are
 * pressed/held/released. Milestones extend these lists as features land.
 */
export const AXIS_ACTIONS = [
  'moveX',
  'moveY',
  'flyY',
  'lookX',
  'lookY',
  'throttle',
  'brake',
  'steer',
] as const;
export const BUTTON_ACTIONS = [
  'sprint',
  'walk',
  'jump',
  'crouch',
  'aim',
  'fire',
  'swapShoulder',
  'cameraMode',
  'pause',
  'interact',
  'handbrake',
  'horn',
  'gearUp',
  'gearDown',
  'recover',
  'radioNext',
  'radioPrev',
  'reload',
  'cover',
  'nextWeapon',
  'prevWeapon',
  'slot1',
  'slot2',
  'slot3',
  'slot4',
  'slot5',
  'slot6',
  'slot7',
  'weaponWheel',
  'map',
  'job',
  'menuUp',
  'menuDown',
  'menuLeft',
  'menuRight',
  'menuAccept',
  'menuBack',
  'skipScene',
  'choiceA',
  'choiceB',
] as const;

export type AxisAction = (typeof AXIS_ACTIONS)[number];
export type ButtonAction = (typeof BUTTON_ACTIONS)[number];
export type InputAction = AxisAction | ButtonAction;

export const ACTION_LABELS: Record<InputAction, string> = {
  moveX: 'Move right / left',
  moveY: 'Move forward / back',
  flyY: 'Fly up / down (debug camera)',
  lookX: 'Look right / left (stick)',
  lookY: 'Look up / down (stick)',
  sprint: 'Sprint / fast',
  walk: 'Walk (hold)',
  jump: 'Jump / climb',
  crouch: 'Crouch (toggle)',
  aim: 'Aim',
  fire: 'Fire / use',
  swapShoulder: 'Swap aim shoulder',
  cameraMode: 'Camera distance',
  pause: 'Pause / menu',
  throttle: 'Accelerate',
  brake: 'Brake / reverse',
  steer: 'Steer right / left',
  interact: 'Enter / exit vehicle',
  handbrake: 'Handbrake',
  horn: 'Horn / siren',
  gearUp: 'Shift up (manual gearbox)',
  gearDown: 'Shift down (manual gearbox)',
  recover: 'Flip or free the vehicle',
  radioNext: 'Next radio station',
  radioPrev: 'Previous radio station',
  reload: 'Reload',
  cover: 'Take cover',
  nextWeapon: 'Next weapon',
  prevWeapon: 'Previous weapon',
  slot1: 'Melee (slot 1)',
  slot2: 'Pistol (slot 2)',
  slot3: 'SMG (slot 3)',
  slot4: 'Shotgun (slot 4)',
  slot5: 'Rifle (slot 5)',
  slot6: 'Sniper (slot 6)',
  slot7: 'Thrown (slot 7)',
  weaponWheel: 'Weapon wheel (hold)',
  map: 'Map',
  job: 'Start / quit a side job',
  menuUp: 'Menu up',
  menuDown: 'Menu down',
  menuLeft: 'Menu left / decrease',
  menuRight: 'Menu right / increase',
  menuAccept: 'Menu select',
  menuBack: 'Menu back',
  skipScene: 'Skip a cutscene (hold)',
  choiceA: 'First choice',
  choiceB: 'Second choice',
};

/**
 * Where an action is used. Rebinding a control removes it only from actions that can be active
 * at the same time (same context, or a global action), so W can drive both on foot and in a car.
 */
export type ActionContext = 'foot' | 'vehicle' | 'global' | 'menu' | 'scene' | 'debug';

export const ACTION_CONTEXT: Record<InputAction, ActionContext> = {
  moveX: 'foot',
  moveY: 'foot',
  sprint: 'foot',
  walk: 'foot',
  jump: 'foot',
  crouch: 'foot',
  aim: 'foot',
  fire: 'foot',
  swapShoulder: 'foot',
  reload: 'foot',
  cover: 'foot',
  nextWeapon: 'foot',
  prevWeapon: 'foot',
  slot1: 'foot',
  slot2: 'foot',
  slot3: 'foot',
  slot4: 'foot',
  slot5: 'foot',
  slot6: 'foot',
  slot7: 'foot',
  weaponWheel: 'foot',
  throttle: 'vehicle',
  brake: 'vehicle',
  steer: 'vehicle',
  handbrake: 'vehicle',
  horn: 'vehicle',
  gearUp: 'vehicle',
  gearDown: 'vehicle',
  recover: 'vehicle',
  radioNext: 'vehicle',
  radioPrev: 'vehicle',
  lookX: 'global',
  lookY: 'global',
  cameraMode: 'global',
  pause: 'global',
  interact: 'global',
  map: 'global',
  job: 'global',
  menuUp: 'menu',
  menuDown: 'menu',
  menuLeft: 'menu',
  menuRight: 'menu',
  menuAccept: 'menu',
  menuBack: 'menu',
  skipScene: 'scene',
  choiceA: 'scene',
  choiceB: 'scene',
  flyY: 'debug',
};

/**
 * True if both actions can be live at once (so one control must not drive both). Menu actions
 * only run while a menu is open (and the game is paused) and scene actions while a cutscene holds
 * the player still, so both share controls with play.
 */
export function actionsConflict(a: InputAction, b: InputAction): boolean {
  const ca = ACTION_CONTEXT[a];
  const cb = ACTION_CONTEXT[b];
  if (ca === 'debug' || cb === 'debug') return ca === cb;
  if (ca === 'menu' || cb === 'menu') return ca === cb;
  if (ca === 'scene' || cb === 'scene') return ca === cb;
  return ca === cb || ca === 'global' || cb === 'global';
}

export function isAxisAction(action: string): action is AxisAction {
  return (AXIS_ACTIONS as readonly string[]).includes(action);
}

export function isButtonAction(action: string): action is ButtonAction {
  return (BUTTON_ACTIONS as readonly string[]).includes(action);
}
