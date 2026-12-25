import { EcommerceIntegrationService } from './ecommerce-integration.service';
import { CardStatus } from '../cards/enums/card-status.enum';

type Row = Record<string, unknown> | null;

/**
 * Builds the service with just the repositories getImportableAccountByEmail uses.
 * Each repo's findOne returns the row configured for it.
 */
const buildService = (rows: {
  user?: Row;
  individual?: Row;
  student?: Row;
  employee?: Row;
  individualCard?: Row;
  studentCard?: Row;
  employeeCard?: Row;
}) => {
  const repo = (row: Row) => ({ findOne: jest.fn().mockResolvedValue(row ?? null) });
  return new EcommerceIntegrationService(
    repo(rows.studentCard ?? null) as never, // cardsRepository (student cards)
    repo(rows.individualCard ?? null) as never, // individualCardsRepository
    repo(rows.employeeCard ?? null) as never, // employeeCardsRepository
    repo(rows.user ?? null) as never, // usersRepository
    repo(rows.student ?? null) as never, // studentsRepository
    repo(rows.individual ?? null) as never, // individualsRepository
    repo(rows.employee ?? null) as never, // employeesRepository
  );
};

describe('EcommerceIntegrationService.getImportableAccountByEmail', () => {
  it('returns an individual holder with their active card number', async () => {
    const service = buildService({
      user: { id: 'u1', email: 'a@x.com' },
      individual: {
        id: 'ind1',
        userId: 'u1',
        fullName: 'Ayesha',
        email: 'a@x.com',
        contactNumber: '+923000000001',
        bloodGroup: 'O+',
      },
      individualCard: { cardNumber: 'IND-CARD-1', status: CardStatus.ACTIVE },
    });

    await expect(service.getImportableAccountByEmail('A@X.com')).resolves.toEqual({
      email: 'a@x.com',
      fullName: 'Ayesha',
      holderType: 'individual',
      contactNumber: '+923000000001',
      bloodGroup: 'O+',
      activeCardNumber: 'IND-CARD-1',
    });
  });

  it('returns a holder with no active card as activeCardNumber null', async () => {
    const service = buildService({
      user: { id: 'u2', email: 'b@x.com' },
      individual: {
        id: 'ind2',
        userId: 'u2',
        fullName: 'Bilal',
        email: null,
        contactNumber: null,
        bloodGroup: 'not_confirmed',
      },
      individualCard: null,
    });

    const result = await service.getImportableAccountByEmail('b@x.com');
    expect(result).toMatchObject({
      email: 'b@x.com', // falls back to user.email when the record has none
      holderType: 'individual',
      activeCardNumber: null,
    });
  });

  it('returns a student holder', async () => {
    const service = buildService({
      user: { id: 'u3', email: 'c@x.com' },
      student: {
        id: 'stu1',
        userId: 'u3',
        fullName: 'Student C',
        email: 'c@x.com',
        contactNumber: '+923000000003',
        bloodGroup: 'A+',
      },
      studentCard: { cardNumber: '7727000000000001', status: CardStatus.ACTIVE },
    });

    const result = await service.getImportableAccountByEmail('c@x.com');
    expect(result).toMatchObject({
      holderType: 'student',
      activeCardNumber: '7727000000000001',
    });
  });

  it('returns null for a real account that is not a card holder (staff/school/company)', async () => {
    const service = buildService({ user: { id: 'u4', email: 'admin@x.com' } });
    await expect(service.getImportableAccountByEmail('admin@x.com')).resolves.toBeNull();
  });

  it('returns null when no account exists for the email', async () => {
    const service = buildService({ user: null });
    await expect(service.getImportableAccountByEmail('nobody@x.com')).resolves.toBeNull();
  });
});
