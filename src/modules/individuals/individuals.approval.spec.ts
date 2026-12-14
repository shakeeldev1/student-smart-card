import { BadRequestException } from '@nestjs/common';
import { IndividualsService } from './individuals.service';
import { PaymentStatus } from '../payments/enums/payment-status.enum';

function serviceWith(payment: { status: PaymentStatus } | null, planOptIn: boolean) {
  const service = Object.create(IndividualsService.prototype) as {
    findByIdOrThrow: unknown;
    paymentsRepository: unknown;
  };
  service.findByIdOrThrow = jest.fn().mockResolvedValue({ id: 'i1', planOptIn, status: 'pending' });
  service.paymentsRepository = { findOne: jest.fn().mockResolvedValue(payment) };
  return service as unknown as IndividualsService;
}

describe('IndividualsService.approve', () => {
  it('rejects a membership individual whose payment is still pending', async () => {
    const service = serviceWith({ status: PaymentStatus.PENDING }, false);
    await expect(service.approve('op', 'i1')).rejects.toThrow(BadRequestException);
  });

  it('rejects a membership individual who has not paid at all', async () => {
    const service = serviceWith(null, false);
    await expect(service.approve('op', 'i1')).rejects.toThrow(BadRequestException);
  });
});
