import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Param,
  Put,
  Query,
  UseGuards,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Multer } from 'multer';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { CommissionService } from './commission.service';
import {
  CommissionChannel,
  COMMISSION_CHANNELS,
} from './enums/commission-channel.enum';
import { CommissionPayoutRequestStatus } from './entities/commission-payout-request.entity';

/** Admin management of per-variant commission overrides + partner payouts. */
@Controller('admin/commission')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class CommissionController {
  constructor(private readonly commissionService: CommissionService) {}

  @Get('rates')
  getRates() {
    return this.commissionService.getRateConfig();
  }

  @Put('rates')
  setRates(
    @CurrentUser('sub') adminId: string,
    @Body()
    body: {
      overrides?: Array<{
        channel: string;
        productVariant: number;
        amount: number | null;
      }>;
    },
  ) {
    return this.commissionService.setOverrides(adminId, body.overrides ?? []);
  }

  @Post('recompute')
  recompute() {
    return this.commissionService.recomputeUnpaid();
  }

  /** Referral programme configuration (referrer share, root share, pool, minimum payout). */
  @Get('referral-program')
  getReferralProgram() {
    return this.commissionService.getReferralProgram();
  }

  @Put('referral-program')
  setReferralProgram(
    @CurrentUser('sub') adminId: string,
    @Body()
    body: {
      enabled?: boolean;
      referrer?: { mode?: string; value?: number };
      root?: { mode?: string; value?: number };
      poolPercent?: number;
      minimumPayout?: number;
    },
  ) {
    const mode = (m: string | undefined): 'percent' | 'fixed' =>
      m === 'fixed' ? 'fixed' : 'percent';
    const num = (v: unknown): number => {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new BadRequestException('All amounts must be numbers');
      return n;
    };
    return this.commissionService.updateReferralProgram(
      {
        enabled: body.enabled !== false,
        referrer: { mode: mode(body.referrer?.mode), value: num(body.referrer?.value) },
        root: { mode: mode(body.root?.mode), value: num(body.root?.value) },
        poolPercent: num(body.poolPercent),
        minimumPayout: num(body.minimumPayout),
      },
      adminId,
    );
  }

  @Get('payouts')
  listPayouts(
    @Query('channel') channel: string,
    @Query('partnerId') partnerId: string,
  ) {
    const ch = this.parseChannel(channel);
    if (!partnerId) throw new BadRequestException('partnerId is required');
    return this.commissionService.listPayouts(ch, partnerId);
  }

  @Post('payouts')
  recordPayout(
    @CurrentUser('sub') adminId: string,
    @Body()
    body: {
      channel: string;
      partnerId: string;
      amount: number;
      reference?: string;
    },
  ) {
    const ch = this.parseChannel(body.channel);
    if (!body.partnerId) throw new BadRequestException('partnerId is required');
    return this.commissionService.recordPayout(
      ch,
      body.partnerId,
      body.amount,
      body.reference,
      adminId,
    );
  }

  @Get('payout-requests')
  listPayoutRequests(@Query('channel') channel?: string, @Query('partnerId') partnerId?: string) {
    return this.commissionService.listPayoutRequests(
      channel ? this.parseChannel(channel) : undefined,
      partnerId,
    );
  }

  @Put('payout-requests/:id')
  reviewPayoutRequest(
    @Param('id') id: string,
    @CurrentUser('sub') adminId: string,
    @Body() body: { status: CommissionPayoutRequestStatus.APPROVED | CommissionPayoutRequestStatus.REJECTED; note?: string; paymentReference?: string },
  ) {
    if (body.status !== CommissionPayoutRequestStatus.REJECTED) {
      throw new BadRequestException('Invalid payout request status');
    }
    return this.commissionService.reviewPayoutRequest(id, adminId, body.status, body.note, body.paymentReference);
  }

  @Post('payout-requests/:id/approve')
  @UseInterceptors(
    FileInterceptor('proof', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  approvePayoutRequest(
    @Param('id') id: string,
    @CurrentUser('sub') adminId: string,
    @Body('paymentReference') paymentReference: string,
    @UploadedFile() file?: Multer.File,
  ) {
    if (!paymentReference?.trim()) {
      throw new BadRequestException('Payment reference is required');
    }
    if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      throw new BadRequestException('A JPEG, PNG or WEBP payment proof image is required');
    }
    return this.commissionService.approvePayoutRequestWithProof(
      id,
      adminId,
      paymentReference,
      file,
    );
  }

  /** Close a payout the partner never confirmed (allowed after 7 days awaiting confirmation). */
  @Post('payout-requests/:id/close')
  closePayoutRequest(
    @Param('id') id: string,
    @CurrentUser('sub') adminId: string,
    @Body() body: { note?: string },
  ) {
    return this.commissionService.adminClosePayoutRequest(id, adminId, body?.note);
  }

  private parseChannel(value: string): CommissionChannel {
    if (!COMMISSION_CHANNELS.includes(value as CommissionChannel)) {
      throw new BadRequestException('Invalid commission channel');
    }
    return value as CommissionChannel;
  }
}
