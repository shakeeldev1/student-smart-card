import { BadRequestException } from '@nestjs/common';
import { EmployeesService } from './employees.service';

function serviceWith(planOptIn: boolean, paymentConfirmed: boolean) {
  const service = Object.create(EmployeesService.prototype) as {
    findByIdOrThrow: unknown;
    paymentsService: unknown;
  };
  service.findByIdOrThrow = jest.fn().mockResolvedValue({ id: 'e1', planOptIn, status: 'pending' });
  service.paymentsService = {
    isConfirmedForEmployee: jest.fn().mockResolvedValue(paymentConfirmed),
  };
  return service as unknown as EmployeesService;
}

describe('EmployeesService.approveMembership', () => {
  it('rejects an employee who has a takaful plan', async () => {
    const service = serviceWith(true, true);
    await expect(service.approveMembership('admin', 'e1')).rejects.toThrow(BadRequestException);
  });

  it('rejects a membership employee whose payment is not confirmed', async () => {
    const service = serviceWith(false, false);
    await expect(service.approveMembership('admin', 'e1')).rejects.toThrow(BadRequestException);
  });
});
