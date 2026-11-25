import { AreaLevel } from '../../area/enums/area-level.enum';

/** The fields of an area manager needed to match a school to its franchise. */
export interface DistrictManagerCandidate {
  id: string;
  level: string;
  district: string | null;
}

const normalise = (value: string | null | undefined): string =>
  (value ?? '').trim().toLowerCase();

/**
 * Franchise and district are the same thing (Q17), so a school belongs to the
 * district-level area manager whose district matches the school's district.
 *
 * Matching ignores surrounding spaces and letter case. Returns null when the school
 * has no district, when no district-level manager matches, or when more than one
 * matches. Ambiguous matches are left for an admin to choose (Q18).
 */
export function matchDistrictFranchise(
  schoolDistrict: string | null | undefined,
  managers: DistrictManagerCandidate[],
): string | null {
  const target = normalise(schoolDistrict);
  if (!target) {
    return null;
  }
  const matches = managers.filter(
    (manager) =>
      manager.level === AreaLevel.DISTRICT && normalise(manager.district) === target,
  );
  return matches.length === 1 ? matches[0].id : null;
}
