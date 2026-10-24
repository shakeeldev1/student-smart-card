import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { Referral } from '../entities/referral.entity';
import { ReferralRewardConfig } from '../entities/referral-reward-config.entity';
import { ReferralLedger } from '../entities/referral-ledger.entity';
import { ReferralAuditLog } from '../entities/referral-audit-log.entity';
import { Student } from '../../students/entities/student.entity';
import { Individual } from '../../individuals/entities/individual.entity';
import { AreaManager } from '../../area/entities/area-manager.entity';
import { CreateReferralDto } from '../dto/create-referral.dto';
import { ManualLinkReferralDto, ManualConfirmReferralDto, AdjustReferralRewardDto, SearchReferralsDto } from '../dto/admin-actions.dto';
import { ReferralStatus } from '../enums/referral-status.enum';
import { ReferrerType } from '../enums/referrer-type.enum';
import { RefereeType } from '../enums/referee-type.enum';
import { LedgerType } from '../enums/ledger-type.enum';
import { LedgerStatus } from '../enums/ledger-status.enum';

@Injectable()
export class ReferralService {
  constructor(
    @InjectRepository(Referral)
    private referralRepo: Repository<Referral>,
    @InjectRepository(ReferralRewardConfig)
    private rewardConfigRepo: Repository<ReferralRewardConfig>,
    @InjectRepository(ReferralLedger)
    private ledgerRepo: Repository<ReferralLedger>,
    @InjectRepository(ReferralAuditLog)
    private auditLogRepo: Repository<ReferralAuditLog>,
    @InjectRepository(Student)
    private studentRepo: Repository<Student>,
    @InjectRepository(Individual)
    private individualRepo: Repository<Individual>,
    @InjectRepository(AreaManager)
    private areaManagerRepo: Repository<AreaManager>,
  ) {}

  /**
   * Generate a unique referral code
   */
  private generateReferralCode(): string {
    const random = randomBytes(6).toString('hex').toUpperCase();
    return `REFI-${random}`;
  }

  /**
   * Create a referral for someone (individual, district, or student can refer)
   */
  async createReferral(
    referrerId: string,
    referrerType: ReferrerType,
    referrerUserId: string | null,
    dto: CreateReferralDto,
  ): Promise<Referral> {
    const referralCode = this.generateReferralCode();

    const referral = this.referralRepo.create({
      referralCode,
      referrerId,
      referrerType,
      referrerUserId,
      refereeType: dto.refereeType,
      refereeId: null, // Will be linked when referee signs up with this code
      status: ReferralStatus.PENDING,
      refereePhone: dto.refereePhone,
      refereeEmail: dto.refereeEmail,
      refereeDistrict: dto.refereeDistrict,
    });

    return this.referralRepo.save(referral);
  }

  /**
   * Validate referral code (public endpoint)
   * Returns detailed validation info for signup form
   */
  async validateReferralCode(code: string) {
    if (!code || code.length < 3) {
      return {
        valid: false,
        message: 'Referral code must be at least 3 characters',
      };
    }

    const referral = await this.referralRepo.findOne({
      where: { referralCode: code.toUpperCase() },
      relations: { referrerUser: true },
    });

    if (!referral) {
      return {
        valid: false,
        message: 'Referral code not found. Please check the spelling.',
      };
    }

    // Check if code already used
    if (referral.refereeId) {
      return {
        valid: false,
        message: 'This referral code has already been used',
      };
    }

    // Check if code is expired (30 days)
    const createdAt = new Date(referral.createdAt);
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    if (createdAt < thirtyDaysAgo) {
      return {
        valid: false,
        message: 'This referral code has expired',
      };
    }

    // Check if code is cancelled
    if (referral.status === ReferralStatus.CANCELLED) {
      return {
        valid: false,
        message: 'This referral code has been cancelled',
      };
    }

    // Valid code - return info
    return {
      valid: true,
      referralId: referral.id,
      referralCode: referral.referralCode,
      referrerName:
        referral.referrerUser?.name ||
        `${referral.referrerType} referrer` ||
        'Your referrer',
      referrerType: referral.referrerType,
    };
  }

