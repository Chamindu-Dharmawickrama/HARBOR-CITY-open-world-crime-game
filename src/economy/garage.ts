/** A car kept in a garage: its model and paint (repaired when it comes out). */
export interface StoredCar {
  readonly model: string;
  readonly colour: number;
}

export const GARAGE_CAPACITY = 3;

/**
 * One safehouse garage: up to three cars, in the order they were stored. A stored car is
 * removed from the world; taking it out spawns it fresh (repaired) in the bay.
 */
export class Garage {
  private readonly list: StoredCar[] = [];

  constructor(
    readonly id: string,
    readonly capacity: number = GARAGE_CAPACITY,
  ) {}

  get cars(): readonly StoredCar[] {
    return this.list;
  }

  get full(): boolean {
    return this.list.length >= this.capacity;
  }

  store(car: StoredCar): boolean {
    if (this.full) return false;
    this.list.push({ model: car.model, colour: car.colour });
    return true;
  }

  take(index: number): StoredCar | null {
    if (index < 0 || index >= this.list.length) return null;
    return this.list.splice(index, 1)[0] ?? null;
  }

  /** Replaces the contents (a loaded save); keeps at most `capacity` cars. */
  restore(cars: readonly StoredCar[]): void {
    this.list.length = 0;
    for (const car of cars.slice(0, this.capacity)) this.list.push({ model: car.model, colour: car.colour });
  }
}
