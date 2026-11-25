import { AreaLevel } from '../../area/enums/area-level.enum';
import { DistrictManagerCandidate, matchDistrictFranchise } from './franchise-match.util';

const district = (id: string, name: string | null): DistrictManagerCandidate => ({
  id,
  level: AreaLevel.DISTRICT,
  district: name,
});

describe('matchDistrictFranchise', () => {
  it('returns the district-level manager with the same district', () => {
    const managers = [district('d-lahore', 'Lahore'), district('d-multan', 'Multan')];
    expect(matchDistrictFranchise('Lahore', managers)).toBe('d-lahore');
  });

  it('ignores surrounding spaces and letter case', () => {
    const managers = [district('d-lahore', '  LAHORE ')];
    expect(matchDistrictFranchise('lahore', managers)).toBe('d-lahore');
    expect(matchDistrictFranchise(' Lahore  ', managers)).toBe('d-lahore');
  });

  it('returns null when the school has no district', () => {
    const managers = [district('d-lahore', 'Lahore')];
    expect(matchDistrictFranchise(null, managers)).toBeNull();
    expect(matchDistrictFranchise(undefined, managers)).toBeNull();
    expect(matchDistrictFranchise('   ', managers)).toBeNull();
  });

  it('returns null when no district-level manager matches', () => {
    expect(matchDistrictFranchise('Karachi', [district('d-lahore', 'Lahore')])).toBeNull();
  });

  it('returns null when more than one district-level manager matches (ambiguous)', () => {
    const managers = [district('d-1', 'Lahore'), district('d-2', 'lahore')];
    expect(matchDistrictFranchise('Lahore', managers)).toBeNull();
  });

  it('ignores managers at other levels, even if their text matches', () => {
    const managers: DistrictManagerCandidate[] = [
      { id: 'region-1', level: AreaLevel.REGION, district: 'Lahore' },
      { id: 'tehsil-1', level: AreaLevel.TEHSIL, district: 'Lahore' },
    ];
    expect(matchDistrictFranchise('Lahore', managers)).toBeNull();
  });

  it('returns null for a district-level manager with no district text', () => {
    expect(matchDistrictFranchise('Lahore', [district('d-empty', null)])).toBeNull();
  });
});
