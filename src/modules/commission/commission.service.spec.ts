import { CommissionService } from './commission.service';
import { PaymentStatus } from '../payments/enums/payment-status.enum';

/**
 * Only the repositories that the commission gate touches are mocked. When the gate lets a payment
 * through, the rest of the method runs against those mocks, so the tests stop at the first lookup
 * after the gate and do not check the commission amounts.
 */
function buildService(membershipSwitchOn: boolean) {
  const studentsRepository = { findOne: jest.fn().mockResolvedValue(null) };
  const paymentSettingsRepository = {
    findOne: jest.fn().mockResolvedValue({
      membershipCommissionStudent: membershipSwitchOn,
      membershipCommissionIndividual: false,
      membershipCommissionEmployee: false,
    }),
  };
  const service = Object.create(CommissionService.prototype) as {
    studentsRepository: unknown;
    paymentSettingsRepository: unknown;
  };
  service.studentsRepository = studentsRepository;
  service.paymentSettingsRepository = paymentSettingsRepository;
  return { service: service as unknown as CommissionService, studentsRepository };
}

function confirmedPayment(productVariant: number | null) {
  return {
    status: PaymentStatus.CONFIRMED,
    studentId: 's1',
    productVariant,
    commissionAmount: null,
  } as never;
}

describe('CommissionService.recordForPayment: membership gate', () => {
  it('pays no commission on a membership fee while the switch is off', async () => {
    const { service, studentsRepository } = buildService(false);
    const payment = confirmedPayment(null);
    await service.recordForPayment(payment);
    expect(studentsRepository.findOne).not.toHaveBeenCalled();
    expect((payment as { commissionAmount: unknown }).commissionAmount).toBeNull();
  });

  it('lets a membership fee reach the commission lookup while the switch is on', async () => {
    const { service, studentsRepository } = buildService(true);
    await service.recordForPayment(confirmedPayment(null)).catch(() => undefined);
    expect(studentsRepository.findOne).toHaveBeenCalled();
  });

  it('ignores the membership switch for plan payments', async () => {
    const { service, studentsRepository } = buildService(false);
    await service.recordForPayment(confirmedPayment(3)).catch(() => undefined);
    expect(studentsRepository.findOne).toHaveBeenCalled();
  });
});
