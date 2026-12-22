import { ConflictException, NotFoundException } from '@nestjs/common';
import { CardsService } from './cards.service';
import { CardStatus } from './enums/card-status.enum';
import { UpdateCardAdminDto } from './dto/update-card-admin.dto';

type Row = { id: string } & Record<string, unknown>;

/** In-memory stand-in for a TypeORM repository: findOne matches the where keys. */
function repo(rows: Row[]) {
  return {
    findOne: jest.fn(
      async ({ where }: { where: Record<string, unknown> }) =>
        rows.find((row) =>
          Object.entries(where).every(([key, value]) => row[key] === value),
        ) ?? null,
    ),
    save: jest.fn(async (row: Row) => row),
  };
}

function studentCard(): Row {
  return {
    id: 'sc-1',
    studentId: 'st-1',
    cardNumber: 'SSCP00000001',
    status: CardStatus.ACTIVE,
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    issuedAt: new Date('2026-01-01T00:00:00Z'),
  };
}

function individualCard(overrides: Partial<Row> = {}): Row {
  return {
    id: 'ic-1',
    individualId: 'in-1',
    cardNumber: 'SSCP00000005',
    status: CardStatus.PENDING_VERIFICATION,
    expiresAt: null,
    issuedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

function build(rows: { student?: Row[]; individual?: Row[] } = {}) {
  const studentCards = repo(rows.student ?? []);
  const individualCards = repo(rows.individual ?? []);
  const employeeCards = repo([]);
  const integrationEvents = {
    notifyStatusChange: jest.fn().mockResolvedValue(undefined),
  };
  const service = new CardsService(
    studentCards as never,
    individualCards as never,
    employeeCards as never,
    { findOne: jest.fn() } as never, // students repository (unused here)
    {} as never, // email provider (unused here)
    { get: jest.fn() } as never, // config
    integrationEvents as never,
  );
  return { service, studentCards, individualCards, integrationEvents };
}

describe('CardsService admin card edit', () => {
  it('changes the number, status and expiry of a student card and notifies once', async () => {
    const { service, studentCards, integrationEvents } = build({
      student: [studentCard()],
    });
    const dto: UpdateCardAdminDto = {
      cardNumber: 'SSCP00000002',
      status: CardStatus.SUSPENDED,
      expiresAt: '2028-06-30',
    };

    const { card: saved, changes } = await service.updateStudentCardAsAdmin('st-1', dto);

    expect(Object.keys(changes).sort()).toEqual(['cardNumber', 'expiresAt', 'status']);
    expect(saved).toMatchObject({
      cardNumber: 'SSCP00000002',
      status: CardStatus.SUSPENDED,
    });
    expect(saved.expiresAt?.toISOString().startsWith('2028-06-30')).toBe(true);
    expect(studentCards.save).toHaveBeenCalledTimes(1);
    expect(integrationEvents.notifyStatusChange).toHaveBeenCalledTimes(1);
    expect(integrationEvents.notifyStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({
        holderType: 'student',
        cardNumber: 'SSCP00000002',
        previousStatus: CardStatus.ACTIVE,
        status: CardStatus.SUSPENDED,
      }),
    );
  });

  it('rejects a card number that another card already uses, and saves nothing', async () => {
    const { service, studentCards, individualCards, integrationEvents } = build({
      student: [studentCard()],
      individual: [individualCard({ cardNumber: 'SSCP00000002' })],
    });

    await expect(
      service.updateStudentCardAsAdmin('st-1', { cardNumber: 'SSCP00000002' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(individualCards.findOne).toHaveBeenCalled();
    expect(studentCards.save).not.toHaveBeenCalled();
    expect(integrationEvents.notifyStatusChange).not.toHaveBeenCalled();
  });

  it('does not save or notify when the values sent are already set', async () => {
    const { service, studentCards, integrationEvents } = build({
      student: [studentCard()],
    });

    const { card, changes } = await service.updateStudentCardAsAdmin('st-1', {
      status: CardStatus.ACTIVE,
      expiresAt: '2027-01-01T00:00:00.000Z',
    });

    expect(changes).toEqual({});
    expect(card.cardNumber).toBe('SSCP00000001');
    expect(studentCards.save).not.toHaveBeenCalled();
    expect(integrationEvents.notifyStatusChange).not.toHaveBeenCalled();
  });

  it('clears the expiry date when null is sent', async () => {
    const { service } = build({ student: [studentCard()] });

    const { card: saved } = await service.updateStudentCardAsAdmin('st-1', {
      expiresAt: null,
    });

    expect(saved.expiresAt).toBeNull();
  });

  it('reports a missing card instead of creating one', async () => {
    const { service, studentCards } = build({ student: [] });

    await expect(
      service.updateStudentCardAsAdmin('st-1', { status: CardStatus.ACTIVE }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(studentCards.save).not.toHaveBeenCalled();
  });

  it('updates an individual card and reports it as an individual', async () => {
    const { service, integrationEvents } = build({ individual: [individualCard()] });

    const { card: saved } = await service.updateIndividualCardAsAdmin('in-1', {
      status: CardStatus.ACTIVE,
    });

    expect(saved.status).toBe(CardStatus.ACTIVE);
    expect(integrationEvents.notifyStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({
        holderType: 'individual',
        previousStatus: CardStatus.PENDING_VERIFICATION,
        status: CardStatus.ACTIVE,
      }),
    );
  });
});
