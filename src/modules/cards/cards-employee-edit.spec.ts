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

function employeeCard(overrides: Partial<Row> = {}): Row {
  return {
    id: 'ec-1',
    employeeId: 'em-1',
    cardNumber: 'SSCP00000009',
    status: CardStatus.ACTIVE,
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    ...overrides,
  };
}

function build(employee: Row[] = [], taken: Row[] = []) {
  const employeeCards = repo(employee);
  const integrationEvents = {
    notifyStatusChange: jest.fn().mockResolvedValue(undefined),
  };
  const service = new CardsService(
    repo(taken) as never, // student cards: used to check a new number is free
    repo([]) as never, // individual cards
    employeeCards as never,
    { findOne: jest.fn() } as never, // students repository (unused here)
    {} as never, // email provider (unused here)
    { get: jest.fn() } as never, // config
    integrationEvents as never,
  );
  return { service, employeeCards, integrationEvents };
}

describe('CardsService employee card admin edit', () => {
  it('changes the status of an employee card and notifies as an employee', async () => {
    const { service, employeeCards, integrationEvents } = build([employeeCard()]);
    const dto: UpdateCardAdminDto = { status: CardStatus.SUSPENDED };

    const { card, changes } = await service.updateEmployeeCardAsAdmin('em-1', dto);

    expect(card.status).toBe(CardStatus.SUSPENDED);
    expect(changes).toEqual({
      status: { from: CardStatus.ACTIVE, to: CardStatus.SUSPENDED },
    });
    expect(employeeCards.save).toHaveBeenCalledTimes(1);
    expect(integrationEvents.notifyStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({
        holderType: 'employee',
        previousStatus: CardStatus.ACTIVE,
        status: CardStatus.SUSPENDED,
      }),
    );
  });

  it('does nothing and sends no event when the values are unchanged', async () => {
    const { service, employeeCards, integrationEvents } = build([employeeCard()]);

    const { changes } = await service.updateEmployeeCardAsAdmin('em-1', {
      status: CardStatus.ACTIVE,
    });

    expect(changes).toEqual({});
    expect(employeeCards.save).not.toHaveBeenCalled();
    expect(integrationEvents.notifyStatusChange).not.toHaveBeenCalled();
  });

  it('refuses a card number already used by a student card', async () => {
    const { service } = build(
      [employeeCard()],
      [{ id: 'sc-9', studentId: 'st-9', cardNumber: 'SSCP00000042' }],
    );

    await expect(
      service.updateEmployeeCardAsAdmin('em-1', { cardNumber: 'SSCP00000042' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('reports not found when the employee has no card', async () => {
    const { service } = build([]);

    await expect(
      service.updateEmployeeCardAsAdmin('em-404', { status: CardStatus.SUSPENDED }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
