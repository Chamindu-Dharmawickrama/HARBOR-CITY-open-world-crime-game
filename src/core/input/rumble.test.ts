import { describe, expect, it } from 'vitest';
import { GamepadDevice } from './gamepad-device';
import { InputSystem } from './input-system';
import { Rumble } from './rumble';

function recorder() {
  const played: number[][] = [];
  const rumble = new Rumble((...effect) => played.push(effect));
  return { rumble, played };
}

describe('Rumble', () => {
  it('a light touch does not cut off a crash; afterwards it is felt again', () => {
    const { rumble, played } = recorder();
    rumble.pulse(0.9, 0.5, 0.5, 1);
    rumble.pulse(0, 0.3, 0.1, 1.2);
    rumble.pulse(1, 0.5, 0.5, 1.3);
    rumble.pulse(0, 0.3, 0.1, 2);
    expect(played.map(([strong]) => strong)).toEqual([0.9, 1, 0]);
  });

  it('switched off it is silent, and a menu ends what is playing', () => {
    const { rumble, played } = recorder();
    rumble.stop();
    rumble.on = false;
    rumble.pulse(1, 1, 1, 0);
    expect(played).toEqual([]);
    rumble.on = true;
    rumble.pulse(1, 1, 1, 0);
    rumble.stop();
    expect(played.at(-1)).toEqual([0, 0, 0]);
  });
});

describe('Vibration of a real controller', () => {
  /** A browser with one controller; `motors` as the browser offers them. */
  function browser(motors: unknown) {
    const pad = { connected: true, id: 'pad', axes: [0, 0, 0, 0], buttons: [{ value: 0, pressed: false }] };
    const device = new GamepadDevice({
      getGamepads: () => [{ ...pad, vibrationActuator: motors }],
    } as unknown as Navigator);
    return { device, input: new InputSystem([device]), pad };
  }

  it('goes to both motors, but only while the player holds the controller', () => {
    const effects: unknown[] = [];
    const { input, pad } = browser({
      playEffect: (type: string, effect: object) => {
        effects.push({ type, ...effect });
        return Promise.resolve('complete');
      },
    });
    input.update();
    input.vibrate(1, 0.5, 0.2);
    expect(effects).toEqual([]);
    pad.buttons[0].value = 1;
    input.update();
    input.vibrate(1, 0.5, 0.2);
    expect(effects).toEqual([{ type: 'dual-rumble', duration: 200, strongMagnitude: 1, weakMagnitude: 0.5 }]);
  });

  it('a browser or a controller that cannot do it is no error', async () => {
    const refuses = {
      playEffect: () => Promise.reject(new Error('gone')),
      reset: () => Promise.reject(new Error('gone')),
    };
    for (const motors of [undefined, null, {}, refuses]) {
      const { device } = browser(motors);
      device.vibrate(1, 1, 0.1);
      device.poll();
      device.vibrate(1, 1, 0.1);
      device.vibrate(0, 0, 0);
    }
    await Promise.resolve();
  });
});
