import { BadRequestException } from '@nestjs/common';
import { StudentsService } from './students.service';
import { PaymentStatus } from '../payments/enums/payment-status.enum';

function serviceWith(payment: { status: PaymentStatus } | null, planOptIn: boolean) {
  const service = Object.create(StudentsService.prototype) as {
    findByIdOrThrow: unknown;
    paymentsRepository: unknown;
  };
  service.findByIdOrThrow = jest.fn().mockResolvedValue({ id: 's1', planOptIn, status: 'pending' });
  service.paymentsRepository = { findOne: jest.fn().mockResolvedValue(payment) };
  return service as unknown as StudentsService;
}

describe('StudentsService.approve', () => {
  it('rejects a plan student whose payment is not confirmed', async () => {
    const service = serviceWith({ status: PaymentStatus.PENDING }, true);
    await expect(service.approve('op', 's1')).rejects.toThrow(BadRequestException);
  });

  it('rejects a membership student whose payment is not confirmed', async () => {
    const service = serviceWith({ status: PaymentStatus.PENDING }, false);
    await expect(service.approve('op', 's1')).rejects.toThrow(BadRequestException);
  });

  it('rejects a membership student who has not paid at all', async () => {
    const service = serviceWith(null, false);
    await expect(service.approve('op', 's1')).rejects.toThrow(BadRequestException);
  });
});
