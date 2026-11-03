import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { GuardianBudgetService } from './guardian-budget.service';

@Controller('guardian-budget')
@UseGuards(JwtAuthGuard, RolesGuard)
export class GuardianBudgetController {
  constructor(private readonly guardianBudget: GuardianBudgetService) {}

  @Get('summary')
  @Roles(
    UserRole.SCHOOL,
    UserRole.INDIVIDUAL,
    UserRole.CORPORATE,
    UserRole.ADMIN,
    UserRole.OPERATOR,
    UserRole.EFU,
  )
  summary(@Query('cnic') cnic?: string) {
    const value = String(cnic ?? '').replace(/\D/g, '');
    if (!/^\d{13}$/.test(value)) {
      throw new BadRequestException('Enter a 13-digit guardian CNIC');
    }
    return this.guardianBudget.summary(value);
  }
}
