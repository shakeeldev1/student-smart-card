import { attachMembershipPaymentStatus, WithPaymentStatus } from '../../common/payments/membership-payment-status';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { Individual } from './entities/individual.entity';
import { IndividualCard } from './entities/individual-card.entity';
import { AreaManager } from '../area/entities/area-manager.entity';
import { LINKABLE_FRANCHISE_LEVELS } from '../area/utils/linkable-franchise';

import { User } from '../users/entities/user.entity';
import { CreateIndividualApplicationDto } from './dto/create-individual-application.dto';
import { UpdateIndividualApplicationDto } from './dto/update-individual-application.dto';
import { AdminUpdateIndividualDto } from './dto/admin-update-individual.dto';
import { IndividualChangeRequestDto } from './dto/individual-change-request.dto';
import { UpdateCardAdminDto } from '../cards/dto/update-card-admin.dto';
import { UserRole } from '../users/enums/user-role.enum';
import { ActorRef, ProfileAuditService, holderOf } from '../profile-changes/profile-audit.service';
import {
  ProfileChangeRequestsService,
  asProfileRecord,
} from '../profile-changes/profile-change-requests.service';
import {
  HOLDER_DIRECT_FIELDS,
  asRecord,
  blockedChanges,
  diffFields,
  fieldLabel,
  pickDefined,
} from '../profile-changes/profile-changes.policy';
import { ApplicationStatus } from '../students/enums/application-status.enum';
import { CardStatus } from '../cards/enums/card-status.enum';
import { ConfigService } from '@nestjs/config';
import {
  CARD_VALIDITY_MONTHS_DEFAULT,
  cardExpiryFrom,
  consumeVerificationCode,
  issueVerificationCode,
} from '../cards/card-verification.util';
import {
  EMAIL_SERVICE,
  type ApplicationDecision,
  type EmailProvider,
} from '../email/interfaces/email-provider.interface';
import { notifySafely, resolveContactEmail } from '../email/notify.util';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { CardsService } from '../cards/cards.service';
import { GuardianBudgetService } from '../guardian-budget/guardian-budget.service';
import { Payment } from '../payments/entities/payment.entity';
import { PaymentStatus } from '../payments/enums/payment-status.enum';
import { CommissionService } from '../commission/commission.service';
import { IntegrationEventsService } from '../integration-events/integration-events.service';
import { CommissionChannel } from '../commission/enums/commission-channel.enum';
import type { Multer } from 'multer';

export interface IndividualFilters {
  status?: ApplicationStatus;
  search?: string;
}

function calculateAge(dateOfBirth: string): number {
  const dob = new Date(dateOfBirth);
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const monthDiff = now.getMonth() - dob.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < dob.getDate())) {
    age -= 1;
  }
  return age;
}

@Injectable()
export class IndividualsService {
  private readonly logger = new Logger(IndividualsService.name);

  constructor(
    @InjectRepository(Individual)
    private readonly individualsRepository: Repository<Individual>,
    @InjectRepository(Payment)
    private readonly paymentsRepository: Repository<Payment>,
    @InjectRepository(IndividualCard)
    private readonly cardsRepository: Repository<IndividualCard>,
    @InjectRepository(AreaManager)
    private readonly areaManagersRepository: Repository<AreaManager>,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailProvider,
    private readonly cloudinaryService: CloudinaryService,
    private readonly cardsService: CardsService,
    private readonly config: ConfigService,
    private readonly commissionService: CommissionService,
    private readonly guardianBudget: GuardianBudgetService,
    private readonly integrationEvents: IntegrationEventsService,
    private readonly profileAudit: ProfileAuditService,
    private readonly changeRequests: ProfileChangeRequestsService,
  ) {}

