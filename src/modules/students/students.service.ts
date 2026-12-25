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
import { PaymentSettings } from '../payments/entities/payment-settings.entity';
import { membershipFeeFor, registrationOrMembershipFee } from '../../common/payments/registration-fee.util';
import { randomBytes } from 'crypto';
import { Student } from './entities/student.entity';
import { CreateStudentDto } from './dto/create-student.dto';
import { UpdateStudentDto } from './dto/update-student.dto';
import { UpdateOwnStudentProfileDto } from './dto/update-own-student-profile.dto';
import { InstitutionsService } from '../institutions/institutions.service';
import { UsersService } from '../users/users.service';
import { CardsService } from '../cards/cards.service';
import { Card } from '../cards/entities/card.entity';
import { UpdateCardAdminDto } from '../cards/dto/update-card-admin.dto';
import { StudentChangeRequestDto } from './dto/student-change-request.dto';
import { CardStatus } from '../cards/enums/card-status.enum';
import { ProfileAuditService, holderOf, type ActorRef } from '../profile-changes/profile-audit.service';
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
import { ClassesService } from '../classes/classes.service';
import { SectionsService } from '../classes/sections.service';
import {
  EMAIL_SERVICE,
  type ApplicationDecision,
  type EmailProvider,
} from '../email/interfaces/email-provider.interface';
import { notifySafely, resolveContactEmail } from '../email/notify.util';
import { UserRole } from '../users/enums/user-role.enum';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { ApplicationStatus } from './enums/application-status.enum';
import { InstitutionApprovalStatus } from '../institutions/enums/institution-approval-status.enum';
import { parseDateRange } from '../../common/utils/date-range.util';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { GuardianBudgetService } from '../guardian-budget/guardian-budget.service';
import { Payment } from '../payments/entities/payment.entity';
import { PaymentStatus } from '../payments/enums/payment-status.enum';
import type { Multer } from 'multer';

export interface StudentFilters {
  status?: ApplicationStatus;
  certificateStatus?: 'issued' | 'not_issued';
  search?: string;
  institutionId?: string;
  classId?: string;
  sectionId?: string;
  startDate?: string;
  endDate?: string;
}

@Injectable()
export class StudentsService {
  private readonly logger = new Logger(StudentsService.name);

  constructor(
    @InjectRepository(Student)
    private readonly studentsRepository: Repository<Student>,
    @InjectRepository(Payment)
    private readonly paymentsRepository: Repository<Payment>,
    @InjectRepository(PaymentSettings)
    private readonly paymentSettingsRepository: Repository<PaymentSettings>,
    private readonly institutionsService: InstitutionsService,
    private readonly usersService: UsersService,
    private readonly cardsService: CardsService,
    private readonly classesService: ClassesService,
    private readonly sectionsService: SectionsService,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailProvider,
    private readonly config: ConfigService,
    private readonly cloudinaryService: CloudinaryService,
    private readonly guardianBudget: GuardianBudgetService,
    private readonly profileAudit: ProfileAuditService,
    private readonly changeRequests: ProfileChangeRequestsService,
    private readonly commissionService: CommissionService,
  ) {}

