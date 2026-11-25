import { BadRequestException } from '@nestjs/common';
import { EcommercePayoutsService } from './ecommerce-payouts.service';
import {
  CommissionBeneficiaryType,
  EcommercePayoutStatus,
  PaidNoticeStatus,
} from '../enums/commission-sync.enums';
import { verifyCanonicalSignature, commissionPayoutCanonical } from '../utils/commission-signature.util';

const SECRET = 'a-shared-secret-of-sixteen-plus';
const URL_SSC = 'https://ssc.example.test/api/v1/integrations/card-system/commission-payouts';

type Row = Record<string, any>;

/** In-memory stand-in for the payout request repository, shared by the transaction manager. */
const buildRepo = () => {
  const store = new Map<string, Row>();
  let counter = 0;
  const repo = {
    store,
    create: jest.fn((values: Row) => ({ ...values })),
    save: jest.fn(async (entity: Row) => {
      const id = entity.id ?? `req-${++counter}`;
      const row = { ...entity, id };
      store.set(id, row);
      return row;
    }),
    findOne: jest.fn(async ({ where }: { where: { id: string } }) => {
      const row = store.get(where.id);
      return row ? { ...row } : null;
    }),
    findAndCount: jest.fn(async () => [[...store.values()], store.size]),
    update: jest.fn(async (criteria: string | Row, patch: Row) => {
      // Mirrors a conditional UPDATE: every criteria column must match, else zero rows change.
      const id = typeof criteria === 'string' ? criteria : (criteria.id as string);
      const row = store.get(id);
      if (!row) return { affected: 0 };
      const conditions = typeof criteria === 'string' ? {} : criteria;
      for (const [key, value] of Object.entries(conditions)) {
        if (key !== 'id' && row[key] !== value) return { affected: 0 };
      }
      Object.assign(row, patch);
      return { affected: 1 };
    }),
    createQueryBuilder: jest.fn(() => {
      const builder: Row = {};
      builder.where = jest.fn(() => builder);
      builder.andWhere = jest.fn(() => builder);
      builder.orderBy = jest.fn(() => builder);
      builder.limit = jest.fn(() => builder);
      builder.getMany = jest.fn(async () =>
        [...store.values()].filter((row) => row.noticeStatus === PaidNoticeStatus.PENDING),
      );
      return builder;
    }),
  };
  return repo;
};

const build = (options: { secret?: string | null; url?: string | null; sumQuery?: string } = {}) => {
  const repo = buildRepo();
  const manager = {
    getRepository: () => repo,
    query: jest.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes('COALESCE(SUM')) return [{ total: options.sumQuery ?? '70.00' }];
      return [];
    }),
  };
  const dataSource = {
    transaction: jest.fn(async (fn: (m: unknown) => unknown) => fn(manager)),
    query: jest.fn(async () => [{ line_id: 'line-1' }, { line_id: 'line-2' }]),
  };
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'COMMISSION_EVENTS_SECRET') return options.secret === undefined ? SECRET : options.secret;
      if (key === 'SSC_COMMISSION_PAYOUT_URL') return options.url === undefined ? URL_SSC : options.url;
      return undefined;
    }),
  };
  const service = new EcommercePayoutsService(repo as never, dataSource as never, config as never);
  return { service, repo, manager, dataSource };
};

const requestInput = {
  beneficiaryType: CommissionBeneficiaryType.SCHOOL,
  beneficiaryId: 'school-1',
  requestedByUserId: 'user-owner',
};

const okFetch = () => jest.fn(async () => ({ ok: true, status: 200 }) as Response);

