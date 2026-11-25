import { BadRequestException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { CommissionEventsService } from './commission-events.service';
import { CommissionEventDto } from '../dto/commission-sync.dto';
import { CommissionEventType } from '../enums/commission-sync.enums';
import { commissionEventCanonical, signCanonical } from '../utils/commission-signature.util';

const SECRET = 'a-shared-secret-of-sixteen-plus';
const NOW = 1_800_000_000;
const EVENT_ID = '6f1c2a3e-1111-4222-8333-444455556666';

const body = (overrides: Partial<CommissionEventDto> = {}): CommissionEventDto =>
  ({
    eventId: EVENT_ID,
    eventType: 'commission.accrued',
    occurredAt: '2026-11-24T10:00:00.000Z',
    beneficiaryType: 'school',
    beneficiaryId: 'school-1',
    lineId: 'line-1',
    sourceType: 'partner_transaction',
    sourceRef: 'tx-9',
    buyerHolderId: 'holder-1',
    subjectName: 'Acme Store',
    baseAmount: 2000,
    amount: 10,
    ...overrides,
  }) as CommissionEventDto;

const signedHeaders = (payload: CommissionEventDto, timestamp = String(NOW), secret = SECRET) => ({
  eventId: EVENT_ID,
  timestamp,
  signature: signCanonical(
    secret,
    commissionEventCanonical({
      timestamp,
      eventId: payload.eventId,
      eventType: payload.eventType,
      beneficiaryType: payload.beneficiaryType,
      beneficiaryId: payload.beneficiaryId,
      sourceType: payload.sourceType,
      sourceRef: payload.sourceRef,
      amount: payload.amount,
      occurredAt: payload.occurredAt,
    }),
  ),
});

const build = (secret: string | null = SECRET) => {
  const repo = {
    findOne: jest.fn(async (_options?: unknown) => null as { id: string } | null),
    insert: jest.fn(async (_row?: Record<string, unknown>) => ({})),
  };
  const config = { get: jest.fn((key: string) => (key === 'COMMISSION_EVENTS_SECRET' ? secret : undefined)) };
  const service = new CommissionEventsService(repo as never, config as never);
  return { service, repo };
};

describe('CommissionEventsService.receive', () => {
  it('stores a valid event once', async () => {
    const { service, repo } = build();
    const payload = body();

    const result = await service.receive(signedHeaders(payload), payload, NOW);

    expect(result).toEqual({ status: 'stored' });
    expect(repo.insert).toHaveBeenCalledTimes(1);
    expect((repo.insert as jest.Mock).mock.calls[0][0]).toMatchObject({ eventId: EVENT_ID, amount: 10, lineId: 'line-1' });
  });

  it('returns duplicate and does not insert when the event was already stored', async () => {
    const { service, repo } = build();
    repo.findOne.mockResolvedValueOnce({ id: 'existing' });
    const payload = body();

    const result = await service.receive(signedHeaders(payload), payload, NOW);

    expect(result).toEqual({ status: 'duplicate' });
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it('treats a racing insert that hits the unique index as a duplicate', async () => {
    const { service, repo } = build();
    repo.insert.mockRejectedValueOnce(Object.assign(new Error('duplicate'), { code: '23505' }));
    const payload = body();

    await expect(service.receive(signedHeaders(payload), payload, NOW)).resolves.toEqual({ status: 'duplicate' });
  });

  it('rejects a header event id that does not match the body', async () => {
    const { service } = build();
    const payload = body();
    const headers = { ...signedHeaders(payload), eventId: 'a-different-id' };

    await expect(service.receive(headers, payload, NOW)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const { service, repo } = build();
    const payload = body();

    await expect(
      service.receive(signedHeaders(payload, String(NOW), 'wrong-secret-of-sixteen-plus'), payload, NOW),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it('rejects an event with a stale timestamp', async () => {
    const { service } = build();
    const payload = body();

    await expect(service.receive(signedHeaders(payload), payload, NOW + 900)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('refuses events when the secret is not configured', async () => {
    const { service } = build(null);
    const payload = body();

    await expect(service.receive(signedHeaders(payload), payload, NOW)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('stores reversals with a negative amount', async () => {
    const { service, repo } = build();
    const payload = body({ eventType: 'commission.reversed' as CommissionEventDto['eventType'], amount: -10 });

    await service.receive(signedHeaders(payload), payload, NOW);

    expect((repo.insert as jest.Mock).mock.calls[0][0]).toMatchObject({ amount: -10, eventType: 'commission.reversed' });
  });
});

describe('CommissionEventsService amount rules', () => {
  // Signatures are valid for every case below, so only the amount rules can reject them.
  const expectRejected = async (overrides: Partial<CommissionEventDto>, message: RegExp) => {
    const { service, repo } = build();
    const payload = body(overrides);
    await expect(service.receive(signedHeaders(payload), payload, NOW)).rejects.toThrow(message);
    expect(repo.insert).not.toHaveBeenCalled();
  };

  it('rejects a commission.accrued with a negative amount', async () => {
    await expectRejected({ eventType: CommissionEventType.ACCRUED, amount: -50 }, /non-negative amount/);
  });

  it('rejects a commission.reversed with a positive amount', async () => {
    await expectRejected({ eventType: CommissionEventType.REVERSED, amount: 50 }, /negative amount/);
  });

  it('rejects a commission.reversed with a zero amount', async () => {
    await expectRejected({ eventType: CommissionEventType.REVERSED, amount: 0 }, /negative amount/);
  });

  it('rejects an amount with more than two decimals', async () => {
    await expectRejected({ amount: 10.005 }, /at most 2 decimals/);
  });

  it('rejects a non-finite amount', async () => {
    await expectRejected({ amount: Number.NaN }, /finite number/);
  });

  it('rejects a negative base amount', async () => {
    await expectRejected({ baseAmount: -2000 }, /baseAmount must be a non-negative/);
  });

  it('accepts a correctly signed reversal with a negative amount', async () => {
    const { service, repo } = build();
    const payload = body({ eventType: CommissionEventType.REVERSED, amount: -10 });

    const result = await service.receive(signedHeaders(payload), payload, NOW);

    expect(result).toEqual({ status: 'stored' });
    expect(repo.insert).toHaveBeenCalledTimes(1);
  });
});