  async create(
    currentUser: JwtPayload,
    dto: CreateStudentDto,
  ): Promise<Student> {
    const existing = await this.studentsRepository.findOne({
      where: { bFormNumber: dto.bFormNumber },
    });
    if (existing) {
      throw new ConflictException(
        'A student with this B-Form number already exists',
      );
    }

    // Catch an email clash now (at enrollment) rather than later when the
    // student tries to set their password.
    if (dto.email) {
      const emailOwner = await this.usersService.findByEmail(dto.email);
      if (emailOwner) {
        throw new ConflictException(
          'A user with this email already exists. Please use a different email.',
        );
      }
    }

    // Students are enrolled only by their school. (Adults without a school
    // register themselves through the separate Individual flow.)
    if (currentUser.role !== UserRole.SCHOOL) {
      throw new ForbiddenException('Only a school can enroll students');
    }

    const institutionNameFreeText: string | null = null;
    let classId: string | null = null;
    let sectionId: string | null = null;
    let className = dto.className?.trim() || null;
    const consent = {
      consentEnrollment: true,
      consentIdentityVerification: true,
      consentTermsAccepted: true,
      consentDeclarationAccepted: true,
    };

    const institution = await this.institutionsService.findByOwnerUserId(
      currentUser.sub,
    );
    if (!institution) {
      throw new ForbiddenException('No institution found for this account');
    }
    if (institution.approvalStatus !== InstitutionApprovalStatus.APPROVED) {
      throw new ForbiddenException(
        'Your institution is pending approval. You can add classes, sections and students once it has been approved.',
      );
    }
    const institutionId: string | null = institution.id;
    // New registration flow: every student goes through payment → admin
    // verification → EFU approval before a card is issued. Nothing is
    // auto-approved or auto-carded at registration any more.

    if (dto.classId) {
      const schoolClass = await this.classesService.findByIdForOwnership(
        dto.classId,
        institution.id,
      );
      classId = schoolClass.id;
      className = schoolClass.name;

      if (dto.sectionId) {
        const section = await this.sectionsService.findByIdForClassOwnership(
          dto.sectionId,
          classId,
        );
        sectionId = section.id;
      }
    } else if (!className) {
      throw new BadRequestException('classId or className is required');
    }

    const planOptIn = dto.planOptIn !== false;
    const student = this.studentsRepository.create({
      planOptIn,
      fullName: dto.fullName,
      fatherName: dto.fatherName,
      motherName: dto.motherName ?? null,
      dateOfBirth: dto.dateOfBirth,
      gender: dto.gender,
      bloodGroup: dto.bloodGroup,
      bFormNumber: dto.bFormNumber,
      className: className,
      rollNumber: await this.normalizeRollNumber(dto.rollNumber, institutionId),
      province: dto.province ?? null,
      region: dto.region ?? null,
      district: dto.district ?? null,
      tehsil: dto.tehsil ?? null,
      productVariant: planOptIn ? (dto.productVariant ?? null) : null,
      classId,
      sectionId,
      contactNumber: dto.contactNumber ?? null,
      email: dto.email ?? null,
      guardianName: dto.guardianName,
      guardianCnic: dto.guardianCnic,
      guardianDateOfBirth: dto.guardianDateOfBirth,
      guardianRelationship: dto.guardianRelationship,
      guardianMobile: dto.guardianMobile ?? null,
      guardianEmail: dto.guardianEmail ?? null,
      guardianAddress: dto.guardianAddress ?? null,
      guardianCity: dto.guardianCity ?? null,
      institutionNameFreeText,
      ...consent,
      institutionId,
      registeredByUserId: currentUser.sub,
      publicToken: randomBytes(24).toString('hex'),
    });
    const saved = planOptIn
      ? await this.guardianBudget.withinBudget(
          dto.guardianCnic,
          dto.productVariant as number,
          null,
          (manager) => manager.save(student),
        )
      : await this.studentsRepository.save(student);

    // Generate setup token and send email
    if (saved.email) {
      await this.sendSetupEmail(saved);
    }

    return saved;
  }

  /**
   * Trims the roll number and enforces uniqueness within the institution
   * (a DB partial unique index backs this up). Blank → null.
   */
  private async normalizeRollNumber(
    rollNumber: string | undefined | null,
    institutionId: string | null,
    excludeStudentId?: string,
  ): Promise<string | null> {
    const value = rollNumber?.trim() || null;
    if (!value || !institutionId) {
      return value;
    }
    const clash = await this.studentsRepository.findOne({
      where: { institutionId, rollNumber: value },
    });
    if (clash && clash.id !== excludeStudentId) {
      throw new ConflictException(
        `Roll number ${value} is already assigned to another student in this institution`,
      );
    }
    return value;
  }