  /**
   * Link a referral code to an actual referee (student or individual)
   * Called when referee completes signup with referral code
   */
  async linkRefereeToReferral(
    referralCode: string,
    refereeId: string,
    refereeType: RefereeType,
  ): Promise<Referral> {
    const referral = await this.referralRepo.findOne({
      where: { referralCode },
    });

    if (!referral) {
      throw new NotFoundException('Invalid referral code');
    }

    if (referral.refereeId) {
      throw new BadRequestException('This referral code has already been used');
    }

    // Get referee's product variant for reward calculation
    let productVariant = 1;
    if (refereeType === RefereeType.STUDENT) {
      const student = await this.studentRepo.findOne({
        where: { id: refereeId },
      });
      if (student?.productVariant) {
        productVariant = student.productVariant;
      }
    }

    referral.refereeId = refereeId;
    referral.productVariant = productVariant;

    return this.referralRepo.save(referral);
  }

  /**
   * Confirm a referral and create reward ledger entries
   * Called when referee's payment is confirmed + approved
   */
  async confirmReferral(referralId: string): Promise<void> {
    const referral = await this.referralRepo.findOne({
      where: { id: referralId },
      relations: { referrerUser: true },
    });

    if (!referral) {
      throw new NotFoundException('Referral not found');
    }

    if (referral.status !== ReferralStatus.PENDING || !referral.refereeId) {
      throw new BadRequestException('Referral cannot be confirmed');
    }

    // Get reward configuration for this variant and referrer type
    const config = await this.rewardConfigRepo.findOne({
      where: {
        productVariant: referral.productVariant || 1,
        referrerType: referral.referrerType,
        isActive: true,
      },
    });

    if (!config) {
      throw new NotFoundException('No reward configuration for this referral type');
    }

    // Create ledger entry for referrer
    const referrerLedger = this.ledgerRepo.create({
      referralId,
      type: LedgerType.REFERRER,
      recipientId: referral.referrerUserId || referral.referrerId,
      recipientType: referral.referrerType === ReferrerType.DISTRICT ? 'area_manager' : 'user',
      amount: config.referrerReward,
      status: LedgerStatus.CREDITED,
    });

    await this.ledgerRepo.save(referrerLedger);
    referral.referrerRewardAmount = config.referrerReward;

    // Create ledger entry for district if applicable
    if (config.districtReward > 0 && referral.referrerType === ReferrerType.INDIVIDUAL) {
      // Find the district of the referee
      let districtId: string | null = null;

      if (referral.refereeType === RefereeType.STUDENT) {
        const student = await this.studentRepo.findOne({
          where: { id: referral.refereeId },
        });
        if (student?.district) {
          // Find the area manager for this district
          const areaManager = await this.areaManagerRepo.findOne({
            where: { district: student.district },
          });
          if (areaManager) {
            districtId = areaManager.id;
          }
        }
      }

      if (districtId) {
        const districtLedger = this.ledgerRepo.create({
          referralId,
          type: LedgerType.DISTRICT,
          recipientId: districtId,
          recipientType: 'area_manager',
          amount: config.districtReward,
          status: LedgerStatus.CREDITED,
        });

        await this.ledgerRepo.save(districtLedger);
        referral.districtRewardAmount = config.districtReward;
      }
    }

    referral.status = ReferralStatus.CONFIRMED;
    referral.confirmedAt = new Date();

    await this.referralRepo.save(referral);
  }