  async create(
    userId: string,
    dto: CreateIndividualApplicationDto,
  ): Promise<Individual> {
    const existingForUser = await this.individualsRepository.findOne({
      where: { userId },
    });
    if (existingForUser) {
      throw new ConflictException('You have already submitted an application');
    }

    if (calculateAge(dto.dateOfBirth) < 18) {
      throw new BadRequestException(
        'You must be at least 18 years old to apply as an individual',
      );
    }

    const existingCnic = await this.individualsRepository.findOne({
      where: { cnicNumber: dto.cnicNumber },
    });
    if (existingCnic) {
      throw new ConflictException(
        'An application with this CNIC already exists',
      );
    }

    if (
      !dto.consentEnrollment ||
      !dto.consentIdentityVerification ||
      !dto.consentTermsAccepted ||
      !dto.consentDeclarationAccepted
    ) {
      throw new BadRequestException('All consent confirmations are required');
    }

    // Resolve an optional referral code. It may be a franchise/district code
    // (SSC-…) — crediting that franchise — OR another individual's referral code
    // (IND-…) — crediting that individual + their district. Exactly one applies.
    let franchiseId: string | null = null;
    let referredByIndividualId: string | null = null;
    let rootFranchiseId: string | null = null;
    let memberReferrer: { type: 'student' | 'employee'; id: string; rootFranchiseId: string | null } | null = null;
    const code = dto.franchiseCode?.trim();
    if (code) {
      // Franchise codes are stored upper-case; schools and companies already match case-insensitively.
      const franchise = await this.areaManagersRepository.findOne({
        where: { franchiseCode: code.toUpperCase() },
      });
      if (franchise) {
        if (!LINKABLE_FRANCHISE_LEVELS.includes(franchise.level)) {
          throw new BadRequestException(
            'This franchise code cannot be used for an individual. Use a district or country franchise code, or a member referral code.',
          );
        }
        franchiseId = franchise.id;
        rootFranchiseId = franchise.id;
      } else {
        const referrer = await this.individualsRepository.findOne({
          where: { referralCode: code },
          select: { id: true },
        });
        if (referrer) {
          referredByIndividualId = referrer.id;
          rootFranchiseId = await this.commissionService.resolveRootFranchiseId(
            referrer.id,
          );
        } else {
          // May be a student's or employee's referral code (they can refer individuals).
          const member = await this.commissionService.findReferrerByMemberCode(code);
          if (!member) {
            throw new BadRequestException(
              'Invalid referral code. Please check it or leave it blank.',
            );
          }
          memberReferrer = member;
          rootFranchiseId = member.rootFranchiseId;
        }
      }
    }

    const individual = this.individualsRepository.create({
      userId,
      franchiseId,
      referredByIndividualId,
      rootFranchiseId,
      fullName: dto.fullName,
      fatherName: dto.fatherName ?? null,
      dateOfBirth: dto.dateOfBirth,
      gender: dto.gender,
      bloodGroup: dto.bloodGroup,
      cnicNumber: dto.cnicNumber,
      contactNumber: dto.contactNumber ?? null,
      email: dto.email ?? null,
      address: dto.address ?? null,
      city: dto.city ?? null,
      province: dto.province ?? null,
      region: dto.region ?? null,
      district: dto.district ?? null,
      tehsil: dto.tehsil ?? null,
      planOptIn: dto.planOptIn !== false,
      productVariant:
        dto.planOptIn === false ? null : (dto.productVariant ?? null),
      guardianCnic: dto.guardianCnic,
      nomineeName: dto.nomineeName,
      nomineeRelationship: dto.nomineeRelationship,
      nomineeCnic: dto.nomineeCnic,
      nomineeMobile: dto.nomineeMobile,
      nomineeEmail: dto.nomineeEmail ?? null,
      nomineeAddress: dto.nomineeAddress ?? null,
      nomineeCity: dto.nomineeCity ?? null,
      consentEnrollment: dto.consentEnrollment,
      consentIdentityVerification: dto.consentIdentityVerification,
      consentTermsAccepted: dto.consentTermsAccepted,
      consentDeclarationAccepted: dto.consentDeclarationAccepted,
    });

    const saved =
      dto.planOptIn === false
        ? await this.individualsRepository.save(individual)
        : await this.guardianBudget.withinBudget(
            dto.guardianCnic,
            dto.productVariant as number,
            null,
            (manager) => manager.save(individual),
          );

    // A student or employee referred this individual: record who, for the referral share.
    if (memberReferrer) {
      await this.commissionService.recordPersonReferral(
        'individual',
        saved.id,
        memberReferrer.type,
        memberReferrer.id,
        memberReferrer.rootFranchiseId,
      );
    }
    return saved;
  }