  /**
   * Re-sends the account setup link (new 7-day token). For when the first
   * email expired, was lost, or the email was only added after registration.
   */
  async resendSetupEmail(
    currentUser: JwtPayload,
    id: string,
  ): Promise<{ message: string }> {
    const student = await this.findOneForUser(currentUser, id);
    if (!student.email) {
      throw new BadRequestException(
        'Add an email address for this student before sending the link',
      );
    }
    await this.sendSetupEmail(student);
    // When the account already exists, the same link lets them set a new
    // password (password reset); otherwise it is the first-time setup link.
    const action = student.userId ? 'Password reset link' : 'Setup link';
    return { message: `${action} sent to ${student.email}` };
  }

  private async sendSetupEmail(student: Student): Promise<void> {
    const setupToken = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    student.setupToken = setupToken;
    student.setupTokenExpiresAt = expiresAt;
    await this.studentsRepository.save(student);

    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    const setupLink = `${frontendUrl}/student-setup?token=${setupToken}`;
    await this.emailService.sendStudentSetupEmail(
      student.email!,
      student.fullName,
      setupLink,
    );
  }

  /** Emails the public pay/track link to the student (or their guardian). */
  async sendPaymentLink(
    currentUser: JwtPayload,
    id: string,
  ): Promise<{ message: string }> {
    const student = await this.findOneForUser(currentUser, id);
    const recipient = student.email || student.guardianEmail;
    if (!recipient) {
      throw new BadRequestException(
        'No email address on file for this student or guardian',
      );
    }
    if (!student.publicToken) {
      throw new BadRequestException(
        'No tracking link is available for this student',
      );
    }
    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    const link = `${frontendUrl}/track/${student.publicToken}`;
    const settings = await this.paymentSettingsRepository.findOne({ where: {} });
    const fee = registrationOrMembershipFee(
      student.productVariant,
      membershipFeeFor(settings, 'student'),
    );
    await this.emailService.sendPaymentLinkEmail(
      recipient,
      student.fullName,
      link,
      fee ? `PKR ${fee.toLocaleString('en-PK')}` : undefined,
    );
    return { message: `Payment link sent to ${recipient}` };
  }

  async findAllForUser(
    currentUser: JwtPayload,
    filters: StudentFilters = {},
  ): Promise<WithPaymentStatus<Student>[]> {
    const qb = this.studentsRepository
      .createQueryBuilder('student')
      .leftJoinAndSelect('student.card', 'card')
      .leftJoinAndSelect('student.institution', 'institution')
      .leftJoinAndSelect('student.schoolClass', 'schoolClass')
      .leftJoinAndSelect('student.section', 'section');

    if (currentUser.role === UserRole.SCHOOL) {
      const institution = await this.institutionsService.findByOwnerUserId(
        currentUser.sub,
      );
      if (!institution) return [];
      qb.andWhere('student.institutionId = :institutionId', {
        institutionId: institution.id,
      });
    } else if (filters.institutionId) {
      // Any non-school viewer (admin, EFU, operator, super-admin) that passes an
      // institutionId must have the list scoped to it. Without this, elevated
      // roles not named above skipped the filter and saw every student.
      qb.andWhere('student.institutionId = :institutionId', {
        institutionId: filters.institutionId,
      });
    }

    const { from, to } = parseDateRange(filters.startDate, filters.endDate);
    if (from) {
      qb.andWhere('student.createdAt >= :fromDate', { fromDate: from });
    }
    if (to) {
      qb.andWhere('student.createdAt <= :toDate', { toDate: to });
    }

    if (filters.classId) {
      qb.andWhere('student.classId = :classId', { classId: filters.classId });
    }

    if (filters.sectionId) {
      qb.andWhere('student.sectionId = :sectionId', {
        sectionId: filters.sectionId,
      });
    }

    if (filters.status) {
      qb.andWhere('student.status = :status', { status: filters.status });
    }

    if (filters.certificateStatus === 'issued') {
      qb.andWhere('student.certificateIssued = true');
    } else if (filters.certificateStatus === 'not_issued') {
      qb.andWhere('student.certificateIssued = false');
    }

    if (filters.search) {
      qb.andWhere(
        '(student.fullName ILIKE :search OR student.guardianName ILIKE :search OR student.bFormNumber ILIKE :search)',
        { search: `%${filters.search}%` },
      );
    }

    qb.orderBy('student.createdAt', 'DESC');
    const rows = await qb.getMany();
    if (currentUser.role !== UserRole.SCHOOL) {
      await this.guardianBudget.annotateOrder(rows);
    }
    return attachMembershipPaymentStatus(this.paymentsRepository, 'studentId', rows);
  }

