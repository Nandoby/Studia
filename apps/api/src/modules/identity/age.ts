import type { MeResponse } from "@studia/schemas";

export type AgeBand = NonNullable<MeResponse["ageBand"]>;

export interface BirthMonth {
  year: number;
  /** 1 à 12. */
  month: number;
}

/** Âge minimum sans consentement parental en France (RGPD art. 8, loi Informatique et Libertés). */
export const DIGITAL_CONSENT_AGE = 15;

/**
 * Âge en années révolues, au plus jeune possible : le jour de naissance n'étant pas collecté,
 * l'anniversaire n'est compté comme passé qu'à partir du mois suivant. Calcul en UTC, identique
 * à la fonction SQL `studia_age_band` (migration 0006).
 */
export function conservativeAge(birth: BirthMonth, at: Date): number {
  const year = at.getUTCFullYear();
  const month = at.getUTCMonth() + 1;
  if (birth.year > year || (birth.year === year && birth.month > month)) {
    throw new RangeError("Date de naissance dans le futur");
  }
  return year - birth.year - (month <= birth.month ? 1 : 0);
}

export function ageBandFor(birth: BirthMonth, at: Date): AgeBand {
  const age = conservativeAge(birth, at);
  if (age < DIGITAL_CONSENT_AGE) return "u15";
  if (age < 18) return "15_17";
  return "adult";
}
