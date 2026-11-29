/** The player's cash (whole dollars). The full economy (shops, pickups, saves) arrives in M10. */
export class Wallet {
  constructor(public money: number) {}

  /** Takes up to `amount`; returns what was actually paid. */
  pay(amount: number): number {
    const paid = Math.max(0, Math.min(this.money, Math.round(amount)));
    this.money -= paid;
    return paid;
  }

  canAfford(amount: number): boolean {
    return this.money >= amount;
  }

  add(amount: number): void {
    this.money = Math.max(0, this.money + Math.round(amount));
  }
}