  async uploadPhoto(
    currentUser: JwtPayload,
    id: string,
    file: Multer.File,
  ): Promise<{ photoUrl: string }> {
    const student = await this.findOneForUser(currentUser, id);
    const actor: ActorRef = { userId: currentUser.sub, role: currentUser.role };
    return this.replacePhoto(student, file, actor);
  }

  /** Admin only: correct the student's smart card. The change is logged and the student emailed. */
  async updateCardAsAdmin(
    actor: JwtPayload,
    id: string,
    dto: UpdateCardAdminDto,
  ): Promise<Card> {
    const student = await this.findByIdOrThrow(id);
    const { card, changes } = await this.cardsService.updateStudentCardAsAdmin(id, dto);
    if (Object.keys(changes).length > 0) {
      const who: ActorRef = { userId: actor.sub, role: actor.role };
      await this.profileAudit.record({
        entityType: 'student',
        entityId: id,
        actor: who,
        action: 'card_changed',
        changes,
      });
      await this.profileAudit.notifyHolderOfChanges(holderOf(student), changes, who);
    }
    return card;
  }

  async findOneForUser(currentUser: JwtPayload, id: string): Promise<Student> {
    const student = await this.findByIdOrThrow(id);
    await this.assertOwnership(currentUser, student);
    return student;
  }

  /**
   * Bulk-promote (or move) students to a target class/section. The school
   * picks which students to include, so failed/repeating students can simply
   * be left out. Only the school that owns the students may do this, and the
   * target class/section must belong to that same institution.
   */
  async promoteStudents(
    currentUser: JwtPayload,
    dto: {
      studentIds: string[];
      targetClassId: string;
      targetSectionId?: string | null;
    },
  ): Promise<{ promoted: number; skipped: number }> {
    const institution = await this.institutionsService.findByOwnerUserId(
      currentUser.sub,
    );
    if (!institution) {
      throw new ForbiddenException('No institution found for this account');
    }
    if (institution.approvalStatus !== InstitutionApprovalStatus.APPROVED) {
      throw new ForbiddenException(
        'Your institution is pending approval. You can add classes, sections and students once it has been approved.',
      );
    }

    const targetClass = await this.classesService.findByIdForOwnership(
      dto.targetClassId,
      institution.id,
    );

    let targetSectionId: string | null = null;
    if (dto.targetSectionId) {
      const section = await this.sectionsService.findByIdForClassOwnership(
        dto.targetSectionId,
        targetClass.id,
      );
      targetSectionId = section.id;
    }

    const students = await this.studentsRepository.find({
      where: { id: In(dto.studentIds), institutionId: institution.id },
    });
    if (students.length === 0) {
      throw new BadRequestException('No matching students to promote');
    }

    for (const student of students) {
      student.classId = targetClass.id;
      student.className = targetClass.name;
      student.sectionId = targetSectionId;
    }
    await this.studentsRepository.save(students);

    return {
      promoted: students.length,
      skipped: dto.studentIds.length - students.length,
    };
  }