  /**
   * Get referrals created by a user (as referrer)
   */
  async getReferralsByReferrer(referrerId: string): Promise<Referral[]> {
    return this.referralRepo.find({
      where: { referrerId },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Get total earnings by referrer
   */
  async getReferrerEarnings(referrerId: string, recipientType: string = 'user') {
    const result = await this.ledgerRepo
      .createQueryBuilder('ledger')
      .select('COALESCE(SUM(ledger.amount), 0)', 'total')
      .where('ledger.recipientId = :recipientId', { recipientId: referrerId })
      .andWhere('ledger.recipientType = :recipientType', { recipientType })
      .andWhere('ledger.status IN (:...statuses)', {
        statuses: [LedgerStatus.CREDITED, LedgerStatus.CLAIMED],
      })
      .getRawOne();

    return parseInt(result.total, 10);
  }

  /**
   * Get all referrals for a referee (who referred them)
   */
  async getReferralsByReferee(refereeId: string): Promise<Referral[]> {
    return this.referralRepo.find({
      where: { refereeId },
    });
  }

  /**
   * Get reward configurations
   */
  async getRewardConfigs(): Promise<ReferralRewardConfig[]> {
    return this.rewardConfigRepo.find({
      where: { isActive: true },
      order: { productVariant: 'ASC' },
    });
  }

  /**
   * Update reward configuration
   */
  async updateRewardConfig(
    configId: string,
    data: Partial<ReferralRewardConfig>,
    updatedByUserId: string,
  ): Promise<ReferralRewardConfig> {
    const config = await this.rewardConfigRepo.findOne({
      where: { id: configId },
    });

    if (!config) {
      throw new NotFoundException('Reward configuration not found');
    }

    Object.assign(config, data, { updatedByUserId });

    return this.rewardConfigRepo.save(config);
  }

  /**
   * Get ledger entries for a recipient
   */
  async getRecipientLedger(
    recipientId: string,
    recipientType: string = 'user',
  ): Promise<ReferralLedger[]> {
    return this.ledgerRepo.find({
      where: { recipientId, recipientType },
      relations: { referral: true },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Admin: Create audit log for manual actions
   */
  private async createAuditLog(
    referralId: string,
    adminId: string,
    actionType: string,
    description: string,
    reason: string,
    beforeState: any = null,
    afterState: any = null,
  ): Promise<void> {
    const log = this.auditLogRepo.create({
      referralId,
      adminId,
      actionType,
      description,
      reason,
      beforeState,
      afterState,
    });

    await this.auditLogRepo.save(log);
  }

  /**
   * Admin: Manually link a referee to a referral
   * (When someone forgot to use code or made a typo)
   */
  async manualLinkReferral(
    adminId: string,
    dto: ManualLinkReferralDto,
  ): Promise<Referral> {
    const referral = await this.referralRepo.findOne({
      where: { id: dto.referralId },
    });

    if (!referral) {
      throw new NotFoundException('Referral not found');
    }

    if (referral.refereeId) {
      throw new ConflictException('This referral is already linked to a referee');
    }

    // Get referee's product variant
    let productVariant = 1;
    const student = await this.studentRepo.findOne({
      where: { id: dto.refereeId },
    });

    if (student?.productVariant) {
      productVariant = student.productVariant;
    }

    const beforeState = {
      refereeId: referral.refereeId,
      productVariant: referral.productVariant,
      status: referral.status,
    };

    referral.refereeId = dto.refereeId;
    referral.productVariant = productVariant;

    const saved = await this.referralRepo.save(referral);

    // Audit log
    await this.createAuditLog(
      dto.referralId,
      adminId,
      'manual_link',
      `Manually linked referee ${dto.refereeId} to referral ${referral.referralCode}`,
      dto.reason,
      beforeState,
      { refereeId: saved.refereeId, productVariant: saved.productVariant },
    );

    return saved;
  }

  /**
   * Admin: Manually confirm a referral and create ledgers
   * (When approval was missed or auto-confirmation failed)
   */
  async manualConfirmReferral(
    adminId: string,
    dto: ManualConfirmReferralDto,
  ): Promise<Referral> {
    const referral = await this.referralRepo.findOne({
      where: { id: dto.referralId },
      relations: { referrerUser: true },
    });

    if (!referral) {
      throw new NotFoundException('Referral not found');
    }

    if (!referral.refereeId) {
      throw new BadRequestException('Referral must be linked to a referee first');
    }

    if (referral.status === ReferralStatus.CONFIRMED) {
      throw new ConflictException('This referral is already confirmed');
    }

    const beforeState = {
      status: referral.status,
      referrerRewardAmount: referral.referrerRewardAmount,
      districtRewardAmount: referral.districtRewardAmount,
    };

    // Get reward configuration or use overrides
    let referrerReward = dto.overrideReferrerReward;
    let districtReward = dto.overrideDistrictReward ?? 0;

    if (!referrerReward) {
      const config = await this.rewardConfigRepo.findOne({
        where: {
          productVariant: referral.productVariant || 1,
          referrerType: referral.referrerType,
          isActive: true,
        },
      });

      if (!config) {
        throw new NotFoundException('No reward configuration found for this referral');
      }

      referrerReward = config.referrerReward;
      if (districtReward === undefined || districtReward === null) {
        districtReward = config.districtReward;
      }
    }

    // Delete any existing ledgers for this referral (should not happen, but safety)
    await this.ledgerRepo.delete({ referralId: dto.referralId });

    // Create ledger entry for referrer
    const referrerLedger = this.ledgerRepo.create({
      referralId: dto.referralId,
      type: LedgerType.REFERRER,
      recipientId: referral.referrerUserId || referral.referrerId,
      recipientType: referral.referrerType === ReferrerType.DISTRICT ? 'area_manager' : 'user',
      amount: referrerReward,
      status: LedgerStatus.CREDITED,
    });

    await this.ledgerRepo.save(referrerLedger);
    referral.referrerRewardAmount = referrerReward;

    // Create ledger entry for district if applicable
    if (districtReward > 0 && referral.referrerType === ReferrerType.INDIVIDUAL) {
      const student = await this.studentRepo.findOne({
        where: { id: referral.refereeId },
      });

      if (student?.district) {
        const areaManager = await this.areaManagerRepo.findOne({
          where: { district: student.district },
        });

        if (areaManager) {
          const districtLedger = this.ledgerRepo.create({
            referralId: dto.referralId,
            type: LedgerType.DISTRICT,
            recipientId: areaManager.id,
            recipientType: 'area_manager',
            amount: districtReward,
            status: LedgerStatus.CREDITED,
          });

          await this.ledgerRepo.save(districtLedger);
          referral.districtRewardAmount = districtReward;
        }
      }
    }

    referral.status = ReferralStatus.CONFIRMED;
    referral.confirmedAt = new Date();

    const saved = await this.referralRepo.save(referral);

    // Audit log
    await this.createAuditLog(
      dto.referralId,
      adminId,
      'manual_confirm',
      `Manually confirmed referral. Referrer reward: ${referrerReward}, District reward: ${districtReward}`,
      dto.reason,
      beforeState,
      {
        status: saved.status,
        referrerRewardAmount: saved.referrerRewardAmount,
        districtRewardAmount: saved.districtRewardAmount,
      },
    );

    return saved;
  }

  /**
   * Admin: Adjust reward amount for a ledger entry
   */
  async adjustReferralReward(
    adminId: string,
    dto: AdjustReferralRewardDto,
  ): Promise<ReferralLedger> {
    const referral = await this.referralRepo.findOne({
      where: { id: dto.referralId },
    });

    if (!referral) {
      throw new NotFoundException('Referral not found');
    }

    const ledgerType = dto.rewardType === 'referrer' ? LedgerType.REFERRER : LedgerType.DISTRICT;

    const ledger = await this.ledgerRepo.findOne({
      where: { referralId: dto.referralId, type: ledgerType },
    });

    if (!ledger) {
      throw new NotFoundException('Ledger entry not found for this reward type');
    }

    const beforeAmount = ledger.amount;
    ledger.amount = dto.newAmount;

    if (ledgerType === LedgerType.REFERRER) {
      referral.referrerRewardAmount = dto.newAmount;
    } else {
      referral.districtRewardAmount = dto.newAmount;
    }

    const saved = await this.ledgerRepo.save(ledger);
    await this.referralRepo.save(referral);

    // Audit log
    await this.createAuditLog(
      dto.referralId,
      adminId,
      'reward_adjust',
      `Adjusted ${dto.rewardType} reward from PKR ${beforeAmount} to PKR ${dto.newAmount}`,
      dto.reason,
      { amount: beforeAmount },
      { amount: dto.newAmount },
    );

    return saved;
  }

  /**
   * Admin: Search referrals with filters
   */
  async searchReferrals(dto: SearchReferralsDto) {
    const query = this.referralRepo.createQueryBuilder('referral');

    if (dto.district) {
      query.andWhere('referral.refereeDistrict ILIKE :district', {
        district: `%${dto.district}%`,
      });
    }

    if (dto.referrerType) {
      query.andWhere('referral.referrerType = :referrerType', {
        referrerType: dto.referrerType,
      });
    }

    if (dto.status) {
      query.andWhere('referral.status = :status', { status: dto.status });
    }

    if (dto.refereeEmail) {
      query.andWhere('referral.refereeEmail ILIKE :email', {
        email: `%${dto.refereeEmail}%`,
      });
    }

    const skip = dto.skip || 0;
    const take = Math.min(dto.take || 20, 100); // Max 100

    query.orderBy('referral.createdAt', 'DESC').skip(skip).take(take);

    const [data, total] = await query.getManyAndCount();

    return { data, total, skip, take };
  }

  /**
   * Admin: Get audit logs for a referral
   */
  async getReferralAuditLogs(referralId: string): Promise<ReferralAuditLog[]> {
    return this.auditLogRepo.find({
      where: { referralId },
      relations: { admin: true },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Admin: Get all audit logs (with pagination)
   */
  async getAllAuditLogs(skip = 0, take = 20) {
    const [data, total] = await this.auditLogRepo.findAndCount({
      relations: { admin: true, referral: true },
      order: { createdAt: 'DESC' },
      skip,
      take: Math.min(take, 100),
    });

    return { data, total, skip, take };
  }
}
