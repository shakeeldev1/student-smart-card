import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import {
  ListPayoutsQueryDto,
  MarkPayoutPaidDto,
  RejectPayoutDto,
} from './dto/commission-sync.dto';
import { EcommercePayoutsService } from './services/ecommerce-payouts.service';

/**
 * Admin queue for purchase commission payouts (design 16.5). Registration payouts keep their
 * own routes under /admin/commission/payout-requests.
 */
@Controller('admin/commission/ecommerce-payouts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class EcommercePayoutsAdminController {
  constructor(private readonly payouts: EcommercePayoutsService) {}

  @Get()
  list(@Query() query: ListPayoutsQueryDto) {
    return this.payouts.list(query);
  }

  @Post('retry-notices')
  retryNotices() {
    return this.payouts.retryPendingNotices();
  }

  @Post(':id/approve')
  approve(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.payouts.approve(id, userId);
  }

  @Post(':id/reject')
  reject(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() body: RejectPayoutDto,
  ) {
    return this.payouts.reject(id, userId, body.reason);
  }

  @Post(':id/mark-paid')
  markPaid(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() body: MarkPayoutPaidDto,
  ) {
    return this.payouts.markPaid(id, userId, body);
  }
}