  async findByUserId(userId: string): Promise<Student> {
    const student = await this.studentsRepository.findOne({
      where: { userId },
      relations: { card: true, institution: true, section: true },
    });
    if (!student) {
      throw new NotFoundException('No student record linked to this account');
    }
    return student;
  }

  /** The student's own shareable referral code, generated on first request. */
  async getMyReferralCode(userId: string): Promise<{ referralCode: string }> {
    const student = await this.studentsRepository.findOne({
      where: { userId },
      select: { id: true, referralCode: true },
    });
    if (!student) {
      throw new NotFoundException('No student record linked to this account');
    }
    const code = await this.ensureReferralCode(student.id, student.referralCode);
    return { referralCode: code };
  }

  /** Allocate (once) and return a unique STU-XXXXXX referral code for a student. */
  private async ensureReferralCode(
    studentId: string,
    existing: string | null | undefined,
  ): Promise<string> {
    if (existing) return existing;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const code = `STU-${randomBytes(4).toString('hex').toUpperCase()}`;
      const clash = await this.studentsRepository.findOne({
        where: { referralCode: code },
        select: { id: true },
      });
      if (!clash) {
        await this.studentsRepository.update(studentId, { referralCode: code });
        return code;
      }
    }
    throw new ConflictException('Could not allocate a referral code. Try again.');
  }

  /**
   * Refer-and-earn dashboard for a student: their code, share link, how many
   * people they referred, earnings and payout history. A student earns when an
   * individual registers with their code and that payment is confirmed.
   */
  async getMyReferral(userId: string) {
    const student = await this.studentsRepository.findOne({
      where: { userId },
      select: { id: true, referralCode: true },
    });
    if (!student) {
      throw new NotFoundException('No student record linked to this account');
    }
    const code = await this.ensureReferralCode(student.id, student.referralCode);
    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    const [summary, totalReferred, payouts, payoutRequests] = await Promise.all([
      this.commissionService.getIndividualReferralSummary(student.id),
      this.commissionService.countPersonReferralsBy('student', student.id),
      this.commissionService.listPayouts(CommissionChannel.REFERRAL_INDIVIDUAL, student.id),
      this.commissionService.listPayoutRequests(CommissionChannel.REFERRAL_INDIVIDUAL, student.id),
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
    const student = await this.studentsRepository.findOne({
      where: { userId },
      select: { id: true },
    });
    if (!student) {
      throw new NotFoundException('No student record linked to this account');
    }
    return this.commissionService.requestPayout(
      CommissionChannel.REFERRAL_INDIVIDUAL,
      student.id,
      amount,
      details,
    );
  }

  async confirmReferralPayout(userId: string, requestId: string) {
    const student = await this.studentsRepository.findOne({
      where: { userId },
      select: { id: true },
    });
    if (!student) {
      throw new NotFoundException('No student record linked to this account');
    }
    return this.commissionService.confirmPayoutRequest(requestId, student.id);
  }

  async update(
    currentUser: JwtPayload,
    id: string,
    dto: UpdateStudentDto,
  ): Promise<Student> {
    const student = await this.findOneForUser(currentUser, id);
    if (student.planOptIn === false && dto.productVariant != null) {
      throw new BadRequestException(
        'Membership-only registrations cannot be given a plan here. Use the plan upgrade request.',
      );
    }
    const originalVariant = student.productVariant;
    const originalGuardianCnic = student.guardianCnic;
    // Shallow copy taken before any change, so the audit can show before and after values.
    const before = { ...asRecord(student) };

    if (dto.classId !== undefined || dto.sectionId !== undefined) {
      if (currentUser.role !== UserRole.SCHOOL) {
        throw new ForbiddenException(
          "Only the school can reassign a student's class or section",
        );
      }

      let targetClassId = student.classId;
      if (dto.classId) {
        const schoolClass = await this.classesService.findByIdForOwnership(
          dto.classId,
          student.institutionId!,
        );
        student.classId = schoolClass.id;
        student.className = schoolClass.name;
        targetClassId = schoolClass.id;
      }

      if (dto.sectionId !== undefined) {
        if (dto.sectionId === null) {
          student.sectionId = null;
        } else {
          if (!targetClassId) {
            throw new BadRequestException(
              'Assign a class before assigning a section',
            );
          }
          const section = await this.sectionsService.findByIdForClassOwnership(
            dto.sectionId,
            targetClassId,
          );
          student.sectionId = section.id;
        }
      }
    }

    const {
      classId: _classId,
      sectionId: _sectionId,
      rollNumber,
      // Guardian fields are pulled out so a school can never change them via
      // this endpoint; only an admin may amend guardian details afterwards.
      guardianName,
      guardianCnic,
      guardianDateOfBirth,
      guardianRelationship,
      guardianMobile,
      guardianEmail,
      guardianAddress,
      guardianCity,
      ...rest
    } = dto;
    if (rollNumber !== undefined) {
      student.rollNumber = await this.normalizeRollNumber(
        rollNumber,
        student.institutionId,
        student.id,
      );
    }

    const hadEmail = Boolean(student.email);
    if (rest.email && rest.email !== student.email) {
      const emailOwner = await this.usersService.findByEmail(rest.email);
      if (emailOwner && emailOwner.id !== student.userId) {
        throw new ConflictException(
          'A user with this email already exists. Please use a different email.',
        );
      }
    }
    Object.assign(student, rest);

    // Only an admin may edit the guardian on record. A school registers the
    // guardian at enrollment but cannot change it later; unspecified fields
    // are left untouched.
    if (
      currentUser.role === UserRole.ADMIN ||
      currentUser.role === UserRole.SUPER_ADMIN
    ) {
      const guardianPatch = Object.fromEntries(
        Object.entries({
          guardianName,
          guardianCnic,
          guardianDateOfBirth,
          guardianRelationship,
          guardianMobile,
          guardianEmail,
          guardianAddress,
          guardianCity,
        }).filter(([, value]) => value !== undefined),
      );
      Object.assign(student, guardianPatch);
    }

    const variantChanged = student.productVariant !== originalVariant;
    const guardianChanged = student.guardianCnic !== originalGuardianCnic;
    const saved =
      student.planOptIn !== false &&
      (variantChanged || guardianChanged) &&
      student.productVariant &&
      student.guardianCnic
        ? await this.guardianBudget.withinBudget(
            student.guardianCnic,
            student.productVariant,
            student.id,
            (manager) => manager.save(student),
          )
        : await this.studentsRepository.save(student);

    // An email added after registration never received the setup link.
    if (!hadEmail && saved.email && !saved.userId) {
      await this.sendSetupEmail(saved);
    }

    // A school or admin changed these details: record it and tell the student.
    const auditKeys = [...Object.keys(dto).filter((key) => key !== 'classId'), 'className'];
    const changes = diffFields(before, asRecord(saved), auditKeys);
    if (Object.keys(changes).length > 0) {
      const actor = { userId: currentUser.sub, role: currentUser.role };
      await this.profileAudit.record({
        entityType: 'student',
        entityId: saved.id,
        actor,
        action: 'updated',
        changes,
      });
      await this.profileAudit.notifyHolderOfChanges(holderOf(saved), changes, actor);
    }
    return saved;
  }

  /** Student self-service: contact and guardian contact details apply straight away and are logged. */
  async updateOwnProfile(
    userId: string,
    dto: UpdateOwnStudentProfileDto,
  ): Promise<Student> {
    const student = await this.findByUserId(userId);
    const before = { ...asRecord(student) };
    const direct = pickDefined(asRecord(dto), HOLDER_DIRECT_FIELDS.student);
    Object.assign(student, direct);
    const saved = await this.studentsRepository.save(student);

    const changes = diffFields(before, asRecord(saved), Object.keys(direct));
    if (Object.keys(changes).length > 0) {
      await this.profileAudit.record({
        entityType: 'student',
        entityId: saved.id,
        actor: { userId, role: UserRole.STUDENT },
        action: 'updated',
        changes,
      });
    }
    return saved;
  }

  /**
   * Student self-service: ask to change name, father's name, date of birth, gender or B-form
   * number. An admin approves before anything changes on the record.
   */
  async requestOwnChanges(userId: string, dto: StudentChangeRequestDto) {
    const student = await this.findByUserId(userId);
    const { holderNote, ...fields } = dto;
    return this.changeRequests.submitFields({
      entityType: 'student',
      entity: asProfileRecord(student),
      actor: { userId, role: UserRole.STUDENT },
      fields: asRecord(fields),
      holderNote: holderNote?.trim() || null,
    });
  }

  /** The student's own change requests and their outcome. */
  async listMyChangeRequests(userId: string) {
    const student = await this.findByUserId(userId);
    return this.changeRequests.listOwn('student', student.id);
  }

  /**
   * Student self-service photo. Before the card is active the photo is used straight away;
   * once it is active the new photo waits for admin approval.
   */
  async uploadOwnPhoto(
    userId: string,
    file: Multer.File,
  ): Promise<{ photoUrl: string | null; pendingApproval: boolean }> {
    const student = await this.studentsRepository.findOne({
      where: { userId },
      relations: { card: true },
    });
    if (!student) {
      throw new NotFoundException('No student record linked to this account');
    }
    const actor: ActorRef = { userId, role: UserRole.STUDENT };
    if (student.card?.status === CardStatus.ACTIVE) {
      await this.changeRequests.submitPhoto({
        entityType: 'student',
        entity: asProfileRecord(student),
        actor: { userId, role: UserRole.STUDENT },
        file,
      });
      return { photoUrl: student.photoUrl, pendingApproval: true };
    }
    const { photoUrl } = await this.replacePhoto(student, file, actor);
    return { photoUrl, pendingApproval: false };
  }

  /** Stores a new photo for the student, removes the old one, and records the change. */
  private async replacePhoto(
    student: Student,
    file: Multer.File,
    actor: ActorRef,
  ): Promise<{ photoUrl: string }> {
    const previousPhoto = student.photoUrl;
    const uploaded = await this.cloudinaryService.uploadBuffer(
      file.buffer,
      'student-smart-card/applicant-photos',
      file.originalname,
    );

    const previousPublicId = student.photoPublicId;
    student.photoUrl = uploaded.url;
    student.photoPublicId = uploaded.publicId;
    await this.studentsRepository.save(student);

    if (previousPublicId) {
      await this.cloudinaryService.destroy(previousPublicId);
    }

    const changes = diffFields({ photoUrl: previousPhoto }, { photoUrl: uploaded.url }, ['photoUrl']);
    await this.profileAudit.record({
      entityType: 'student',
      entityId: student.id,
      actor,
      action: 'photo_changed',
      changes,
    });
    if (actor.role !== UserRole.STUDENT) {
      await this.profileAudit.notifyHolderOfChanges(holderOf(student), changes, actor);
    }
    return { photoUrl: uploaded.url };
  }

  async remove(currentUser: JwtPayload, id: string): Promise<void> {
    const student = await this.findOneForUser(currentUser, id);
    await this.studentsRepository.remove(student);
  }

  async approve(operatorId: string, id: string): Promise<Student> {
    const student = await this.findByIdOrThrow(id);
    // Every registration is approved only after its fee is confirmed: the plan fee, or the
    // membership fee for a registration without a plan.
    const payment = await this.paymentsRepository.findOne({
      where: { studentId: id },
    });
    if (payment?.status !== PaymentStatus.CONFIRMED) {
      throw new BadRequestException(
        'Payment must be confirmed before this application can be approved.',
      );
    }
    student.status = ApplicationStatus.APPROVED;
    student.reviewedByUserId = operatorId;
    student.reviewedAt = new Date();
    student.reviewNote = null;
    // Same outcome as a verified school's auto-approval: an approved student
    // gets their certificate and (pending-verification) card immediately, so
    // no approved student is left without a card.
    const saved = await this.grantCertificateAndCard(student);
    await this.notifyDecision(saved, 'approved', null);
    return saved;
  }

  async reject(
    operatorId: string,
    id: string,
    reason?: string,
  ): Promise<Student> {
    const student = await this.findByIdOrThrow(id);
    student.status = ApplicationStatus.REJECTED;
    student.reviewedByUserId = operatorId;
    student.reviewedAt = new Date();
    student.reviewNote = reason ?? null;
    const saved = await this.studentsRepository.save(student);
    // A rejected student must not keep a usable card (e.g. one issued by an
    // earlier auto-approval) — partners like SSC only honor ACTIVE cards.
    await this.cardsService.suspendForStudent(saved.id);
    await this.notifyDecision(saved, 'rejected', saved.reviewNote);
    return saved;
  }

  async requestChanges(
    operatorId: string,
    id: string,
    reason: string,
  ): Promise<Student> {
    const student = await this.findByIdOrThrow(id);
    student.status = ApplicationStatus.CHANGES_REQUESTED;
    student.reviewedByUserId = operatorId;
    student.reviewedAt = new Date();
    student.reviewNote = reason;
    const saved = await this.studentsRepository.save(student);
    await this.notifyDecision(saved, 'changes_requested', saved.reviewNote);
    return saved;
  }

  async issueCertificate(id: string): Promise<Student> {
    const student = await this.findByIdOrThrow(id);
    if (student.status !== ApplicationStatus.APPROVED) {
      throw new BadRequestException(
        'Only approved applications can receive a certificate',
      );
    }
    return this.grantCertificateAndCard(student);
  }

  /** Tells the applicant the outcome of a review. A failed send never fails the review. */
  private async notifyDecision(
    student: Student,
    decision: ApplicationDecision,
    reason: string | null,
  ): Promise<void> {
    await notifySafely(this.logger, 'Application decision', async () => {
      const to = await resolveContactEmail(
        this.studentsRepository.manager,
        student.email,
        student.userId,
      );
      if (!to) return;
      await this.emailService.sendApplicationDecisionEmail(to, {
        name: student.fullName,
        applicationLabel: 'Student Smart Card application',
        decision,
        reason,
      });
    });
  }

  private async grantCertificateAndCard(student: Student): Promise<Student> {
    if (!student.certificateIssued) {
      student.certificateIssued = true;
      student.certificateNumber = `SSC-${randomBytes(4).toString('hex').toUpperCase()}`;
      student.certificateIssuedAt = new Date();
    }
    const saved = await this.studentsRepository.save(student);
    saved.card = await this.cardsService.issueForStudent(saved.id);
    return saved;
  }

  private async findByIdOrThrow(id: string): Promise<Student> {
    const student = await this.studentsRepository.findOne({
      where: { id },
      relations: {
        card: true,
        institution: true,
        schoolClass: true,
        section: true,
      },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    return student;
  }

  private async assertOwnership(
    currentUser: JwtPayload,
    student: Student,
  ): Promise<void> {
    if (
      currentUser.role === UserRole.OPERATOR ||
      currentUser.role === UserRole.EFU ||
      currentUser.role === UserRole.ADMIN ||
      currentUser.role === UserRole.SUPER_ADMIN
    ) {
      return;
    }

    if (currentUser.role === UserRole.SCHOOL) {
      const institution = await this.institutionsService.findByOwnerUserId(
        currentUser.sub,
      );
      if (!institution || student.institutionId !== institution.id) {
        throw new ForbiddenException(
          'You do not have access to this student record',
        );
      }
      return;
    }

    // Otherwise only the student themselves.
    if (!student.userId || student.userId !== currentUser.sub) {
      throw new ForbiddenException(
        'You do not have access to this student record',
      );
    }
  }
}
