import {
  approach,
  dialPoint,
  gaugeAngle,
  GAUGE_START_DEG,
  GAUGE_SWEEP_DEG,
  ignitionSweep,
  IGNITION_SWEEP,
  revScaleFor,
  speedScale,
} from './gauge-scale';

/** Needle time constants (s): a light needle on a damped movement. */
const NEEDLE_TAU = 0.085;
const REV_TAU = 0.06;
/** The stability lamp stays lit at least this long once the system intervenes (s), blinking. */
const LAMP_HOLD = 0.4;

/** What the speedometer shows; the vehicle HUD fills it each frame. */
export interface SpeedometerState {
  speedKmh: number;
  /** Full-scale speed of the dial (km/h). */
  dialMaxKmh: number;
  /** Engine speed as a fraction of the redline (0..~1.05). */
  rev: number;
  redlineRpm: number;
  /** −1 reverse, 0 neutral, 1.. forward gears; null: no gearbox (boats). */
  gear: number | null;
  automatic: boolean;
  /** Stability / traction control intervening 0..1. */
  assist: number;
  handbrake: boolean;
  /** Engine health 0..1. */
  engine: number;
  /** The engine boils; a tyre is flat or gone; the tank is nearly empty. */
  hot: boolean;
  tyre: boolean;
  lowFuel: boolean;
  tripKm: number;
}

const f1 = (n: number): string => n.toFixed(1);

