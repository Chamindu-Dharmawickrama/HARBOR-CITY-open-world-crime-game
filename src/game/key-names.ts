import type { ButtonAction } from '../core/input/actions';
import { describeBinding, type Binding } from '../core/input/bindings';
import type { InputSystem } from '../core/input/input-system';

/** Friendlier names for some key codes in prompts ('ShiftLeft' → 'Shift'). */
export function keyName(label: string): string {
  return label
    .replace(/^(Shift|Control|Alt|Meta)(Left|Right)$/, '$1')
    .replace(/^Control$/, 'Ctrl')
    .replace(/^Arrow/, '');
}

/** The control to show for an action: a pad button for gamepad players, else the first key / mouse button. */
export function actionKey(input: InputSystem, action: ButtonAction): string {
  const list = (input.getBindings() as Record<string, readonly Binding[] | undefined>)[action] ?? [];
  const pad = input.activeDevice === 'gamepad';
  const b =
    list.find((x) => (pad ? x.kind === 'padButton' : x.kind === 'key' || x.kind === 'mouseButton')) ??
    list[0];
  return b ? keyName(describeBinding(b)) : action;
}