describe('EcommercePayoutsService', () => {
  let originalFetch: typeof fetch;
  beforeEach(() => {
    originalFetch = global.fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('requestPayout', () => {
    it('takes every unassigned line for the beneficiary into one requested payout', async () => {
      const { service, manager } = build({ sumQuery: '70.00' });

      const view = await service.requestPayout(requestInput);

      expect(view).toMatchObject({ amount: 70, status: EcommercePayoutStatus.REQUESTED, beneficiaryId: 'school-1' });
      const assignSql = manager.query.mock.calls[0][0] as string;
      expect(assignSql).toContain('payout_request_id" IS NULL');
      expect(manager.query.mock.calls[0][1]).toEqual([view.id, 'school', 'school-1']);
    });

    it('refuses when nothing is payable, and rolls the request back', async () => {
      const { service, dataSource } = build({ sumQuery: '0.00' });

      await expect(service.requestPayout(requestInput)).rejects.toBeInstanceOf(BadRequestException);
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    });

    it('nets a reversal against the next request (only the remaining positive balance is requested)', async () => {
      // Lines after the first payout: +100 (paid), -30 (reversal), +50 (new sale). Next request takes -30 and +50.
      const { service } = build({ sumQuery: '20.00' });

      const view = await service.requestPayout(requestInput);

      expect(view.amount).toBe(20);
    });
  });

  describe('transitions', () => {
    it('moves requested to approved, and refuses approving twice', async () => {
      const { service } = build();
      const { id } = await service.requestPayout(requestInput);

      const approved = await service.approve(id, 'admin-1');
      expect(approved.status).toBe(EcommercePayoutStatus.APPROVED);
      await expect(service.approve(id, 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a requested payout and releases its lines', async () => {
      const { service, manager } = build();
      const { id } = await service.requestPayout(requestInput);

      const rejected = await service.reject(id, 'admin-1', 'Bank details unclear');

      expect(rejected).toMatchObject({ status: EcommercePayoutStatus.REJECTED, rejectionReason: 'Bank details unclear' });
      const releaseCall = manager.query.mock.calls.find(([sql]) => String(sql).includes('SET "payout_request_id" = NULL'));
      expect(releaseCall?.[1]).toEqual([id]);
    });

    it('refuses to reject an approved payout', async () => {
      const { service } = build();
      const { id } = await service.requestPayout(requestInput);
      await service.approve(id, 'admin-1');

      await expect(service.reject(id, 'admin-1', 'too late')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses to mark paid before approval', async () => {
      const { service } = build();
      const { id } = await service.requestPayout(requestInput);

      await expect(
        service.markPaid(id, 'admin-1', { reference: 'TRX-1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('markPaid and the paid notice', () => {
    it('marks paid and sends the signed notice to SSC exactly once', async () => {
      const { service } = build();
      global.fetch = okFetch() as unknown as typeof fetch;
      const { id } = await service.requestPayout(requestInput);
      await service.approve(id, 'admin-1');

      const paid = await service.markPaid(id, 'admin-1', { reference: 'TRX-1', proofUrl: 'https://files.example.test/p.pdf' });

      expect(paid).toMatchObject({
        status: EcommercePayoutStatus.PAID,
        reference: 'TRX-1',
        noticeStatus: PaidNoticeStatus.SENT,
      });
      expect(global.fetch).toHaveBeenCalledTimes(1);

      const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(url).toBe(URL_SSC);
      const headers = init.headers as Record<string, string>;
      const body = JSON.parse(init.body as string);
      expect(body).toMatchObject({ eventId: id, beneficiaryType: 'school', beneficiaryId: 'school-1', amount: 70, lineIds: ['line-1', 'line-2'] });

      const verified = verifyCanonicalSignature({
        secret: SECRET,
        canonical: commissionPayoutCanonical({
          timestamp: headers['X-Commission-Event-Timestamp'],
          eventId: body.eventId,
          beneficiaryType: body.beneficiaryType,
          beneficiaryId: body.beneficiaryId,
          amount: body.amount,
          paidAt: body.paidAt,
        }),
        timestamp: headers['X-Commission-Event-Timestamp'],
        signature: headers['X-Commission-Event-Signature'],
        nowSeconds: Math.floor(Date.now() / 1000),
      });
      expect(verified).toEqual({ ok: true });
    });

    it('does not resend a notice that was already sent', async () => {
      const { service } = build();
      global.fetch = okFetch() as unknown as typeof fetch;
      const { id } = await service.requestPayout(requestInput);
      await service.approve(id, 'admin-1');
      await service.markPaid(id, 'admin-1', { reference: 'TRX-1' });

      await service.deliverPaidNotice(id);

      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('still marks the payment paid when SSC cannot be reached, and leaves the notice pending', async () => {
      const { service } = build();
      global.fetch = jest.fn(async () => {
        throw new Error('ECONNREFUSED');
      }) as unknown as typeof fetch;
      const { id } = await service.requestPayout(requestInput);
      await service.approve(id, 'admin-1');

      const paid = await service.markPaid(id, 'admin-1', { reference: 'TRX-1' });

      expect(paid.status).toBe(EcommercePayoutStatus.PAID);
      expect(paid.noticeStatus).toBe(PaidNoticeStatus.PENDING);
    });

    it('leaves the notice pending when the secret or URL is not configured', async () => {
      const { service } = build({ secret: null });
      global.fetch = okFetch() as unknown as typeof fetch;
      const { id } = await service.requestPayout(requestInput);
      await service.approve(id, 'admin-1');

      const paid = await service.markPaid(id, 'admin-1', { reference: 'TRX-1' });

      expect(paid.noticeStatus).toBe(PaidNoticeStatus.PENDING);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('retries pending notices and marks them sent', async () => {
      const { service } = build();
      global.fetch = jest.fn(async () => {
        throw new Error('timeout');
      }) as unknown as typeof fetch;
      const { id } = await service.requestPayout(requestInput);
      await service.approve(id, 'admin-1');
      await service.markPaid(id, 'admin-1', { reference: 'TRX-1' });

      global.fetch = okFetch() as unknown as typeof fetch;
      const result = await service.retryPendingNotices();

      expect(result).toEqual({ attempted: 1, sent: 1 });
    });
  });
});

describe('EcommercePayoutsService transitions race safety', () => {
  let originalFetch: typeof fetch;
  beforeEach(() => {
    originalFetch = global.fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  const requested = async () => {
    const harness = build();
    await harness.service.requestPayout(requestInput);
    const [id] = [...harness.repo.store.keys()];
    return { ...harness, id };
  };

  it('a second approve fails and leaves the request approved', async () => {
    const { service, repo, id } = await requested();
    await service.approve(id, 'admin-1');

    await expect(service.approve(id, 'admin-2')).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.store.get(id)?.status).toBe(EcommercePayoutStatus.APPROVED);
    expect(repo.store.get(id)?.decidedByUserId).toBe('admin-1');
  });

  it('reject after approve fails and does not release the lines', async () => {
    const { service, manager, id } = await requested();
    await service.approve(id, 'admin-1');
    const queriesBefore = manager.query.mock.calls.length;

    await expect(service.reject(id, 'admin-2', 'too late')).rejects.toBeInstanceOf(BadRequestException);
    const releases = manager.query.mock.calls
      .slice(queriesBefore)
      .filter(([sql]) => String(sql).includes('"payout_request_id" = NULL'));
    expect(releases).toHaveLength(0);
  });

  it('approve after reject fails', async () => {
    const { service, repo, id } = await requested();
    await service.reject(id, 'admin-1', 'wrong amount');

    await expect(service.approve(id, 'admin-2')).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.store.get(id)?.status).toBe(EcommercePayoutStatus.REJECTED);
  });

  it('a second mark-paid fails and sends the notice only once', async () => {
    const fetchMock = okFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    const { service, id } = await requested();
    await service.approve(id, 'admin-1');
    await service.markPaid(id, 'admin-1', { reference: 'REF-1' });

    await expect(service.markPaid(id, 'admin-1', { reference: 'REF-2' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not send a notice that another sender has already claimed', async () => {
    const fetchMock = okFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    const { service, repo, id } = await requested();
    await service.approve(id, 'admin-1');
    await service.markPaid(id, 'admin-1', { reference: 'REF-1' });
    // Simulate a retry that is still sending the notice from another call.
    repo.store.get(id)!.noticeStatus = PaidNoticeStatus.SENDING;

    const sent = await service.deliverPaidNotice(id);

    expect(sent).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
