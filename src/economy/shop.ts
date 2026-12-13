import type { DistrictId } from '../world/gen/types';

/** Ironside Arms sells weapons, ammo and body armour; Threadline sells outfits. */
export type ShopKind = 'arms' | 'clothes';

export interface ShopDef {
  readonly id: string;
  readonly kind: ShopKind;
  readonly name: string;
  readonly district: DistrictId;
  /** Placed at the sidewalk nearest this point. */
  readonly near: { readonly x: number; readonly z: number };
}

/** Something on a shop's list. `unlock`: a story mission that must be passed first. */
export type ShopItem =
  | {
      readonly kind: 'weapon';
      readonly id: string;
      readonly weapon: string;
      readonly price: number;
      readonly rounds: number;
      readonly unlock?: string;
    }
  | {
      readonly kind: 'ammo';
      readonly id: string;
      readonly weapon: string;
      readonly price: number;
      readonly rounds: number;
      readonly unlock?: string;
    }
  | { readonly kind: 'armor'; readonly id: string; readonly price: number; readonly amount: number }
  | { readonly kind: 'outfit'; readonly id: string; readonly outfit: string; readonly price: number };

/** What the shop needs to know about the buyer. */
export interface ShopCustomer {
  readonly money: number;
  readonly armor: number;
  readonly maxArmor: number;
  owns(weapon: string): boolean;
  /** Reserve rounds that still fit for the weapon's ammo type (0: full). */
  ammoRoom(weapon: string): number;
  ownsOutfit(outfit: string): boolean;
  wearing(outfit: string): boolean;
  passed(mission: string): boolean;
}

/**
 * - buy: can be bought now · wear: an owned outfit (free to put on) · wearing: already on
 * - owned: a weapon already carried (buy its ammo) · full: no room for more (ammo, armour)
 * - needsWeapon: ammo for a weapon not carried · locked: after a story mission · broke: too dear
 */
export type OfferStatus = 'buy' | 'wear' | 'wearing' | 'owned' | 'full' | 'needsWeapon' | 'locked' | 'broke';

export interface Offer {
  readonly status: OfferStatus;
  /** What it costs now (0 to wear an owned outfit). */
  readonly price: number;
  /** Ammo: the rounds that fit (may be fewer than the pack; the price is scaled down). */
  readonly rounds: number;
}

/** Whether (and for how much) the customer can take an item right now. Pure. */
export function offerFor(item: ShopItem, c: ShopCustomer): Offer {
  const afford = (price: number, rounds = 0): Offer => ({
    status: c.money >= price ? 'buy' : 'broke',
    price,
    rounds,
  });
  switch (item.kind) {
    case 'weapon':
      if (item.unlock && !c.passed(item.unlock)) return { status: 'locked', price: item.price, rounds: 0 };
      if (c.owns(item.weapon)) return { status: 'owned', price: item.price, rounds: 0 };
      return afford(item.price, item.rounds);
    case 'ammo': {
      if (item.unlock && !c.passed(item.unlock)) return { status: 'locked', price: item.price, rounds: 0 };
      if (!c.owns(item.weapon)) return { status: 'needsWeapon', price: item.price, rounds: 0 };
      const room = Math.max(0, Math.floor(c.ammoRoom(item.weapon)));
      if (room <= 0) return { status: 'full', price: item.price, rounds: 0 };
      const rounds = Math.min(item.rounds, room);
      // A partial pack costs its share (at least $1).
      const price =
        rounds === item.rounds ? item.price : Math.max(1, Math.ceil((item.price * rounds) / item.rounds));
      return afford(price, rounds);
    }
    case 'armor': {
      if (c.armor >= c.maxArmor - 0.5) return { status: 'full', price: item.price, rounds: 0 };
      return afford(item.price);
    }
    case 'outfit':
      if (c.wearing(item.outfit)) return { status: 'wearing', price: 0, rounds: 0 };
      if (c.ownsOutfit(item.outfit)) return { status: 'wear', price: 0, rounds: 0 };
      return afford(item.price);
  }
}