  /**
   * Holder's own photo. Before the card is active it is used straight away; once it is
   * active the new photo waits for admin approval.
   */
  async uploadMyPhoto(
    userId: string,
    file: Multer.File,
  ): Promise<{ photoUrl: string | null; pendingApproval: boolean }> {
    const individual = await this.individualsRepository.findOne({
      where: { userId },
      relations: { card: true },
    });
    if (!individual) {
      throw new NotFoundException('No application found for this account');
    }
    const actor: ActorRef = { userId, role: UserRole.INDIVIDUAL };
    if (individual.card?.status === CardStatus.ACTIVE) {
      await this.changeRequests.submitPhoto({
        entityType: 'individual',
        entity: asProfileRecord(individual),
        actor: { userId, role: UserRole.INDIVIDUAL },
        file,
      });
      return { photoUrl: individual.photoUrl, pendingApproval: true };
    }
    const { photoUrl } = await this.replacePhoto(individual, file, actor);
    return { photoUrl, pendingApproval: false };
  }

  /** Admin only: replace an individual's photo (e.g. for the card). */
  async uploadPhotoAdmin(
    actor: ActorRef,
    id: string,
    file: Multer.File,
  ): Promise<{ photoUrl: string }> {
    const individual = await this.findByIdOrThrow(id);
    return this.replacePhoto(individual, file, actor);
  }

  /** Stores a new photo, removes the old one, and records the change. */
  private async replacePhoto(
    individual: Individual,
    file: Multer.File,
    actor: ActorRef,
  ): Promise<{ photoUrl: string }> {
    const previousPhoto = individual.photoUrl;
    const uploaded = await this.cloudinaryService.uploadBuffer(
      file.buffer,
      'student-smart-card/applicant-photos',
      file.originalname,
    );

    const previousPublicId = individual.photoPublicId;
    individual.photoUrl = uploaded.url;
    individual.photoPublicId = uploaded.publicId;
    await this.individualsRepository.save(individual);

    if (previousPublicId) {
      await this.cloudinaryService.destroy(previousPublicId);
    }

    const changes = diffFields({ photoUrl: previousPhoto }, { photoUrl: uploaded.url }, ['photoUrl']);
    await this.profileAudit.record({
      entityType: 'individual',
      entityId: individual.id,
      actor,
      action: 'photo_changed',
      changes,
    });
    if (actor.role !== UserRole.INDIVIDUAL) {
      await this.profileAudit.notifyHolderOfChanges(holderOf(individual), changes, actor);
    }
    return { photoUrl: uploaded.url };
  }

  async findMine(userId: string): Promise<Individual> {
    const individual = await this.individualsRepository.findOne({
      where: { userId },
      relations: { card: true },
    });
    if (!individual) {
      throw new NotFoundException('No application found for this account');
    }
    // Attach the referring franchise's code (if any) so it can appear on the card.
    if (individual.franchiseId) {
      const franchise = await this.areaManagersRepository.findOne({
        where: { id: individual.franchiseId },
        select: { id: true, franchiseCode: true },
      });
      individual.franchiseCode = franchise?.franchiseCode ?? null;
    }
    // Fall back to the account profile photo when no application photo was
    // uploaded, so the card shows whichever photo the holder set. Fetch only
    // the one column (never the whole user) to avoid leaking credentials.
    if (!individual.photoUrl && individual.userId) {
      const owner = await this.individualsRepository.manager
        .getRepository(User)
        .findOne({
          where: { id: individual.userId },
          select: { id: true, profilePhotoUrl: true },
        });
      if (owner?.profilePhotoUrl) individual.photoUrl = owner.profilePhotoUrl;
    }
    return individual;
  }

