import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
} from '@nestjs/common';
import { ReferralService } from './services/referral.service';
import { CreateReferralDto } from './dto/create-referral.dto';

@Controller('referrals')
export class ReferralController {
  constructor(private readonly referralService: ReferralService) {}

  /**
   * Create a referral (individual can refer others)
   */
  @Post('create')
  async createReferral(
    @Body() dto: CreateReferralDto,
  ): Promise<any> {
    // TODO: Add @CurrentUser() decorator when auth is set up
    return { message: 'Referral creation - auth required' };
  }

  /**
   * Get reward configurations (public info)
   */
  @Get('configs')
  async getRewardConfigs(): Promise<any[]> {
    return this.referralService.getRewardConfigs();
  }

  /**
   * Validate referral code (public endpoint for signup form)
   */
  @Get('validate-code/:code')
  async validateCode(@Param('code') code: string) {
    return this.referralService.validateReferralCode(code);
  }

  /**
   * Get all referrals created by current user
   */
  @Get('my-referrals')
  async getMyReferrals(): Promise<any[]> {
    // TODO: Add @CurrentUser() decorator
    return [];
  }

  /**
   * Get earnings from referrals
   */
  @Get('my-earnings')
  async getMyEarnings() {
    // TODO: Add @CurrentUser() decorator
    return { totalEarnings: 0 };
  }

  /**
   * Get ledger entries for current user
   */
  @Get('my-ledger')
  async getMyLedger(): Promise<any[]> {
    // TODO: Add @CurrentUser() decorator
    return [];
  }

  /**
   * Admin: Search referrals with filters
   */
  @Post('admin/search')
  async searchReferrals(@Body() dto: any): Promise<any> {
    // TODO: Add @Roles() decorator
    return this.referralService.searchReferrals(dto);
  }

  /**
   * Admin: Manually link referee to referral
   */
  @Post('admin/link-referee')
  async manualLinkReferral(@Body() dto: any): Promise<any> {
    // TODO: Add @CurrentUser() and @Roles() decorators
    return this.referralService.manualLinkReferral('admin-placeholder-id', dto);
  }

  /**
   * Admin: Manually confirm referral
   */
  @Post('admin/confirm')
  async manualConfirmReferral(@Body() dto: any): Promise<any> {
    // TODO: Add @CurrentUser() and @Roles() decorators
    return this.referralService.manualConfirmReferral('admin-placeholder-id', dto);
  }

  /**
   * Admin: Adjust reward amount
   */
  @Patch('admin/adjust-reward')
  async adjustReward(@Body() dto: any) {
    // TODO: Add @CurrentUser() and @Roles() decorators
    return this.referralService.adjustReferralReward('admin-placeholder-id', dto);
  }

  /**
   * Admin: Get audit logs for a referral
   */
  @Get('admin/audit/:referralId')
  async getReferralAuditLogs(@Param('referralId') referralId: string) {
    // TODO: Add @Roles() decorator
    return this.referralService.getReferralAuditLogs(referralId);
  }

  /**
   * Admin: Get all audit logs
   */
  @Get('admin/audit-logs')
  async getAllAuditLogs() {
    // TODO: Add @Roles() decorator
    return this.referralService.getAllAuditLogs();
  }
}
