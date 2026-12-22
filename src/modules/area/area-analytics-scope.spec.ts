import { join } from 'path';
import { DataSource } from 'typeorm';
import { AreaService } from './area.service';
import { AreaLevel } from './enums/area-level.enum';
import { Institution } from '../institutions/entities/institution.entity';
import { Student } from '../students/entities/student.entity';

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

const service = () => Object.create(AreaService.prototype) as {
  applyScopeOrLinked: (qb: unknown, alias: string, scope: unknown, managerId: string | null) => void;
};

describe('franchise analytics scope', () => {
  it('counts students of linked schools alongside the area', async () => {
    const ds = await buildDataSource();
    const qb = ds.getRepository(Student).createQueryBuilder('student');
    const scope = { level: AreaLevel.DISTRICT, province: 'Punjab', region: 'North', district: 'Lahore', tehsil: null };
    service().applyScopeOrLinked(qb, 'student', scope, 'mgr-1');
    const sql = qb.getSql();
    expect(sql).toContain('"student"."province" = $1');
    expect(sql).toContain('OR "student"."institutionId" IN (SELECT');
    // Institutions store the franchise in the franchise_id column.
    expect(sql).toContain('"linked"."franchise_id" = $');
    expect(qb.getParameters()).toMatchObject({ linkedFranchiseId: 'mgr-1' });
  });

  it('counts schools linked to the franchise alongside the area', async () => {
    const ds = await buildDataSource();
    const qb = ds.getRepository(Institution).createQueryBuilder('institution');
    const scope = { level: AreaLevel.DISTRICT, province: 'Punjab', region: 'North', district: 'Lahore', tehsil: null };
    service().applyScopeOrLinked(qb, 'institution', scope, 'mgr-1');
    const sql = qb.getSql();
    expect(sql).toMatch(/OR "institution"\."franchise_id" = \$\d/);
  });

  it('keeps the plain area filter when there is no manager', async () => {
    const ds = await buildDataSource();
    const qb = ds.getRepository(Student).createQueryBuilder('student');
    const scope = { level: AreaLevel.DISTRICT, province: 'Punjab', region: null, district: null, tehsil: null };
    service().applyScopeOrLinked(qb, 'student', scope, null);
    expect(qb.getSql()).not.toContain('linked');
  });
});
