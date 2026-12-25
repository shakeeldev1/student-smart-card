import { BadRequestException } from '@nestjs/common';
import { CommissionService } from './commission.service';
import { CommissionChannel } from './enums/commission-channel.enum';
import { CommissionPayoutRequestStatus } from './entities/commission-payout-request.entity';

/**
 * These tests pin the money-safety invariant: for any (channel, partner),
 * recorded payouts + money locked in pending requests can never exceed what
 * was earned. They isolate the guard by stubbing the balance lookups.
 */
function build() {
  const payoutsRepository = {
    create: jest.fn((v: unknown) => v),
    save: jest.fn(async (v: unknown) => v),
    manager: { transaction: jest.fn() },
  };
  const payoutRequestsRepository = {
    findOne: jest.fn(),
    create: jest.fn((v: unknown) => v),
    save: jest.fn(async (v: unknown) => v),
  };
  const cloudinaryService = { uploadBuffer: jest.fn() };
  const service = Object.create(CommissionService.prototype) as CommissionService;
  const fields = service as unknown as Record<string, unknown>;
  fields.payoutsRepository = payoutsRepository;
  fields.payoutRequestsRepository = payoutRequestsRepository;
  fields.cloudinaryService = cloudinaryService;
  return { service, payoutsRepository, payoutRequestsRepository, cloudinaryService };
}

const CH = CommissionChannel.REFERRAL_INDIVIDUAL;

describe('recordPayout (manual admin payout) balance guard', () => {
  it('allows a payout within the available balance', async () => {
    const { service, payoutsRepository } = build();
    jest.spyOn(service as never, 'outstandingFor').mockResolvedValue(300 as never);
    jest.spyOn(service as never, 'pendingRequestTotal').mockResolvedValue(0 as never);
    await service.recordPayout(CH, 'p1', 300, 'ref', 'admin1');
    expect(payoutsRepository.save).toHaveBeenCalledTimes(1);
  });

  it('rejects a payout that exceeds the outstanding balance', async () => {
    const { service, payoutsRepository } = build();
    jest.spyOn(service as never, 'outstandingFor').mockResolvedValue(300 as never);
    jest.spyOn(service as never, 'pendingRequestTotal').mockResolvedValue(0 as never);
    await expect(service.recordPayout(CH, 'p1', 500, 'ref', 'admin1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(payoutsRepository.save).not.toHaveBeenCalled();
  });

  it('reserves money locked in pending requests (prevents double pay)', async () => {
    const { service, payoutsRepository } = build();
    jest.spyOn(service as never, 'outstandingFor').mockResolvedValue(300 as never);
    jest.spyOn(service as never, 'pendingRequestTotal').mockResolvedValue(300 as never);
    await expect(service.recordPayout(CH, 'p1', 100, 'ref', 'admin1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(payoutsRepository.save).not.toHaveBeenCalled();
  });
});

describe('approvePayoutRequestWithProof balance recheck', () => {
  it('refuses to approve when the balance was already paid out', async () => {
    const { service, payoutRequestsRepository, cloudinaryService } = build();
    payoutRequestsRepository.findOne.mockResolvedValue({
      id: 'req1',
      channel: CH,
      partnerId: 'p1',
      amount: 300,
      status: CommissionPayoutRequestStatus.PENDING,
    });
    // Balance already consumed by a manual payout since the request was made.
    jest.spyOn(service as never, 'outstandingFor').mockResolvedValue(0 as never);
    jest.spyOn(service as never, 'pendingRequestTotal').mockResolvedValue(0 as never);
    await expect(
      service.approvePayoutRequestWithProof('req1', 'admin1', 'ref', {
        buffer: Buffer.from(''),
        originalname: 'proof.png',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Proof must not be uploaded and no payout recorded when the balance is gone.
    expect(cloudinaryService.uploadBuffer).not.toHaveBeenCalled();
  });
});
