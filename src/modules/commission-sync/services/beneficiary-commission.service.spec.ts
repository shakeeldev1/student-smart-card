import { ForbiddenException } from '@nestjs/common';
import { BeneficiaryCommissionService } from './beneficiary-commission.service';
import { CommissionBeneficiaryType } from '../enums/commission-sync.enums';

const build = () => {
  const institutions = { findOne: jest.fn(async () => null as unknown) };
  const areaManagers = { findOne: jest.fn(async () => null as unknown) };
  const lines = { findAndCount: jest.fn(async () => [[], 0] as [unknown[], number]) };
  const students = { find: jest.fn(async () => [] as unknown[]) };
  const individuals = { find: jest.fn(async () => [] as unknown[]) };
  const dataSource = { query: jest.fn(async () => [] as unknown[]) };
  const service = new BeneficiaryCommissionService(
    institutions as never,
    areaManagers as never,
    lines as never,
    students as never,
    individuals as never,
    dataSource as never,
  );
  return { service, institutions, areaManagers, lines, students, individuals, dataSource };
};

const line = (overrides: Record<string, unknown>) => ({
  id: 'line-id',
  occurredAt: new Date('2026-11-24T10:00:00Z'),
  subjectName: 'Acme Store',
  amount: '10.00',
  eventType: 'commission.accrued',
  buyerHolderId: null,
  ...overrides,
});

describe('BeneficiaryCommissionService', () => {
  describe('owner resolution', () => {
    it('resolves a school from its owner user', async () => {
      const { service, institutions } = build();
      institutions.findOne.mockResolvedValueOnce({ id: 'school-A' });

      await expect(service.resolveSchool('owner-A')).resolves.toEqual({
        type: CommissionBeneficiaryType.SCHOOL,
        id: 'school-A',
      });
      expect(institutions.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { ownerUserId: 'owner-A' } }));
    });

    it('refuses a school user with no linked institution', async () => {
      const { service } = build();
      await expect(service.resolveSchool('nobody')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('resolves a franchise from its area manager record', async () => {
      const { service, areaManagers } = build();
      areaManagers.findOne.mockResolvedValueOnce({ id: 'franchise-7' });

      await expect(service.resolveFranchise('manager-user')).resolves.toEqual({
        type: CommissionBeneficiaryType.FRANCHISE,
        id: 'franchise-7',
      });
    });
  });

  describe('scoping', () => {
    it('reads lines only for the resolved beneficiary', async () => {
      const { service, lines } = build();

      await service.lines({ type: CommissionBeneficiaryType.SCHOOL, id: 'school-A' }, {});

      expect(lines.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ where: { beneficiaryType: 'school', beneficiaryId: 'school-A' } }),
      );
    });

    it('shows buyer names only for lines that belong to the owner', async () => {
      const { service, lines, students } = build();
      lines.findAndCount.mockResolvedValueOnce([
        [line({ id: 'l1', buyerHolderId: 'student-1' }), line({ id: 'l2', buyerHolderId: null })],
        2,
      ]);
      students.find.mockResolvedValueOnce([{ id: 'student-1', fullName: 'Ali Khan' }]);

      const result = await service.lines({ type: CommissionBeneficiaryType.SCHOOL, id: 'school-A' }, {});

      expect(result.items.map((item) => item.buyerDisplayName)).toEqual(['Ali Khan', null]);
      // Only the holder ids from this owner's lines are looked up.
      expect(students.find).toHaveBeenCalledWith(expect.objectContaining({ select: { id: true, fullName: true } }));
    });

    it('returns only the name and commission fields, never contact or identity numbers', async () => {
      const { service, lines, students } = build();
      lines.findAndCount.mockResolvedValueOnce([[line({ buyerHolderId: 'student-1' })], 1]);
      students.find.mockResolvedValueOnce([{ id: 'student-1', fullName: 'Ali Khan' }]);

      const result = await service.lines({ type: CommissionBeneficiaryType.SCHOOL, id: 'school-A' }, {});

      expect(Object.keys(result.items[0]).sort()).toEqual(
        ['amount', 'buyerDisplayName', 'eventType', 'id', 'occurredAt', 'subjectName'].sort(),
      );
    });

    it('falls back to individuals when the holder is not a student', async () => {
      const { service, lines, students, individuals } = build();
      lines.findAndCount.mockResolvedValueOnce([[line({ buyerHolderId: 'indiv-1' })], 1]);
      students.find.mockResolvedValueOnce([]);
      individuals.find.mockResolvedValueOnce([{ id: 'indiv-1', fullName: 'Sara Ahmed' }]);

      const result = await service.lines({ type: CommissionBeneficiaryType.FRANCHISE, id: 'franchise-7' }, {});

      expect(result.items[0].buyerDisplayName).toBe('Sara Ahmed');
    });
  });

  describe('summary', () => {
    it('turns the SQL totals into numbers and reports PKR', async () => {
      const { service, dataSource } = build();
      dataSource.query.mockResolvedValueOnce([{ earned: '90.00', payable: '20.00', requested: '30.00', paid: '40.00' }]);

      const summary = await service.summary({ type: CommissionBeneficiaryType.SCHOOL, id: 'school-A' });

      expect(summary).toEqual({ earned: 90, payable: 20, requested: 30, paid: 40, currency: 'PKR' });
      expect((dataSource.query as jest.Mock).mock.calls[0][1]).toEqual(['school', 'school-A']);
    });

    it('reports zeros for a beneficiary with no lines', async () => {
      const { service, dataSource } = build();
      dataSource.query.mockResolvedValueOnce([{ earned: '0', payable: '0', requested: '0', paid: '0' }]);

      await expect(service.summary({ type: CommissionBeneficiaryType.FRANCHISE, id: 'f' })).resolves.toMatchObject({
        earned: 0,
        payable: 0,
      });
    });
  });
});
