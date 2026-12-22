import { AreaLevel } from '../enums/area-level.enum';

/**
 * Franchise levels that can be linked to a school, company or individual. Only these earn commission
 * from linked partners and referrals; province, region and tehsil franchises do not.
 */
export const LINKABLE_FRANCHISE_LEVELS: AreaLevel[] = [AreaLevel.DISTRICT, AreaLevel.COUNTRY];

export const NOT_LINKABLE_FRANCHISE_MESSAGE =
  'Only a district or country franchise can be linked to a school, company or individual.';