  // ---- Individual referral programme ----

  /** Generate a unique IND-XXXXXX referral code, persisting it if absent. */
  private async ensureReferralCode(individual: Individual): Promise<string> {
    if (individual.referralCode) return individual.referralCode;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const code = `IND-${randomBytes(4).toString('hex').toUpperCase()}`;
      const clash = await this.individualsRepository.findOne({
        where: { referralCode: code },
        select: { id: true },
      });
      if (!clash) {
        individual.referralCode = code;
        await this.individualsRepository.update(individual.id, {
          referralCode: code,
        });
        return code;
      }
    }
    throw new ConflictException(
      'Could not allocate a referral code. Try again.',
    );
  }

  /** Referral dashboard for an individual: code, link, earnings, payout history. */
  async getMyReferral(userId: string) {
    const individual = await this.individualsRepository.findOne({
      where: { userId },
    });
    if (!individual) {
      throw new NotFoundException('No application found for this account');
    }
    const code = await this.ensureReferralCode(individual);
    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';

    const [summary, totalReferred, payouts, payoutRequests] = await Promise.all(
      [
        this.commissionService.getIndividualReferralSummary(individual.id),
        this.individualsRepository.count({
          where: { referredByIndividualId: individual.id },
        }),
        this.commissionService.listPayouts(
          CommissionChannel.REFERRAL_INDIVIDUAL,
          individual.id,
        ),
        this.commissionService.listPayoutRequests(
          CommissionChannel.REFERRAL_INDIVIDUAL,
          individual.id,
        ),
      ],
    );

    return {
      code,
      referralLink: `${frontendUrl}/register/individual?ref=${encodeURIComponent(code)}`,
      totalReferred,
      confirmedReferrals: summary.confirmedCount,
      earned: summary.earned,
      paid: summary.paid,
      outstanding: summary.outstanding,
      payouts,
      payoutRequests,
    };
  }

  async requestReferralPayout(
    userId: string,
    amount: number,
    details: {
      bankName: string;
      accountNumber: string;
      accountHolderName: string;
    },
  ) {
    const individual = await this.individualsRepository.findOne({
      where: { userId },
      select: { id: true },
    });
    if (!individual) {
      throw new NotFoundException('No application found for this account');
    }
    return this.commissionService.requestPayout(
      CommissionChannel.REFERRAL_INDIVIDUAL,
      individual.id,
      amount,
      details,
    );
  }

  async confirmReferralPayout(userId: string, requestId: string) {
    const individual = await this.individualsRepository.findOne({
      where: { userId },
      select: { id: true },
    });
    if (!individual) {
      throw new NotFoundException('No application found for this account');
    }
    return this.commissionService.confirmPayoutRequest(
      requestId,
      individual.id,
    );
  }

  async updateMine(
    userId: string,
    dto: UpdateIndividualApplicationDto,
  ): Promise<Individual> {
    // Load the raw entity directly (not via findMine) so the photo fallback
    // applied for display is never persisted back onto the record.
    const individual = await this.individualsRepository.findOne({
      where: { userId },
      relations: { card: true },
    });
    if (!individual) {
      throw new NotFoundException('No application found for this account');
    }
    if (
      individual.status !== ApplicationStatus.PENDING &&
      individual.status !== ApplicationStatus.CHANGES_REQUESTED
    ) {
      return this.updateApprovedContactDetails(individual, dto, userId);
    }
    if (individual.planOptIn === false && dto.productVariant != null) {
      throw new BadRequestException(
        'Membership-only registrations cannot be given a plan here. Use the plan upgrade request.',
      );
    }
    const originalVariant = individual.productVariant;
    const originalGuardianCnic = individual.guardianCnic;
    Object.assign(individual, dto);

    if (individual.status === ApplicationStatus.CHANGES_REQUESTED) {
      individual.status = ApplicationStatus.PENDING;
      individual.reviewNote = null;
    }

    const variantChanged = individual.productVariant !== originalVariant;
    const guardianChanged = individual.guardianCnic !== originalGuardianCnic;
    if (variantChanged && !individual.guardianCnic) {
      throw new BadRequestException(
        'Enter the guardian CNIC before changing the plan variant',
      );
    }
    if (
      individual.planOptIn !== false &&
      (variantChanged || guardianChanged) &&
      individual.guardianCnic &&
      individual.productVariant
    ) {
      return this.guardianBudget.withinBudget(
        individual.guardianCnic,
        individual.productVariant,
        individual.id,
        (manager) => manager.save(individual),
      );
    }
    return this.individualsRepository.save(individual);
  }

  /**
   * Admin only: correct personal, contact, location or nominee details. Only the
   * fields sent are changed. Plan and guardian fields are not accepted here.
   */
  async updateAdmin(
    actor: ActorRef,
    id: string,
    dto: AdminUpdateIndividualDto,
  ): Promise<Individual> {
    const individual = await this.findByIdOrThrow(id);
    const before = { ...asRecord(individual) };
    const keys = Object.keys(dto);
    Object.assign(individual, pickDefined(asRecord(dto), keys));
    const saved = await this.individualsRepository.save(individual);

    const changes = diffFields(before, asRecord(saved), keys);
    if (Object.keys(changes).length > 0) {
      await this.profileAudit.record({
        entityType: 'individual',
        entityId: saved.id,
        actor,
        action: 'updated',
        changes,
      });
      await this.profileAudit.notifyHolderOfChanges(holderOf(saved), changes, actor);
    }
    return saved;
  }

  /** Admin only: correct the individual's smart card. The change is logged and the holder emailed. */
  async updateCardAsAdmin(
    actor: ActorRef,
    id: string,
    dto: UpdateCardAdminDto,
  ): Promise<IndividualCard> {
    const individual = await this.findByIdOrThrow(id);
    const { card, changes } = await this.cardsService.updateIndividualCardAsAdmin(id, dto);
    if (Object.keys(changes).length > 0) {
      await this.profileAudit.record({
        entityType: 'individual',
        entityId: id,
        actor,
        action: 'card_changed',
        changes,
      });
      await this.profileAudit.notifyHolderOfChanges(holderOf(individual), changes, actor);
    }
    return card;
  }

  /**
   * Holder with an approved application: contact details apply straight away and are
   * logged. Any other change is refused here and must go through a change request.
   */
  private async updateApprovedContactDetails(
    individual: Individual,
    dto: UpdateIndividualApplicationDto,
    userId: string,
  ): Promise<Individual> {
    const blocked = blockedChanges(
      asRecord(individual),
      asRecord(dto),
      HOLDER_DIRECT_FIELDS.individual,
    );
    if (blocked.length > 0) {
      throw new BadRequestException(
        `These details need an admin-approved change request: ${blocked.map(fieldLabel).join(', ')}`,
      );
    }
    const before = { ...asRecord(individual) };
    Object.assign(individual, pickDefined(asRecord(dto), HOLDER_DIRECT_FIELDS.individual));
    const saved = await this.individualsRepository.save(individual);

    const changes = diffFields(before, asRecord(saved), HOLDER_DIRECT_FIELDS.individual);
    if (Object.keys(changes).length > 0) {
      await this.profileAudit.record({
        entityType: 'individual',
        entityId: saved.id,
        actor: { userId, role: UserRole.INDIVIDUAL },
        action: 'updated',
        changes,
      });
    }
    return saved;
  }

  /**
   * Holder asks to change name, father's name, date of birth, gender, blood group,
   * location or nominee details. An admin approves before anything changes.
   */
  async requestMyChanges(userId: string, dto: IndividualChangeRequestDto) {
    const individual = await this.individualsRepository.findOne({
      where: { userId },
    });
    if (!individual) {
      throw new NotFoundException('No application found for this account');
    }
    const { holderNote, ...fields } = dto;
    return this.changeRequests.submitFields({
      entityType: 'individual',
      entity: asProfileRecord(individual),
      actor: { userId, role: UserRole.INDIVIDUAL },
      fields: asRecord(fields),
      holderNote: holderNote?.trim() || null,
    });
  }

  /** The individual's own change requests and their outcome. */
  async listMyChangeRequests(userId: string) {
    const individual = await this.findMine(userId);
    return this.changeRequests.listOwn('individual', individual.id);
  }

  async findAllAdmin(
    filters: IndividualFilters = {},
  ): Promise<WithPaymentStatus<Individual>[]> {
    const qb = this.individualsRepository
      .createQueryBuilder('individual')
      .leftJoinAndSelect('individual.card', 'card')
      .leftJoinAndSelect('individual.user', 'user');

    if (filters.status) {
      qb.andWhere('individual.status = :status', { status: filters.status });
    }

    if (filters.search) {
      qb.andWhere(
        '(individual.fullName ILIKE :search OR individual.cnicNumber ILIKE :search OR individual.contactNumber ILIKE :search)',
        { search: `%${filters.search}%` },
      );
    }

    qb.orderBy('individual.createdAt', 'DESC');
    const rows = await qb.getMany();

    // Resolve each referring franchise's code (transient) so admin-printed cards
    // can show the REF code, same as the holder's own card does.
    const franchiseIds = [
      ...new Set(
        rows
          .map((r) => r.franchiseId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (franchiseIds.length) {
      const franchises = await this.areaManagersRepository.find({
        where: { id: In(franchiseIds) },
        select: { id: true, franchiseCode: true },
      });
      const codeById = new Map(franchises.map((f) => [f.id, f.franchiseCode]));
      for (const i of rows) {
        if (i.franchiseId)
          i.franchiseCode = codeById.get(i.franchiseId) ?? null;
      }
    }

    for (const i of rows) {
      // Show the account profile photo when no application photo exists.
      if (!i.photoUrl && i.user?.profilePhotoUrl) {
        i.photoUrl = i.user.profilePhotoUrl;
      }
      // Never ship the password hash to the admin UI.
      if (i.user) delete (i.user as { passwordHash?: string }).passwordHash;
    }
    await this.guardianBudget.annotateOrder(rows);
    return attachMembershipPaymentStatus(this.paymentsRepository, 'individualId', rows);
  }

  /**
   * Full record for the admin detail page: the card, the referring franchise's
   * code and the referring individual (if any). The linked account is not loaded,
   * so no login data reaches the admin UI.
   */
  async findOneAdmin(id: string): Promise<
    Individual & {
      referredBy: {
        id: string;
        fullName: string;
        referralCode: string | null;
      } | null;
    }
  > {
    const individual = await this.findByIdOrThrow(id);

    if (individual.franchiseId) {
      const franchise = await this.areaManagersRepository.findOne({
        where: { id: individual.franchiseId },
        select: { id: true, franchiseCode: true },
      });
      individual.franchiseCode = franchise?.franchiseCode ?? null;
    }

    // Same photo fallback as the list: the account photo when no application photo exists.
    if (!individual.photoUrl && individual.userId) {
      const owner = await this.individualsRepository.manager
        .getRepository(User)
        .findOne({
          where: { id: individual.userId },
          select: { id: true, profilePhotoUrl: true },
        });
      if (owner?.profilePhotoUrl) individual.photoUrl = owner.profilePhotoUrl;
    }

    const referrer = individual.referredByIndividualId
      ? await this.individualsRepository.findOne({
          where: { id: individual.referredByIndividualId },
          select: { id: true, fullName: true, referralCode: true },
        })
      : null;

    return {
      ...individual,
      referredBy: referrer
        ? {
            id: referrer.id,
            fullName: referrer.fullName,
            referralCode: referrer.referralCode,
          }
        : null,
    };
  }

  /**
   * Admin only: move an individual to a franchise, or clear it with null. The franchise also becomes the
   * chain root, so the individual's own commission and the commission of people they refer follow it.
   */
  async assignFranchise(id: string, franchiseId: string | null): Promise<Individual> {
    const individual = await this.findByIdOrThrow(id);
    if (franchiseId) {
      const franchise = await this.areaManagersRepository.findOne({
        where: { id: franchiseId },
        select: { id: true, level: true },
      });
      if (!franchise) {
        throw new BadRequestException('franchiseId must be an existing franchise');
      }
      if (!LINKABLE_FRANCHISE_LEVELS.includes(franchise.level)) {
        throw new BadRequestException('Individuals can only be assigned to a district or country franchise');
      }
    }
    individual.franchiseId = franchiseId;
    individual.rootFranchiseId = franchiseId;
    return this.individualsRepository.save(individual);
  }

  private async findByIdOrThrow(id: string): Promise<Individual> {
    const individual = await this.individualsRepository.findOne({
      where: { id },
      relations: { card: true },
    });
    if (!individual) {
      throw new NotFoundException('Individual application not found');
    }
    return individual;
  }

  async approve(operatorId: string, id: string): Promise<Individual> {
    const individual = await this.findByIdOrThrow(id);
    // Every registration is approved only after its fee is confirmed: the plan fee, or the
    // membership fee for a registration without a plan.
    const payment = await this.paymentsRepository.findOne({
      where: { individualId: id },
    });
    if (payment?.status !== PaymentStatus.CONFIRMED) {
      throw new BadRequestException(
        'Payment must be confirmed before this application can be approved.',
      );
    }
    individual.status = ApplicationStatus.APPROVED;
    individual.reviewedByUserId = operatorId;
    individual.reviewedAt = new Date();
    individual.reviewNote = null;
    await this.individualsRepository.save(individual);
    // Approval issues the certificate and (pending-verification) card right
    // away, matching the student flow — no approved holder without a card.
    const approved = await this.issueCertificate(individual.id);
    await this.notifyDecision(approved, 'approved', null);
    return approved;
  }

  async reject(
    operatorId: string,
    id: string,
    reason?: string,
  ): Promise<Individual> {
    const individual = await this.findByIdOrThrow(id);
    individual.status = ApplicationStatus.REJECTED;
    individual.reviewedByUserId = operatorId;
    individual.reviewedAt = new Date();
    individual.reviewNote = reason ?? null;
    // A rejected holder must not keep a usable card.
    if (individual.card && individual.card.status !== CardStatus.SUSPENDED) {
      const previousStatus = individual.card.status;
      individual.card.status = CardStatus.SUSPENDED;
      individual.card.verificationCode = null;
      individual.card.verificationCodeExpiresAt = null;
      await this.cardsRepository.save(individual.card);
      await this.integrationEvents.notifyStatusChange({
        holderType: 'individual',
        cardNumber: individual.card.cardNumber,
        previousStatus,
        status: CardStatus.SUSPENDED,
        expiresAt: individual.card.expiresAt,
      });
    }
    const saved = await this.individualsRepository.save(individual);
    await this.notifyDecision(saved, 'rejected', saved.reviewNote);
    return saved;
  }

  async requestChanges(
    operatorId: string,
    id: string,
    reason: string,
  ): Promise<Individual> {
    const individual = await this.findByIdOrThrow(id);
    individual.status = ApplicationStatus.CHANGES_REQUESTED;
    individual.reviewedByUserId = operatorId;
    individual.reviewedAt = new Date();
    individual.reviewNote = reason;
    const saved = await this.individualsRepository.save(individual);
    await this.notifyDecision(saved, 'changes_requested', saved.reviewNote);
    return saved;
  }

  /** Tells the applicant the outcome of a review. A failed send never fails the review. */
  private async notifyDecision(
    individual: Individual,
    decision: ApplicationDecision,
    reason: string | null,
  ): Promise<void> {
    await notifySafely(this.logger, 'Application decision', async () => {
      const to = await resolveContactEmail(
        this.individualsRepository.manager,
        individual.email,
        individual.userId,
      );
      if (!to) return;
      await this.emailService.sendApplicationDecisionEmail(to, {
        name: individual.fullName,
        applicationLabel: 'Smart Card application',
        decision,
        reason,
      });
    });
  }

  async issueCertificate(id: string): Promise<Individual> {
    const individual = await this.findByIdOrThrow(id);
    if (individual.status !== ApplicationStatus.APPROVED) {
      throw new BadRequestException(
        'Only approved applications can receive a certificate',
      );
    }

    if (!individual.certificateIssued) {
      individual.certificateIssued = true;
      individual.certificateNumber = `IND-CERT-${randomBytes(4).toString('hex').toUpperCase()}`;
      individual.certificateIssuedAt = new Date();
    }
    const saved = await this.individualsRepository.save(individual);

    const existingCard = await this.cardsRepository.findOne({
      where: { individualId: saved.id },
    });
    if (existingCard) {
      saved.card = existingCard;
      return saved;
    }

    const issuedAt = new Date();
    // Bank-style 16-digit number (7727 + province + district + 8 random),
    // unique across both student and individual cards — same scheme as students.
    const cardNumber = await this.cardsService.generateCardNumber(
      saved.province,
      saved.district,
    );
    const card = this.cardsRepository.create({
      individualId: saved.id,
      cardNumber,
      status: CardStatus.PENDING_VERIFICATION,
      issuedAt,
      expiresAt: cardExpiryFrom(
        issuedAt,
        Number(this.config.get('CARD_VALIDITY_MONTHS')) ||
          CARD_VALIDITY_MONTHS_DEFAULT,
      ),
    });
    saved.card = await this.cardsRepository.save(card);
    return saved;
  }

  async sendCardVerificationEmail(
    userId: string,
  ): Promise<{ message: string }> {
    const individual = await this.individualsRepository.findOne({
      where: { userId },
      relations: { card: true, user: true },
    });
    if (!individual) {
      throw new NotFoundException('No application found for this account');
    }
    if (!individual.card) {
      throw new BadRequestException('No card has been issued yet');
    }
    // Fall back to the self-registered account's login email.
    const email = individual.email ?? individual.user?.email ?? null;
    if (!email) {
      throw new BadRequestException(
        'An email address is required before card verification can be sent',
      );
    }

    const card = individual.card;
    const code = issueVerificationCode(card);
    await this.cardsRepository.save(card);

    await this.emailService.sendCardVerificationEmail(
      email,
      individual.fullName,
      card.cardNumber,
      code,
    );

    return { message: 'Verification email sent successfully' };
  }

  async verifyCard(userId: string, code: string): Promise<{ valid: boolean }> {
    const individual = await this.findMine(userId);
    const card = individual.card;

    if (!card || typeof code !== 'string') {
      return { valid: false };
    }

    const previousStatus = card.status;
    const valid = consumeVerificationCode(card, code);
    // Persist either way: failed attempts are counted.
    await this.cardsRepository.save(card);
    await this.integrationEvents.notifyStatusChange({
      holderType: 'individual',
      cardNumber: card.cardNumber,
      previousStatus,
      status: card.status,
      expiresAt: card.expiresAt,
    });
    return { valid };
  }
}