/** SVG arc along the dial between two fractions of full scale. */
function arc(r: number, from: number, to: number): string {
  const a0 = GAUGE_START_DEG + GAUGE_SWEEP_DEG * from;
  const a1 = GAUGE_START_DEG + GAUGE_SWEEP_DEG * to;
  const p0 = dialPoint(r, a0);
  const p1 = dialPoint(r, a1);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${f1(p0.x)} ${f1(p0.y)}A${r} ${r} 0 ${large} 1 ${f1(p1.x)} ${f1(p1.y)}`;
}

function tick(r0: number, r1: number, deg: number): string {
  const a = dialPoint(r0, deg);
  const b = dialPoint(r1, deg);
  return `M${f1(a.x)} ${f1(a.y)}L${f1(b.x)} ${f1(b.y)}`;
}

/**
 * Dial face markup (viewBox centred on the needle pivot, 220 units across): speed ticks and
 * numbers, the rev ring with its red zone and thousands, the digital readout, gear, lamps and
 * trip display. Built once per vehicle model; only the needle, rev fill and readouts change.
 */
export function speedometerMarkup(dialMaxKmh: number, redlineRpm: number): string {
  const speed = speedScale(dialMaxKmh);
  const rev = revScaleFor(redlineRpm);
  let minor = '';
  let major = '';
  let numbers = '';
  for (let v = 0; v <= speed.max + 1e-6; v += speed.minor) {
    const deg = gaugeAngle(v / speed.max);
    if (v % speed.major === 0) major += tick(98, 85, deg);
    else minor += tick(98, 92, deg);
    if (v % speed.label === 0) {
      const p = dialPoint(73, deg);
      numbers += `<text x="${f1(p.x)}" y="${f1(p.y)}">${v}</text>`;
    }
  }
  let revTicks = '';
  let revNumbers = '';
  const thousands = rev.max / 1000;
  for (let k = 0; k <= thousands; k++) {
    const deg = gaugeAngle(k / thousands);
    revTicks += tick(51, 47, deg);
    const p = dialPoint(41, deg);
    revNumbers += `<text x="${f1(p.x)}" y="${f1(p.y)}">${k}</text>`;
  }
  return (
    `<svg class="hc-speedo-dial" viewBox="-110 -110 220 220" aria-hidden="true">` +
    `<circle class="hc-speedo-bezel" r="107"/>` +
    `<path class="hc-speedo-minor" d="${minor}"/>` +
    `<path class="hc-speedo-major" d="${major}"/>` +
    `<g class="hc-speedo-numbers">${numbers}</g>` +
    `<path class="hc-rev-track" d="${arc(56, 0, 1)}"/>` +
    `<path class="hc-rev-red" d="${arc(56, rev.redFrom, 1)}"/>` +
    `<path class="hc-rev-fill" d="${arc(56, 0, 1)}" pathLength="100" stroke-dasharray="100 200" stroke-dashoffset="100"/>` +
    `<path class="hc-rev-ticks" d="${revTicks}"/>` +
    `<g class="hc-rev-numbers">${revNumbers}</g>` +
    `<text class="hc-rev-caption" y="-30">×1000 r/min</text>` +
    `<text class="hc-speedo-gear" y="-14"><tspan class="hc-gear-mode"></tspan><tspan class="hc-gear-num" dx="1"></tspan></text>` +
    `<text class="hc-speedo-value" y="30">0</text>` +
    `<text class="hc-speedo-unit" y="42">km/h</text>` +
    // Warning lamps: stability control, engine, parking brake.
    `<g class="hc-lamp hc-lamp-esc" transform="translate(-25 67)">` +
    `<path d="M-6 1.5L-4.6-2.6H4.6L6 1.5V4H-6Z"/><path class="hc-lamp-line" d="M-5 7.5q1.7-2 3.4 0t3.4 0t3.4 0"/></g>` +
    `<g class="hc-lamp hc-lamp-engine" transform="translate(0 68)">` +
    `<path d="M-7-1H-5V-3H-2V-5H3V-3H5L7-5V4L5 2V4H-4L-5 2H-7Z"/></g>` +
    `<g class="hc-lamp hc-lamp-brake" transform="translate(25 68)">` +
    `<circle class="hc-lamp-line" r="5"/><path class="hc-lamp-line" d="M-7.5-4.5a8 8 0 0 0 0 9M7.5-4.5a8 8 0 0 1 0 9"/>` +
    `<text y="0.4">P</text></g>` +
    // A row above, dark while all is well: coolant temperature, tyre, fuel.
    `<g class="hc-lamp hc-lamp-hot" transform="translate(-19 54)">` +
    `<path d="M-1.1-6.5a1.1 1.1 0 0 1 2.2 0V-.6a2.5 2.5 0 1 1-2.2 0Z"/><path class="hc-lamp-line" d="M3-5H5.4M3-2.2H5.4M-7.4 3.4q1.6-1.7 3.2 0M4.2 3.4q1.6-1.7 3.2 0"/></g>` +
    `<g class="hc-lamp hc-lamp-tyre" transform="translate(0 54)">` +
    `<path class="hc-lamp-line" d="M-3.6-6C-6.8-2.4-6.4 1.6-4.2 4H4.2C6.4 1.6 6.8-2.4 3.6-6M-3.4 4V6M0 4V6M3.4 4V6"/><path d="M-.8-5.4H.8L.5-.6H-.5ZM-.8.6H.8V2.2H-.8Z"/></g>` +
    `<g class="hc-lamp hc-lamp-fuel" transform="translate(19 54)">` +
    `<path fill-rule="evenodd" d="M-5.4 5V-5a1 1 0 0 1 1-1H1a1 1 0 0 1 1 1V5ZM-3.8-4.4V-1.2H.4V-4.4Z"/><path class="hc-lamp-line" d="M2.4-.4H3.4a1 1 0 0 1 1 1V3a1.1 1.1 0 0 0 2.2 0V-2.4L4.4-4.8"/></g>` +
    `<rect class="hc-trip-panel" x="-31" y="81" width="62" height="14" rx="3"/>` +
    `<text class="hc-trip" y="88.5">TRIP 0.0 km</text>` +
    `<g class="hc-speedo-needle"><path d="M-2.6 15L-1 -92H1L2.6 15Z"/></g>` +
    `<circle class="hc-speedo-hub" r="8"/><circle class="hc-speedo-cap" r="3"/>` +
    `</svg>`
  );
}

/**
 * A realistic analog speedometer for the bottom-right corner: needle with inertia over a dial
 * printed for the vehicle's top speed, rev ring with a red zone, digital speed, gear, warning
 * lamps (stability control blinking while it works, engine, parking brake; heat, tyre, fuel) and a trip meter.
 * The needles sweep to full scale and back as the engine starts. DOM writes only on change; the
 * needle turns through an `SVGTransform` (no string per frame).
 */
export class Speedometer {
  readonly element: HTMLDivElement;
  private dialMax = 0;
  private redline = 0;
  private redFrom = 1;
  private revMax = 1;
  private needleTurn: SVGTransform | null = null;
  private revFill: SVGPathElement | null = null;
  private value: SVGTextElement | null = null;
  private gearMode: SVGTSpanElement | null = null;
  private gearNum: SVGTSpanElement | null = null;
  private trip: SVGTextElement | null = null;
  private lampEsc: SVGGElement | null = null;
  private lampEngine: SVGGElement | null = null;
  private lampBrake: SVGGElement | null = null;
  private lampHot: SVGGElement | null = null;
  private lampTyre: SVGGElement | null = null;
  private lampFuel: SVGGElement | null = null;
  private needle = 0;
  private revNeedle = 0;
  private sweepT = IGNITION_SWEEP;
  private clock = 0;
  private escHold = 0;
  private readonly shown = {
    angle: Number.NaN,
    rev: -1,
    hot: false,
    speed: -1,
    mode: '',
    num: '',
    trip: -1,
    esc: false,
    engine: '',
    brake: false,
    warning: 0,
  };

  constructor() {
    this.element = document.createElement('div');
    this.element.className = 'hc-speedo';
  }

  /** Prints the dial for a vehicle (only when its scale differs from the one shown). */
  configure(dialMaxKmh: number, redlineRpm: number): void {
    if (dialMaxKmh === this.dialMax && redlineRpm === this.redline) return;
    this.dialMax = dialMaxKmh;
    this.redline = redlineRpm;
    const rev = revScaleFor(redlineRpm);
    this.revMax = rev.max;
    this.redFrom = rev.redFrom;
    this.element.innerHTML = speedometerMarkup(dialMaxKmh, redlineRpm);
    const svg = this.element.querySelector('svg') as SVGSVGElement;
    const needle = svg.querySelector('.hc-speedo-needle') as SVGGElement;
    const turn = svg.createSVGTransform();
    turn.setRotate(gaugeAngle(0), 0, 0);
    needle.transform.baseVal.initialize(turn);
    this.needleTurn = needle.transform.baseVal.getItem(0);
    this.revFill = svg.querySelector('.hc-rev-fill');
    this.value = svg.querySelector('.hc-speedo-value');
    this.gearMode = svg.querySelector('.hc-gear-mode');
    this.gearNum = svg.querySelector('.hc-gear-num');
    this.trip = svg.querySelector('.hc-trip');
    this.lampEsc = svg.querySelector('.hc-lamp-esc');
    this.lampEngine = svg.querySelector('.hc-lamp-engine');
    this.lampBrake = svg.querySelector('.hc-lamp-brake');
    this.lampHot = svg.querySelector('.hc-lamp-hot');
    this.lampTyre = svg.querySelector('.hc-lamp-tyre');
    this.lampFuel = svg.querySelector('.hc-lamp-fuel');
    const s = this.shown;
    s.angle = Number.NaN;
    s.rev = -1;
    s.hot = false;
    s.speed = -1;
    s.mode = '';
    s.num = '';
    s.trip = -1;
    s.esc = false;
    s.engine = '';
    s.brake = false;
    s.warning = 0;
  }

  /** Engine start: the needles run their self-test sweep. */
  ignition(): void {
    this.sweepT = 0;
    this.needle = 0;
    this.revNeedle = 0;
  }

  update(state: SpeedometerState, dt: number): void {
    this.configure(state.dialMaxKmh, state.redlineRpm);
    const s = this.shown;
    this.clock += dt;
    this.sweepT += dt;
    const sweep = ignitionSweep(this.sweepT);

    // Needles: the real value, or the self-test envelope while it is higher.
    const speedTarget = Math.max(state.speedKmh / this.dialMax, sweep);
    this.needle = approach(this.needle, speedTarget, dt, NEEDLE_TAU);
    const angle = Math.round(gaugeAngle(this.needle) * 4) / 4;
    if (angle !== s.angle && this.needleTurn) {
      s.angle = angle;
      this.needleTurn.setRotate(angle, 0, 0);
    }
    const revTarget = Math.max((state.rev * this.redline) / this.revMax, sweep);
    this.revNeedle = approach(this.revNeedle, revTarget, dt, REV_TAU);
    const rev = Math.round(Math.min(1, Math.max(0, this.revNeedle)) * 200) / 2;
    if (rev !== s.rev && this.revFill) {
      s.rev = rev;
      this.revFill.setAttribute('stroke-dashoffset', String(100 - rev));
      const hot = rev / 100 >= this.redFrom - 0.02;
      if (hot !== s.hot) {
        s.hot = hot;
        this.revFill.classList.toggle('hc-rev-hot', hot);
      }
    }

    // Digital readouts.
    const speed = Math.round(state.speedKmh);
    if (speed !== s.speed && this.value) {
      s.speed = speed;
      this.value.textContent = String(speed);
    }
    let mode = '';
    let num = '';
    if (state.gear !== null) {
      if (state.gear < 0) mode = 'R';
      else if (state.gear === 0) mode = 'N';
      else if (state.automatic) {
        mode = 'D';
        num = String(state.gear);
      } else mode = String(state.gear);
    }
    if (mode !== s.mode && this.gearMode) {
      s.mode = mode;
      this.gearMode.textContent = mode;
    }
    if (num !== s.num && this.gearNum) {
      s.num = num;
      this.gearNum.textContent = num;
    }
    const trip = Math.floor(state.tripKm * 10) / 10;
    if (trip !== s.trip && this.trip) {
      s.trip = trip;
      this.trip.textContent = `TRIP ${trip.toFixed(1)} km`;
    }

    // Lamps.
    if (state.assist > 0.05) this.escHold = LAMP_HOLD;
    else this.escHold = Math.max(0, this.escHold - dt);
    const esc = this.escHold > 0 && Math.floor(this.clock * 8) % 2 === 0;
    if (esc !== s.esc && this.lampEsc) {
      s.esc = esc;
      this.lampEsc.classList.toggle('hc-lamp-on', esc);
    }
    const engine = state.engine <= 0.15 ? 'critical' : state.engine <= 0.4 ? 'warn' : '';
    if (engine !== s.engine && this.lampEngine) {
      s.engine = engine;
      this.lampEngine.classList.toggle('hc-lamp-on', engine !== '');
      this.lampEngine.classList.toggle('hc-lamp-critical', engine === 'critical');
    }
    if (state.handbrake !== s.brake && this.lampBrake) {
      s.brake = state.handbrake;
      this.lampBrake.classList.toggle('hc-lamp-on', state.handbrake);
    }
    const warning = (state.hot ? 1 : 0) + (state.tyre ? 2 : 0) + (state.lowFuel ? 4 : 0);
    if (warning !== s.warning) {
      s.warning = warning;
      this.lampHot?.classList.toggle('hc-lamp-on', state.hot);
      this.lampTyre?.classList.toggle('hc-lamp-on', state.tyre);
      this.lampFuel?.classList.toggle('hc-lamp-on', state.lowFuel);
    }
  }
}
