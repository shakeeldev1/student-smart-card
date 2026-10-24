import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ReferralService } from './services/referral.service';
import { CreateReferralDto } from './dto/create-referral.dto';
import { UpdateRewardConfigDto } from './dto/update-reward-config.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthenticatedUser } from '../auth/types/jwt-payload.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { Referral } from './entities/referral.entity';
import { ReferralRewardConfig } from './entities/referral-reward-config.entity';
import { ReferralLedger } from './entities/referral-ledger.entity';
import { ReferrerType } from './enums/referrer-type.enum';

@ApiTags('referrals')
@ApiBearerAuth()
@Controller('referrals')
export class ReferralController {
  constructor(private readonly referralService: ReferralService) {}

  /**
   * Create a referral (individual can refer others)
   */
  @Post('create')
  @ApiOperation({ summary: 'Create a referral code to share' })
  async createReferral(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReferralDto,
  ): Promise<Referral> {
    return this.referralService.createReferral(
      user.individualId || user.id,
      user.individualId ? ReferrerType.INDIVIDUAL : ReferrerType.STUDENT,
      user.id,
      dto,
    );
  }

  /**
   * Get all referrals created by current user
   */
  @Get('my-referrals')
  @ApiOperation({ summary: 'Get all referrals created by current user' })
  async getMyReferrals(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Referral[]> {
    return this.referralService.getReferralsByReferrer(
      user.individualId || user.id,
    );
  }

  /**
   * Get earnings from referrals
   */
  @Get('my-earnings')
  @ApiOperation({ summary: 'Get total earnings from referrals' })
  async getMyEarnings(@CurrentUser() user: AuthenticatedUser) {
    const earnings = await this.referralService.getReferrerEarnings(user.id);
    return { totalEarnings: earnings };
  }

  /**
   * Get ledger entries for current user
   */
  @Get('my-ledger')
  @ApiOperation({ summary: 'Get all reward ledger entries' })
  async getMyLedger(@CurrentUser() user: AuthenticatedUser): Promise<ReferralLedger[]> {
    return this.referralService.getRecipientLedger(user.id);
  }

  /**
   * Get reward configurations (public info)
   */
  @Get('configs')
  @ApiOperation({ summary: 'Get all reward configurations' })
  async getRewardConfigs(): Promise<ReferralRewardConfig[]> {
    return this.referralService.getRewardConfigs();
  }

  /**
   * Validate referral code (public endpoint for signup form)
   */
  @Get('validate-code/:code')
  @ApiOperation({ summary: 'Validate referral code during signup' })
  async validateCode(@Param('code') code: string) {
    return this.referralService.validateReferralCode(code);
  }

  /**
   * Admin: Get referrals by referee
   */
  @Get('referee/:refereeId')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Get referrals for a specific referee' })
  async getReferralsByReferee(
    @Param('refereeId') refereeId: string,
  ): Promise<Referral[]> {
    return this.referralService.getReferralsByReferee(refereeId);
  }

  /**
   * Admin: Update reward configuration
   */
  @Patch('configs/:configId')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Update reward configuration' })
  async updateRewardConfig(
    @CurrentUser() user: AuthenticatedUser,
    @Param('configId') configId: string,
    @Body() dto: UpdateRewardConfigDto,
  ): Promise<ReferralRewardConfig> {
    return this.referralService.updateRewardConfig(configId, dto, user.id);
  }

  /**
   * Admin: Search referrals with filters
   */
  @Get('admin/search')
  @Roles(UserRole.SUPER_ADMIN, UserRole.AREA_MANAGER)
  @ApiOperation({ summary: 'Search referrals with filters' })
  async searchReferrals(@Body() dto: any) {
    return this.referralService.searchReferrals(dto);
  }

  /**
   * Admin: Manually link referee to referral
   */
  @Post('admin/link-referee')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Manually link referee to referral (when code was missed)' })
  async manualLinkReferral(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: any,
  ): Promise<Referral> {
    return this.referralService.manualLinkReferral(user.id, dto);
  }

  /**
   * Admin: Manually confirm referral
   */
  @Post('admin/confirm')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Manually confirm referral and create rewards' })
  async manualConfirmReferral(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: any,
  ): Promise<Referral> {
    return this.referralService.manualConfirmReferral(user.id, dto);
  }

  /**
   * Admin: Adjust reward amount
   */
  @Patch('admin/adjust-reward')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Adjust reward amount for a specific ledger entry' })
  async adjustReward(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: any,
  ) {
    return this.referralService.adjustReferralReward(user.id, dto);
  }

  /**
   * Admin: Get audit logs for a referral
   */
  @Get('admin/audit/:referralId')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Get audit logs for a specific referral' })
  async getReferralAuditLogs(@Param('referralId') referralId: string) {
    return this.referralService.getReferralAuditLogs(referralId);
  }

  /**
   * Admin: Get all audit logs
   */
  @Get('admin/audit-logs')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Get all audit logs (paginated)' })
  async getAllAuditLogs() {
    return this.referralService.getAllAuditLogs();
  }
}
