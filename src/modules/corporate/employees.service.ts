import { attachMembershipPaymentStatus, WithPaymentStatus } from '../../common/payments/membership-payment-status';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { CommissionService } from '../commission/commission.service';
import { CommissionChannel } from '../commission/enums/commission-channel.enum';
import { In, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { Employee } from './entities/employee.entity';
import { EmployeeCard } from './entities/employee-card.entity';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { EmployeeChangeRequestDto } from './dto/employee-change-request.dto';
import { CompaniesService } from './companies.service';
import { CardsService } from '../cards/cards.service';
import { UpdateCardAdminDto } from '../cards/dto/update-card-admin.dto';
import { PaymentsService } from '../payments/payments.service';
import { UsersService } from '../users/users.service';
import { User } from '../users/entities/user.entity';
import { Payment } from '../payments/entities/payment.entity';
import { PaymentStatus } from '../payments/enums/payment-status.enum';
import { ApplicationStatus } from '../students/enums/application-status.enum';
import { CardStatus } from '../cards/enums/card-status.enum';
import {
  consumeVerificationCode,
  issueVerificationCode,
} from '../cards/card-verification.util';
import { InstitutionApprovalStatus } from '../institutions/enums/institution-approval-status.enum';
import { UserRole } from '../users/enums/user-role.enum';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import {
  EMAIL_SERVICE,
  type ApplicationDecision,
  type EmailProvider,
} from '../email/interfaces/email-provider.interface';
import { notifySafely, resolveContactEmail } from '../email/notify.util';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { GuardianBudgetService } from '../guardian-budget/guardian-budget.service';
import { IntegrationEventsService } from '../integration-events/integration-events.service';
import { parseDateRange } from '../../common/utils/date-range.util';
import { ActorRef, ProfileAuditService, holderOf } from '../profile-changes/profile-audit.service';
import {
  ProfileChangeRequestsService,
  asProfileRecord,
} from '../profile-changes/profile-change-requests.service';
import {
  HOLDER_DIRECT_FIELDS,
  asRecord,
  diffFields,
  pickDefined,
} from '../profile-changes/profile-changes.policy';
import type { Multer } from 'multer';

export interface EmployeeFilters {
  status?: ApplicationStatus;
  certificateStatus?: 'issued' | 'not_issued';
  search?: string;
  companyId?: string;
  startDate?: string;
  endDate?: string;
}

export interface EfuEmployeeQuery {
  page?: string;
  limit?: string;
  search?: string;
  status?: string;
  gender?: string;
  paymentStatus?: PaymentStatus;
  startDate?: string;
  endDate?: string;
}

export interface PaymentSummary {
  id: string;
  status: PaymentStatus;
  amount: number;
  productVariant: number | null;
  reference: string | null;
  proofImageUrl: string | null;
  rejectionReason: string | null;
  reviewedAt: Date | null;
}

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 15;

@Injectable()
export class EmployeesService {
  private readonly logger = new Logger(EmployeesService.name);

  constructor(
    @InjectRepository(Employee)
    private readonly employeesRepository: Repository<Employee>,
    @InjectRepository(EmployeeCard)
    private readonly cardsRepository: Repository<EmployeeCard>,
    @InjectRepository(Payment)
    private readonly paymentsRepository: Repository<Payment>,
    private readonly companiesService: CompaniesService,
    private readonly cardsService: CardsService,
    private readonly paymentsService: PaymentsService,
    private readonly usersService: UsersService,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailProvider,
    private readonly cloudinaryService: CloudinaryService,
    private readonly config: ConfigService,
    private readonly guardianBudget: GuardianBudgetService,
    private readonly integrationEvents: IntegrationEventsService,
    private readonly profileAudit: ProfileAuditService,
    private readonly changeRequests: ProfileChangeRequestsService,
    private readonly commissionService: CommissionService,
  ) {}

  async create(
    currentUser: JwtPayload,
    dto: CreateEmployeeDto,
  ): Promise<Employee> {
    if (currentUser.role !== UserRole.CORPORATE) {
      throw new ForbiddenException('Only a company can enroll employees');
    }

    const company = await this.companiesService.findByOwnerUserId(
      currentUser.sub,
    );
    if (!company) {
      throw new ForbiddenException('No company found for this account');
    }
    if (company.approvalStatus !== InstitutionApprovalStatus.APPROVED) {
      throw new ForbiddenException(
        'Your company is pending approval. You can enroll employees once it has been approved.',
      );
    }

    const existing = await this.employeesRepository.findOne({
      where: { cnicNumber: dto.cnicNumber },
    });
    if (existing) {
      throw new ConflictException('An employee with this CNIC already exists');
    }

    // Catch an email clash now (at enrollment) rather than later at password setup.
    if (dto.email) {
      const emailOwner = await this.usersService.findByEmail(dto.email);
      if (emailOwner) {
        throw new ConflictException(
          'A user with this email already exists. Please use a different email.',
        );
      }
    }

    const employee = this.employeesRepository.create({
      fullName: dto.fullName,
      fatherOrHusbandName: dto.fatherOrHusbandName,
      cnicNumber: dto.cnicNumber,
      dateOfBirth: dto.dateOfBirth,
      gender: dto.gender,
      bloodGroup: dto.bloodGroup,
      employeeCode: dto.employeeCode ?? null,
      department: dto.department ?? null,
      designation: dto.designation ?? null,
      joiningDate: dto.joiningDate ?? null,
      branchLocation: dto.branchLocation ?? null,
      province: dto.province ?? null,
      region: dto.region ?? null,
      district: dto.district ?? null,
      tehsil: dto.tehsil ?? null,
      contactNumber: dto.contactNumber ?? null,
      email: dto.email,
      planOptIn: dto.planOptIn !== false,
      productVariant:
        dto.planOptIn === false ? null : (dto.productVariant ?? null),
      guardianCnic: dto.guardianCnic,
      nomineeName: dto.nomineeName,
      nomineeRelationship: dto.nomineeRelationship,
      nomineeCnic: dto.nomineeCnic ?? null,
      nomineeDateOfBirth: dto.nomineeDateOfBirth ?? null,
      nomineeMobile: dto.nomineeMobile ?? null,
      companyId: company.id,
      registeredByUserId: currentUser.sub,
      publicToken: randomBytes(24).toString('hex'),
    });
    const saved =
      dto.planOptIn === false
        ? await this.employeesRepository.save(employee)
        : await this.guardianBudget.withinBudget(
            dto.guardianCnic,
            dto.productVariant as number,
            null,
            (manager) => manager.save(employee),
          );

    if (saved.email) {
      await this.sendSetupEmail(saved);
    }
    return saved;
  }

  async resendSetupEmail(
    currentUser: JwtPayload,
    id: string,
  ): Promise<{ message: string }> {
    const employee = await this.findOneForUser(currentUser, id);
    if (!employee.email) {
      throw new BadRequestException(
        'Add an email address before sending the link',
      );
    }
    await this.sendSetupEmail(employee);
    // Existing account → the same link acts as a password reset.
    const action = employee.userId ? 'Password reset link' : 'Setup link';
    return { message: `${action} sent to ${employee.email}` };
  }

  private async sendSetupEmail(employee: Employee): Promise<void> {
    const setupToken = randomBytes(32).toString('hex');
    employee.setupToken = setupToken;
    employee.setupTokenExpiresAt = new Date(
      Date.now() + 7 * 24 * 60 * 60 * 1000,
    );
    await this.employeesRepository.save(employee);

    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    const setupLink = `${frontendUrl}/employee-setup?token=${setupToken}`;
    await this.emailService.sendStudentSetupEmail(
      employee.email!,
      employee.fullName,
      setupLink,
    );
  }

  async findAllForUser(
    currentUser: JwtPayload,
    filters: EmployeeFilters = {},
  ): Promise<WithPaymentStatus<Employee>[]> {
    const qb = this.employeesRepository
      .createQueryBuilder('employee')
      .leftJoinAndSelect('employee.card', 'card')
      .leftJoinAndSelect('employee.company', 'company')
      // Only the account photo column (no other user fields) for the fallback.
      .leftJoin('employee.user', 'user')
      .addSelect('user.profilePhotoUrl');

    if (currentUser.role === UserRole.CORPORATE) {
      const company = await this.companiesService.findByOwnerUserId(
        currentUser.sub,
      );
      if (!company) return [];
      qb.andWhere('employee.companyId = :companyId', { companyId: company.id });
    } else if (filters.companyId) {
      // Any non-corporate viewer (admin, EFU, operator, super-admin) that passes
      // a companyId must have the list scoped to it.
      qb.andWhere('employee.companyId = :companyId', {
        companyId: filters.companyId,
      });
    }

    const { from, to } = parseDateRange(filters.startDate, filters.endDate);
    if (from)
      qb.andWhere('employee.createdAt >= :fromDate', { fromDate: from });
    if (to) qb.andWhere('employee.createdAt <= :toDate', { toDate: to });

    if (filters.status) {
      qb.andWhere('employee.status = :status', { status: filters.status });
    }
    if (filters.certificateStatus === 'issued') {
      qb.andWhere('employee.certificateIssued = true');
    } else if (filters.certificateStatus === 'not_issued') {
      qb.andWhere('employee.certificateIssued = false');
    }
    if (filters.search) {
      qb.andWhere(
        '(employee.fullName ILIKE :search OR employee.cnicNumber ILIKE :search OR employee.employeeCode ILIKE :search)',
        { search: `%${filters.search}%` },
      );
    }

    qb.orderBy('employee.createdAt', 'DESC');
    const rows = await qb.getMany();
    for (const e of rows) {
      if (!e.photoUrl && e.user?.profilePhotoUrl) {
        e.photoUrl = e.user.profilePhotoUrl;
      }
    }
    if (currentUser.role !== UserRole.CORPORATE) {
      await this.guardianBudget.annotateOrder(rows);
    }
    return attachMembershipPaymentStatus(this.paymentsRepository, 'employeeId', rows);
  }

  async uploadPhoto(
    currentUser: JwtPayload,
    id: string,
    file: Multer.File,
  ): Promise<{ photoUrl: string }> {
    const employee = await this.findOneForUser(currentUser, id);
    const actor: ActorRef = { userId: currentUser.sub, role: currentUser.role };
    return this.replacePhoto(employee, file, actor);
  }

  /** Employee self-service: contact details apply straight away and are logged. */
  async updateOwnProfile(userId: string, dto: UpdateEmployeeDto): Promise<Employee> {
    const employee = await this.findByUserId(userId);
    if (dto.email && dto.email !== employee.email) {
      const emailOwner = await this.usersService.findByEmail(dto.email);
      if (emailOwner && emailOwner.id !== employee.userId) {
        throw new ConflictException(
          'A user with this email already exists. Please use a different email.',
        );
      }
    }
    const before = { ...asRecord(employee) };
    const direct = pickDefined(asRecord(dto), HOLDER_DIRECT_FIELDS.employee);
    Object.assign(employee, direct);
    const saved = await this.employeesRepository.save(employee);

    const changes = diffFields(before, asRecord(saved), Object.keys(direct));
    if (Object.keys(changes).length > 0) {
      await this.profileAudit.record({
        entityType: 'employee',
        entityId: saved.id,
        actor: { userId, role: UserRole.EMPLOYEE },
        action: 'updated',
        changes,
      });
    }
    return saved;
  }

  /**
   * Employee asks to change name, father's or husband's name, date of birth, gender,
   * blood group, CNIC, location or nominee details. An admin approves first.
   */
  async requestOwnChanges(userId: string, dto: EmployeeChangeRequestDto) {
    const employee = await this.findByUserId(userId);
    const { holderNote, ...fields } = dto;
    return this.changeRequests.submitFields({
      entityType: 'employee',
      entity: asProfileRecord(employee),
      actor: { userId, role: UserRole.EMPLOYEE },
      fields: asRecord(fields),
      holderNote: holderNote?.trim() || null,
    });
  }

  /** The employee's own change requests and their outcome. */
  async listMyChangeRequests(userId: string) {
    const employee = await this.findByUserId(userId);
    return this.changeRequests.listOwn('employee', employee.id);
  }

  /**
   * Employee's own photo. Before the card is active it is used straight away; once it is
   * active the new photo waits for admin approval.
   */
  async uploadOwnPhoto(
    userId: string,
    file: Multer.File,
  ): Promise<{ photoUrl: string | null; pendingApproval: boolean }> {
    const employee = await this.findByUserId(userId);
    if (employee.card?.status === CardStatus.ACTIVE) {
      await this.changeRequests.submitPhoto({
        entityType: 'employee',
        entity: asProfileRecord(employee),
        actor: { userId, role: UserRole.EMPLOYEE },
        file,
      });
      return { photoUrl: employee.photoUrl, pendingApproval: true };
    }
    const { photoUrl } = await this.replacePhoto(employee, file, {
      userId,
      role: UserRole.EMPLOYEE,
    });
    return { photoUrl, pendingApproval: false };
  }

  /** Stores a new photo, removes the old one, and records the change. */
  private async replacePhoto(
    employee: Employee,
    file: Multer.File,
    actor: ActorRef,
  ): Promise<{ photoUrl: string }> {
    const previousPhoto = employee.photoUrl;
    const uploaded = await this.cloudinaryService.uploadBuffer(
      file.buffer,
      'student-smart-card/applicant-photos',
      file.originalname,
    );
    const previousPublicId = employee.photoPublicId;
    employee.photoUrl = uploaded.url;
    employee.photoPublicId = uploaded.publicId;
    await this.employeesRepository.save(employee);
    if (previousPublicId) {
      await this.cloudinaryService.destroy(previousPublicId);
    }

    const changes = diffFields({ photoUrl: previousPhoto }, { photoUrl: uploaded.url }, ['photoUrl']);
    await this.profileAudit.record({
      entityType: 'employee',
      entityId: employee.id,
      actor,
      action: 'photo_changed',
      changes,
    });
    if (actor.role !== UserRole.EMPLOYEE) {
      await this.profileAudit.notifyHolderOfChanges(holderOf(employee), changes, actor);
    }
    return { photoUrl: uploaded.url };
  }

  async findOneForUser(currentUser: JwtPayload, id: string): Promise<Employee> {
    const employee = await this.findByIdOrThrow(id);
    await this.assertOwnership(currentUser, employee);
    return employee;
  }

  async findByUserId(userId: string): Promise<Employee> {
    const employee = await this.employeesRepository.findOne({
      where: { userId },
      relations: { card: true, company: true },
    });
    if (!employee) {
      throw new NotFoundException('No employee record linked to this account');
    }
    return employee;
  }

  /** The employee's own shareable referral code, generated on first request. */
  async getMyReferralCode(userId: string): Promise<{ referralCode: string }> {
    const employee = await this.employeesRepository.findOne({
      where: { userId },
      select: { id: true, referralCode: true },
    });
    if (!employee) {
      throw new NotFoundException('No employee record linked to this account');
    }
    const code = await this.ensureReferralCode(employee.id, employee.referralCode);
    return { referralCode: code };
  }

  /** Allocate (once) and return a unique EMP-XXXXXX referral code for an employee. */
  private async ensureReferralCode(
    employeeId: string,
    existing: string | null | undefined,
  ): Promise<string> {
    if (existing) return existing;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const code = `EMP-${randomBytes(4).toString('hex').toUpperCase()}`;
      const clash = await this.employeesRepository.findOne({
        where: { referralCode: code },
        select: { id: true },
      });
      if (!clash) {
        await this.employeesRepository.update(employeeId, { referralCode: code });
        return code;
      }
    }
    throw new ConflictException('Could not allocate a referral code. Try again.');
  }

  /**
   * Refer-and-earn dashboard for an employee: their code, share link, how many
   * people they referred, earnings and payout history. An employee earns when an
   * individual registers with their code and that payment is confirmed.
   */
  async getMyReferral(userId: string) {
    const employee = await this.employeesRepository.findOne({
      where: { userId },
      select: { id: true, referralCode: true },
    });
    if (!employee) {
      throw new NotFoundException('No employee record linked to this account');
    }
    const code = await this.ensureReferralCode(employee.id, employee.referralCode);
    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    const [summary, totalReferred, payouts, payoutRequests] = await Promise.all([
      this.commissionService.getIndividualReferralSummary(employee.id),
      this.commissionService.countPersonReferralsBy('employee', employee.id),
      this.commissionService.listPayouts(CommissionChannel.REFERRAL_INDIVIDUAL, employee.id),
      this.commissionService.listPayoutRequests(CommissionChannel.REFERRAL_INDIVIDUAL, employee.id),
    ]);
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
    details: { bankName: string; accountNumber: string; accountHolderName: string },
  ) {
    const employee = await this.employeesRepository.findOne({
      where: { userId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('No employee record linked to this account');
    }
    return this.commissionService.requestPayout(
      CommissionChannel.REFERRAL_INDIVIDUAL,
      employee.id,
      amount,
      details,
    );
  }

  async confirmReferralPayout(userId: string, requestId: string) {
    const employee = await this.employeesRepository.findOne({
      where: { userId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('No employee record linked to this account');
    }
    return this.commissionService.confirmPayoutRequest(requestId, employee.id);
  }

  /** The employee's own record, enriched with their payment for the tracker. */
  async findMineForUser(
    userId: string,
  ): Promise<Employee & { payment: PaymentSummary | null }> {
    const employee = await this.findByUserId(userId);
    // Fall back to the account profile photo when no application photo exists.
    if (!employee.photoUrl) {
      const owner = await this.employeesRepository.manager
        .getRepository(User)
        .findOne({
          where: { id: userId },
          select: { id: true, profilePhotoUrl: true },
        });
      if (owner?.profilePhotoUrl) employee.photoUrl = owner.profilePhotoUrl;
    }
    const payment = await this.paymentsService.getForEmployee(employee.id);
    return {
      ...employee,
      payment: payment ? this.toPaymentSummary(payment) : null,
    };
  }

  /** Employee self-service: email the holder a one-time card activation code. */
  async sendCardVerificationEmail(
    userId: string,
  ): Promise<{ message: string }> {
    const employee = await this.employeesRepository.findOne({
      where: { userId },
      relations: { card: true },
    });
    if (!employee) {
      throw new NotFoundException('No employee record linked to this account');
    }
    if (!employee.card) {
      throw new BadRequestException('No card has been issued yet');
    }
    if (!employee.email) {
      throw new BadRequestException(
        'An email address is required before card verification can be sent',
      );
    }

    const card = employee.card;
    const code = issueVerificationCode(card);
    await this.cardsRepository.save(card);

    await this.emailService.sendCardVerificationEmail(
      employee.email,
      employee.fullName,
      card.cardNumber,
      code,
    );
    return { message: 'Verification email sent successfully' };
  }

  /** Employee self-service: verify the code and activate the card. */
  async verifyMyCard(
    userId: string,
    code: string,
  ): Promise<{ valid: boolean }> {
    const employee = await this.employeesRepository.findOne({
      where: { userId },
      relations: { card: true },
    });
    if (!employee || !employee.card || typeof code !== 'string') {
      return { valid: false };
    }
    const card = employee.card;
    const previousStatus = card.status;
    const valid = consumeVerificationCode(card, code);
    // Persist either way — failed attempts are counted.
    await this.cardsRepository.save(card);
    await this.integrationEvents.notifyStatusChange({
      holderType: 'employee',
      cardNumber: card.cardNumber,
      previousStatus,
      status: card.status,
      expiresAt: card.expiresAt,
    });
    return { valid };
  }

  async update(
    currentUser: JwtPayload,
    id: string,
    dto: UpdateEmployeeDto,
  ): Promise<Employee> {
    const employee = await this.findOneForUser(currentUser, id);
    const hadEmail = Boolean(employee.email);
    if (dto.email && dto.email !== employee.email) {
      const emailOwner = await this.usersService.findByEmail(dto.email);
      if (emailOwner && emailOwner.id !== employee.userId) {
        throw new ConflictException(
          'A user with this email already exists. Please use a different email.',
        );
      }
    }
    if (employee.planOptIn === false && dto.productVariant != null) {
      throw new BadRequestException(
        'Membership-only registrations cannot be given a plan here. Use the plan upgrade request.',
      );
    }
    const originalVariant = employee.productVariant;
    const originalGuardianCnic = employee.guardianCnic;
    // Shallow copy taken before any change, so the audit can show before and after values.
    const before = { ...asRecord(employee) };
    Object.assign(employee, dto);
    const variantChanged = employee.productVariant !== originalVariant;
    const guardianChanged = employee.guardianCnic !== originalGuardianCnic;
    if (variantChanged && !employee.guardianCnic) {
      throw new BadRequestException(
        'Enter the guardian CNIC before changing the plan variant',
      );
    }
    const saved =
      employee.planOptIn !== false &&
      (variantChanged || guardianChanged) &&
      employee.guardianCnic &&
      employee.productVariant
        ? await this.guardianBudget.withinBudget(
            employee.guardianCnic,
            employee.productVariant,
            employee.id,
            (manager) => manager.save(employee),
          )
        : await this.employeesRepository.save(employee);
    if (!hadEmail && saved.email && !saved.userId) {
      await this.sendSetupEmail(saved);
    }

    // A company or admin changed these details: record it and tell the employee.
    const changes = diffFields(before, asRecord(saved), Object.keys(dto));
    if (Object.keys(changes).length > 0) {
      const actor: ActorRef = { userId: currentUser.sub, role: currentUser.role };
      await this.profileAudit.record({
        entityType: 'employee',
        entityId: saved.id,
        actor,
        action: 'updated',
        changes,
      });
      await this.profileAudit.notifyHolderOfChanges(holderOf(saved), changes, actor);
    }
    return saved;
  }

  /** Admin only: correct an employee's smart card. The change is logged and the employee emailed. */
  async updateCardAsAdmin(
    actor: JwtPayload,
    id: string,
    dto: UpdateCardAdminDto,
  ): Promise<EmployeeCard> {
    const employee = await this.employeesRepository.findOne({ where: { id } });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    const { card, changes } = await this.cardsService.updateEmployeeCardAsAdmin(id, dto);
    if (Object.keys(changes).length > 0) {
      const who: ActorRef = { userId: actor.sub, role: actor.role };
      await this.profileAudit.record({
        entityType: 'employee',
        entityId: id,
        actor: who,
        action: 'card_changed',
        changes,
      });
      await this.profileAudit.notifyHolderOfChanges(holderOf(employee), changes, who);
    }
    return card;
  }

  async remove(currentUser: JwtPayload, id: string): Promise<void> {
    const employee = await this.findOneForUser(currentUser, id);
    await this.employeesRepository.remove(employee);
  }

  /** Emails the public pay/track link to the employee. */
  async sendPaymentLink(
    currentUser: JwtPayload,
    id: string,
  ): Promise<{ message: string }> {
    const employee = await this.findOneForUser(currentUser, id);
    if (!employee.email) {
      throw new BadRequestException(
        'No email address on file for this employee',
      );
    }
    if (!employee.publicToken) {
      throw new BadRequestException(
        'No tracking link is available for this employee',
      );
    }
    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    const link = `${frontendUrl}/track/${employee.publicToken}`;
    const fee = await this.paymentsService.feeFor('employee', employee.productVariant);
    await this.emailService.sendPaymentLinkEmail(
      employee.email,
      employee.fullName,
      link,
      fee ? `PKR ${fee.toLocaleString('en-PK')}` : undefined,
    );
    return { message: `Payment link sent to ${employee.email}` };
  }

  // ---- EFU queue ----

  async listForEfu(query: EfuEmployeeQuery) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, Number(query.limit) || DEFAULT_LIMIT),
    );

    const qb = this.employeesRepository
      .createQueryBuilder('employee')
      .leftJoinAndSelect('employee.card', 'card')
      .leftJoinAndSelect('employee.company', 'company');

    // Membership-only registrations are not part of EFU (takaful) review.
    qb.andWhere('employee.planOptIn = true');
    if (query.status)
      qb.andWhere('employee.status = :status', { status: query.status });
    if (query.gender)
      qb.andWhere('employee.gender = :gender', { gender: query.gender });

    const { from, to } = parseDateRange(query.startDate, query.endDate);
    if (from) qb.andWhere('employee.createdAt >= :from', { from });
    if (to) qb.andWhere('employee.createdAt <= :to', { to });

    if (query.search) {
      qb.andWhere(
        '(employee.fullName ILIKE :search OR employee.cnicNumber ILIKE :search)',
        { search: `%${query.search}%` },
      );
    }
    // Optional payment-status filter. EFU sees all applications by default;
    // the payment status of each is still attached below for reference.
    if (query.paymentStatus) {
      qb.innerJoin(
        'payments',
        'pay',
        'pay.employeeId = employee.id AND pay.status = :paymentStatus',
        { paymentStatus: query.paymentStatus },
      );
    }

    qb.orderBy('employee.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [rows, total] = await qb.getManyAndCount();
    const paymentMap = await this.paymentsByEmployee(rows.map((r) => r.id));
    const data = rows.map((r) => ({
      ...r,
      payment: paymentMap.get(r.id) ?? null,
    }));
    await this.guardianBudget.annotateOrder(data);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getForEfu(id: string) {
    const employee = await this.employeesRepository.findOne({
      where: { id, planOptIn: true },
      relations: { card: true, company: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    const payment = await this.paymentsService.getForEmployee(id);
    return {
      ...employee,
      payment: payment ? this.toPaymentSummary(payment) : null,
    };
  }

  private toPaymentSummary(payment: Payment): PaymentSummary {
    return {
      id: payment.id,
      status: payment.status,
      amount: payment.amount,
      productVariant: payment.productVariant,
      reference: payment.reference,
      proofImageUrl: payment.proofImageUrl,
      rejectionReason: payment.rejectionReason,
      reviewedAt: payment.reviewedAt,
    };
  }

  private async paymentsByEmployee(
    ids: string[],
  ): Promise<Map<string, PaymentSummary>> {
    if (ids.length === 0) return new Map();
    const payments = await this.paymentsRepository.find({
      where: { employeeId: In(ids) },
    });
    return new Map(
      payments.map((p) => [p.employeeId as string, this.toPaymentSummary(p)]),
    );
  }

  // ---- EFU decisions (approval gated on a confirmed payment) ----

  /**
   * Admin approval of a membership-only registration: no plan and no EFU step, but the membership
   * fee must be confirmed first, like every other registration.
   */
  async approveMembership(adminId: string, id: string): Promise<Employee> {
    const employee = await this.findByIdOrThrow(id);
    if (employee.planOptIn !== false) {
      throw new BadRequestException(
        'Only membership-only registrations are approved here.',
      );
    }
    if (!(await this.paymentsService.isConfirmedForEmployee(id))) {
      throw new BadRequestException(
        'Payment must be confirmed before this application can be approved.',
      );
    }
    if (employee.status !== ApplicationStatus.PENDING) {
      throw new BadRequestException(
        'Only a pending registration can be approved.',
      );
    }
    employee.status = ApplicationStatus.APPROVED;
    employee.reviewedByUserId = adminId;
    employee.reviewedAt = new Date();
    employee.reviewNote = null;
    const saved = await this.grantCertificateAndCard(employee);
    await this.notifyDecision(saved, 'approved', null);
    return saved;
  }

  async approveByEfu(efuUserId: string, id: string): Promise<Employee> {
    if (!(await this.paymentsService.isConfirmedForEmployee(id))) {
      throw new BadRequestException(
        'Payment must be confirmed before this application can be approved.',
      );
    }
    const employee = await this.findByIdOrThrow(id);
    employee.status = ApplicationStatus.APPROVED;
    employee.reviewedByUserId = efuUserId;
    employee.reviewedAt = new Date();
    employee.reviewNote = null;
    const saved = await this.grantCertificateAndCard(employee);
    await this.notifyDecision(saved, 'approved', null);
    return saved;
  }

  async rejectByEfu(
    efuUserId: string,
    id: string,
    reason?: string,
  ): Promise<Employee> {
    const employee = await this.findByIdOrThrow(id);
    employee.status = ApplicationStatus.REJECTED;
    employee.reviewedByUserId = efuUserId;
    employee.reviewedAt = new Date();
    employee.reviewNote = reason ?? null;
    const saved = await this.employeesRepository.save(employee);
    if (employee.card && employee.card.status !== CardStatus.SUSPENDED) {
      const previousStatus = employee.card.status;
      employee.card.status = CardStatus.SUSPENDED;
      employee.card.verificationCode = null;
      employee.card.verificationCodeExpiresAt = null;
      await this.cardsRepository.save(employee.card);
      await this.integrationEvents.notifyStatusChange({
        holderType: 'employee',
        cardNumber: employee.card.cardNumber,
        previousStatus,
        status: CardStatus.SUSPENDED,
        expiresAt: employee.card.expiresAt,
      });
    }
    await this.notifyDecision(saved, 'rejected', saved.reviewNote);
    return saved;
  }

  async requestChangesByEfu(
    efuUserId: string,
    id: string,
    reason: string,
  ): Promise<Employee> {
    const employee = await this.findByIdOrThrow(id);
    employee.status = ApplicationStatus.CHANGES_REQUESTED;
    employee.reviewedByUserId = efuUserId;
    employee.reviewedAt = new Date();
    employee.reviewNote = reason;
    const saved = await this.employeesRepository.save(employee);
    await this.notifyDecision(saved, 'changes_requested', saved.reviewNote);
    return saved;
  }

  /** Tells the applicant the outcome of a review. A failed send never fails the review. */
  private async notifyDecision(
    employee: Employee,
    decision: ApplicationDecision,
    reason: string | null,
  ): Promise<void> {
    await notifySafely(this.logger, 'Application decision', async () => {
      const to = await resolveContactEmail(
        this.employeesRepository.manager,
        employee.email,
        employee.userId,
      );
      if (!to) return;
      await this.emailService.sendApplicationDecisionEmail(to, {
        name: employee.fullName,
        applicationLabel: 'Smart Card application',
        decision,
        reason,
      });
    });
  }

  /** Issues the certificate and (pending-verification) 16-digit card. */
  private async grantCertificateAndCard(employee: Employee): Promise<Employee> {
    if (!employee.certificateIssued) {
      employee.certificateIssued = true;
      employee.certificateNumber = `EMP-CERT-${randomBytes(4).toString('hex').toUpperCase()}`;
      employee.certificateIssuedAt = new Date();
    }
    const saved = await this.employeesRepository.save(employee);

    const existing = await this.cardsRepository.findOne({
      where: { employeeId: saved.id },
    });
    if (existing) {
      saved.card = existing;
      return saved;
    }

    const issuedAt = new Date();
    const cardNumber = await this.cardsService.generateCardNumber(
      saved.province,
      saved.district,
    );
    const card = this.cardsRepository.create({
      employeeId: saved.id,
      cardNumber,
      status: CardStatus.PENDING_VERIFICATION,
      issuedAt,
      expiresAt: this.cardsService.newCardExpiry(issuedAt),
    });
    saved.card = await this.cardsRepository.save(card);
    return saved;
  }

  private async findByIdOrThrow(id: string): Promise<Employee> {
    const employee = await this.employeesRepository.findOne({
      where: { id },
      relations: { card: true, company: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    return employee;
  }

  private async assertOwnership(
    currentUser: JwtPayload,
    employee: Employee,
  ): Promise<void> {
    if (
      currentUser.role === UserRole.OPERATOR ||
      currentUser.role === UserRole.EFU ||
      currentUser.role === UserRole.ADMIN ||
      currentUser.role === UserRole.SUPER_ADMIN
    ) {
      return;
    }
    if (currentUser.role === UserRole.CORPORATE) {
      const company = await this.companiesService.findByOwnerUserId(
        currentUser.sub,
      );
      if (!company || employee.companyId !== company.id) {
        throw new ForbiddenException(
          'You do not have access to this employee record',
        );
      }
      return;
    }
    if (!employee.userId || employee.userId !== currentUser.sub) {
      throw new ForbiddenException(
        'You do not have access to this employee record',
      );
    }
  }
}
