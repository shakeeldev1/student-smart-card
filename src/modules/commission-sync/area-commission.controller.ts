import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { ListLinesQueryDto } from './dto/commission-sync.dto';
import { CommissionBeneficiaryType } from './enums/commission-sync.enums';
import { BeneficiaryCommissionService } from './services/beneficiary-commission.service';
import { EcommercePayoutsService } from './services/ecommerce-payouts.service';

/** Franchise (district) dashboard: purchase commission for the franchise (design 16.5). */
@Controller('area/commission')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.AREA_MANAGER)
export class AreaCommissionController {
  constructor(
    private readonly beneficiaries: BeneficiaryCommissionService,
    private readonly payouts: EcommercePayoutsService,
  ) {}

  @Get('summary')
  async summary(@CurrentUser('sub') userId: string) {
    const beneficiary = await this.beneficiaries.resolveFranchise(userId);
    return this.beneficiaries.summary(beneficiary);
  }

  @Get('lines')
  async lines(@CurrentUser('sub') userId: string, @Query() query: ListLinesQueryDto) {
    const beneficiary = await this.beneficiaries.resolveFranchise(userId);
    return this.beneficiaries.lines(beneficiary, query);
  }

  @Post('payout-requests')
  async requestPayout(@CurrentUser('sub') userId: string) {
    const beneficiary = await this.beneficiaries.resolveFranchise(userId);
    return this.payouts.requestPayout({
      beneficiaryType: CommissionBeneficiaryType.FRANCHISE,
      beneficiaryId: beneficiary.id,
      requestedByUserId: userId,
    });
  }
}
