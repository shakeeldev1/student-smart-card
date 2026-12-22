import { join } from 'path';
import { DataSource, ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { AreaService } from './area.service';
import { AreaLevel } from './enums/area-level.enum';
import { Institution } from '../institutions/entities/institution.entity';
import { Student } from '../students/entities/student.entity';
import { Company } from '../corporate/entities/company.entity';

/** Builds real TypeORM queries from entity metadata (no connection) and checks the SQL they produce. */
async function buildDataSource(): Promise<DataSource> {
  const ds = new DataSource({
    type: 'postgres',
    // Every entity, so relations resolve as they do in the app.
    entities: [join(__dirname, '..', '..', '**', '*.entity.{ts,js}')],
  });
  // Metadata only: the driver does not connect until initialize() is called.
  await (ds as unknown as { buildMetadatas: () => Promise<void> }).buildMetadatas();
  return ds;
}

type Condition = { sql: string; params: Record<string, string> } | null;

type ScopeInternals = {
  ownedInstitutionCondition: (
    kind: 'institution' | 'company',
    scope: unknown,
    managerId: string | null,
  ) => Condition;
  applyOwned: (qb: SelectQueryBuilder<ObjectLiteral>, condition: Condition) => void;
  applyOwnedStudents: (
    qb: SelectQueryBuilder<ObjectLiteral>,
    scope: unknown,
    managerId: string | null,
  ) => void;
};

async function serviceWithRepos(): Promise<{ ds: DataSource; svc: ScopeInternals }> {
  const ds = await buildDataSource();
  // The methods under test read these repositories; the rest of the service is not needed.
  const svc = Object.assign(Object.create(AreaService.prototype), {
    studentsRepository: ds.getRepository(Student),
    companiesRepository: ds.getRepository(Company),
  }) as unknown as ScopeInternals;
  return { ds, svc };
}

const district = {
  level: AreaLevel.DISTRICT,
  province: 'Punjab',
  region: 'North',
  district: 'Lahore',
  tehsil: null,
};
const country = { level: AreaLevel.COUNTRY, province: null, region: null, district: null, tehsil: null };
const province = { level: AreaLevel.PROVINCE, province: 'Punjab', region: null, district: null, tehsil: null };

describe('franchise commission scope', () => {
  it('district school: owned when admin-linked to it, or when a student in its district pays it through an unlinked school', async () => {
    const { ds, svc } = await serviceWithRepos();
    const qb = ds.getRepository(Institution).createQueryBuilder('institution');
    svc.applyOwned(qb, svc.ownedInstitutionCondition('institution', district, 'mgr-1'));
    const sql = qb.getSql();
    expect(sql).toContain('EXISTS');
    expect(sql).toMatch(/franchise_decided_by_admin/);
    expect(sql).toMatch(/"student"\."institutionId" = "institution"\."id"/);
    expect(qb.getParameters()).toMatchObject({ ownerId: 'mgr-1', scopeDistrict: 'Lahore' });
  });

  it('district company: uses the employees of the company, not the company location', async () => {
    const { ds, svc } = await serviceWithRepos();
    const qb = ds.getRepository(Company).createQueryBuilder('company');
    svc.applyOwned(qb, svc.ownedInstitutionCondition('company', district, 'mgr-1'));
    const sql = qb.getSql();
    expect(sql).toMatch(/"employee"\."companyId" = "company"\."id"/);
    expect(sql).toMatch(/"employee"\."district" = \$/);
  });

  it('country school: owned only when admin-linked, with no member check', async () => {
    const { ds, svc } = await serviceWithRepos();
    const qb = ds.getRepository(Institution).createQueryBuilder('institution');
    svc.applyOwned(qb, svc.ownedInstitutionCondition('institution', country, 'mgr-2'));
    const sql = qb.getSql();
    expect(sql).not.toContain('EXISTS');
    expect(sql).toMatch(/"institution"\."franchise_id" = \$1/);
    expect(sql).toMatch(/franchise_decided_by_admin/);
    expect(qb.getParameters()).toMatchObject({ ownerId: 'mgr-2' });
  });

  it('province, region and tehsil managers own no schools or companies', async () => {
    const { ds, svc } = await serviceWithRepos();
    expect(svc.ownedInstitutionCondition('institution', province, 'mgr-3')).toBeNull();
    const qb = ds.getRepository(Company).createQueryBuilder('company');
    svc.applyOwned(qb, svc.ownedInstitutionCondition('company', province, 'mgr-3'));
    expect(qb.getSql()).toContain('1 = 0');
  });

  it('no manager means nothing is owned', async () => {
    const { ds, svc } = await serviceWithRepos();
    const qb = ds.getRepository(Institution).createQueryBuilder('institution');
    svc.applyOwned(qb, svc.ownedInstitutionCondition('institution', district, null));
    expect(qb.getSql()).toContain('1 = 0');
  });

  it('district students: owned through a decided link to the school, or by their own district when the school is unlinked', async () => {
    const { ds, svc } = await serviceWithRepos();
    const qb = ds.getRepository(Student).createQueryBuilder('student');
    svc.applyOwnedStudents(qb, district, 'mgr-1');
    const sql = qb.getSql();
    expect(sql).toMatch(/"inst"\."franchise_id"/);
    expect(sql).toMatch(/"student"\."district" = \$/);
    expect(qb.getParameters()).toMatchObject({ ownerId: 'mgr-1', scopeDistrict: 'Lahore' });
  });
});
