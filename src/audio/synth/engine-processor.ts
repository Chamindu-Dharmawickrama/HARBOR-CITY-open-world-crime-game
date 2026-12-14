/**
 * AudioWorklet processor for engine voices (runs on the audio thread, bundled as its own file:
 * see `engine-voices.ts`). k-rate AudioParams carry the drivetrain state; `EngineDsp` renders.
 * The AudioWorkletGlobalScope types are not in the DOM lib, so they are described locally.
 */
import { createEngineDspParams, EngineDsp, type EngineDspParams } from './engine-dsp';
import { ENGINE_PARAMS, ENGINE_PROCESSOR } from './engine-worklet-params';

interface WorkletScope {
  readonly sampleRate: number;
  readonly AudioWorkletProcessor: new () => object;
  registerProcessor(name: string, processor: unknown): void;
}

const scope = globalThis as unknown as WorkletScope;

type ParamMap = Record<string, Float32Array>;

class EngineProcessor extends scope.AudioWorkletProcessor {
  private readonly dsp: EngineDsp;
  private readonly params: EngineDspParams = createEngineDspParams();
  private level = 0;

  static get parameterDescriptors(): unknown[] {
    return ENGINE_PARAMS.map(([name, defaultValue, minValue, maxValue]) => ({
      name,
      defaultValue,
      minValue,
      maxValue,
      automationRate: 'k-rate',
    }));
  }

  constructor(options?: { processorOptions?: { seed?: number } }) {
    super();
    this.dsp = new EngineDsp(scope.sampleRate, options?.processorOptions?.seed ?? 1);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][], parameters: ParamMap): boolean {
    const out = outputs[0]?.[0];
    if (!out) return true;
    const p = this.params;
    p.rpm = parameters['rpm']?.[0] ?? p.rpm;
    p.cylinders = parameters['cylinders']?.[0] ?? p.cylinders;
    p.strokes = parameters['strokes']?.[0] ?? p.strokes;
    p.uneven = parameters['uneven']?.[0] ?? p.uneven;
    p.exhaustHz = parameters['exhaustHz']?.[0] ?? p.exhaustHz;
    p.intake = parameters['intake']?.[0] ?? p.intake;
    p.rough = parameters['rough']?.[0] ?? p.rough;
    p.diesel = parameters['diesel']?.[0] ?? p.diesel;
    p.crackle = parameters['crackle']?.[0] ?? p.crackle;
    p.throttle = parameters['throttle']?.[0] ?? p.throttle;
    p.load = parameters['load']?.[0] ?? p.load;
    p.whine = parameters['whine']?.[0] ?? p.whine;
    const target = parameters['level']?.[0] ?? 0;
    // Silent voices skip the synthesis (an unassigned slot costs next to nothing).
    if (target < 1e-4 && this.level < 1e-4) {
      out.fill(0);
      this.level = 0;
      return true;
    }
    this.dsp.render(out, 0, out.length, p);
    // Level ramps across the quantum (k-rate params would step).
    const from = this.level;
    const step = (target - from) / out.length;
    for (let i = 0; i < out.length; i++) out[i] *= from + step * i;
    this.level = target;
    return true;
  }
}

scope.registerProcessor(ENGINE_PROCESSOR, EngineProcessor);
