/** The player's cash (whole dollars): earned from missions and pickups, spent in shops, fines and bills. */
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
