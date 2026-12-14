import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import type { Multer } from 'multer';
import {
  membershipFeeFor,
  registrationOrMembershipFee,
  RegistrationKind,
} from '../../common/payments/registration-fee.util';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { Employee } from '../corporate/entities/employee.entity';
import { Payment } from './entities/payment.entity';
import { PaymentSettings } from './entities/payment-settings.entity';
import { Referral } from '../referrals/entities/referral.entity';
import { AreaManager } from '../area/entities/area-manager.entity';
import { AreaLevel } from '../area/enums/area-level.enum';
import { ReferrerType } from '../referrals/enums/referrer-type.enum';
import { RefereeType } from '../referrals/enums/referee-type.enum';
import { ReferralStatus } from '../referrals/enums/referral-status.enum';
import { CommissionChannel } from '../commission/enums/commission-channel.enum';
import { PaymentMethod } from './enums/payment-method.enum';
import { PaymentStatus } from './enums/payment-status.enum';
import { SubmitPaymentDto } from './dto/submit-payment.dto';
import { UpdatePaymentSettingsDto } from './dto/update-payment-settings.dto';
import { CommissionService } from '../commission/commission.service';
import { User } from '../users/entities/user.entity';
import { notifySafely } from '../email/notify.util';
import { EMAIL_SERVICE } from '../email/interfaces/email-provider.interface';
import type {
  EmailProvider,
  PaymentNotice,
} from '../email/interfaces/email-provider.interface';

export interface PaymentListFilters {
  status?: PaymentStatus;
  page?: string;
  limit?: string;
}

/** Who receives payment emails for a submission. */
interface Payer {
  email: string | null;
  name: string;
}

/** Used when no specific person uploaded the proof and no contact is on file. */
const NO_PAYER_CONTACT: Payer = { email: null, name: 'Applicant' };

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly paymentsRepository: Repository<Payment>,
    @InjectRepository(PaymentSettings)
    private readonly settingsRepository: Repository<PaymentSettings>,
    @InjectRepository(Student)
    private readonly studentsRepository: Repository<Student>,
    @InjectRepository(Individual)
    private readonly individualsRepository: Repository<Individual>,
    @InjectRepository(Employee)
    private readonly employeesRepository: Repository<Employee>,
    @InjectRepository(Referral)
    private readonly referralsRepository: Repository<Referral>,
    @InjectRepository(AreaManager)
    private readonly areaManagersRepository: Repository<AreaManager>,
    private readonly cloudinary: CloudinaryService,
    private readonly commissionService: CommissionService,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailProvider,
  ) {}

  // ---- Notifications (never fail the payment action itself) ----

  /**
   * Who gets payment emails: the logged-in account that uploaded the proof,
   * otherwise the applicant's contact on file (public payment link).
   */
  private async resolvePayer(
    uploaderUserId: string | null,
    fallback: Payer,
  ): Promise<Payer> {
    if (uploaderUserId) {
      const user = await this.usersRepository.findOne({
        where: { id: uploaderUserId },
        select: { email: true, name: true },
      });
      if (user) {
        return { email: user.email, name: user.name };
      }
    }
    return fallback;
  }

  /** Sends one notification; a failed send is logged, not thrown. */
  private safely(label: string, send: () => Promise<void>): Promise<void> {
    return notifySafely(this.logger, label, send);
  }

  private applicantName(payment: Payment): string {
    return (
      payment.student?.fullName ??
      payment.individual?.fullName ??
      payment.employee?.fullName ??
      'Applicant'
    );
  }

  /** Admin alert for every new proof, plus a receipt to the payer when known. */
  private async notifyProofSubmitted(
    payer: Payer,
    applicantNames: string[],
    amount: number,
    reference: string | null,
  ): Promise<void> {
    const notice: PaymentNotice = {
      payerName: payer.name,
      payerEmail: payer.email,
      applicantNames,
      amount,
      reference,
      reason: null,
    };
    await this.safely('Admin payment alert', () =>
      this.emailService.sendPaymentProofReceivedToAdmin(notice),
    );
    const to = payer.email;
    if (to) {
      await this.safely('Payment receipt', () =>
        this.emailService.sendPaymentProofReceivedToPayer(to, notice),
      );
    }
  }

  /**
   * Confirmed / rejected notice to each payer. A school batch gets one summary
   * email listing its students, not one email per student.
   */
  private async notifyPayerOfDecision(
    rows: Payment[],
    decision: 'confirmed' | 'rejected',
  ): Promise<void> {
    const byPayer = new Map<string, Payment[]>();
    for (const row of rows) {
      if (!row.payerEmail) continue;
      byPayer.set(row.payerEmail, [...(byPayer.get(row.payerEmail) ?? []), row]);
    }

    for (const [to, group] of byPayer) {
      const notice: PaymentNotice = {
        payerName: group[0].payerName ?? '',
        payerEmail: to,
        applicantNames: group.map((row) => this.applicantName(row)),
        amount: group.reduce((sum, row) => sum + row.amount, 0),
        reference: group[0].reference,
        reason: group[0].rejectionReason,
      };
      await this.safely(`Payment ${decision}`, () =>
        decision === 'confirmed'
          ? this.emailService.sendPaymentConfirmedToPayer(to, notice)
          : this.emailService.sendPaymentRejectedToPayer(to, notice),
      );
    }
  }

  /** Public tracking responses must not expose who paid. */
  private publicPayment(payment: Payment | null): Partial<Payment> | null {
    if (!payment) return null;
    const view: Partial<Payment> = { ...payment };
    delete view.payerEmail;
    delete view.payerName;
    return view;
  }

  // ---- Settings (admin-managed bank details + QR) ----

  async getSettings(): Promise<PaymentSettings> {
    const existing = await this.settingsRepository.find({ take: 1 });
    if (existing[0]) {
      return existing[0];
    }
    return this.settingsRepository.save(this.settingsRepository.create({}));
  }

  async updateSettings(dto: UpdatePaymentSettingsDto, adminId: string): Promise<PaymentSettings> {
    const settings = await this.getSettings();
    Object.assign(settings, dto, { updatedByUserId: adminId });
    return this.settingsRepository.save(settings);
  }

  async updateQr(fileBuffer: Buffer, originalName: string, adminId: string): Promise<PaymentSettings> {
    const settings = await this.getSettings();
    const uploaded = await this.cloudinary.uploadBuffer(fileBuffer, 'payment-qr', originalName);
    if (settings.qrImagePublicId) {
      await this.cloudinary.destroy(settings.qrImagePublicId);
    }
    settings.qrImageUrl = uploaded.url;
    settings.qrImagePublicId = uploaded.publicId;
    settings.updatedByUserId = adminId;
    return this.settingsRepository.save(settings);
  }

  // ---- Payer-facing (view current payment) ----

  getForStudent(studentId: string): Promise<Payment | null> {
    return this.paymentsRepository.findOne({ where: { studentId } });
  }

  getForIndividual(individualId: string): Promise<Payment | null> {
    return this.paymentsRepository.findOne({ where: { individualId } });
  }

  getForEmployee(employeeId: string): Promise<Payment | null> {
    return this.paymentsRepository.findOne({ where: { employeeId } });
  }

  /**
   * Ownership-checked read for the SCHOOL/ADMIN payment GET endpoint. A school
   * may only read a payment for a student at its own institution; admins may
   * read any. Mirrors the check in submitForStudent to prevent IDOR.
   */
  async getForStudentAsActor(
    actor: JwtPayload,
    studentId: string,
  ): Promise<Payment | null> {
    const student = await this.studentsRepository.findOne({
      where: { id: studentId },
      relations: { institution: true },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    if (
      actor.role !== UserRole.ADMIN &&
      student.institution?.ownerUserId !== actor.sub
    ) {
      throw new ForbiddenException('This student does not belong to your school');
    }
    return this.getForStudent(studentId);
  }

  /**
   * Ownership-checked read for the CORPORATE/ADMIN payment GET endpoint. A
   * company may only read a payment for its own employee; admins may read any.
   */
  async getForEmployeeAsActor(
    actor: JwtPayload,
    employeeId: string,
  ): Promise<Payment | null> {
    const employee = await this.employeesRepository.findOne({
      where: { id: employeeId },
      relations: { company: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (
      actor.role !== UserRole.ADMIN &&
      employee.company?.ownerUserId !== actor.sub
    ) {
      throw new ForbiddenException('This employee does not belong to your company');
    }
    return this.getForEmployee(employeeId);
  }

  async getMineForIndividual(userId: string): Promise<Payment | null> {
    const individual = await this.individualsRepository.findOne({ where: { userId } });
    return individual ? this.getForIndividual(individual.id) : null;
  }

  // ---- Submit proof (school for a student / individual for themselves) ----

  async submitForStudent(
    actor: JwtPayload,
    studentId: string,
    dto: SubmitPaymentDto,
    file: Multer.File,
  ): Promise<Payment> {
    const student = await this.studentsRepository.findOne({
      where: { id: studentId },
      relations: { institution: true },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    if (actor.role !== UserRole.ADMIN && student.institution?.ownerUserId !== actor.sub) {
      throw new ForbiddenException('This student does not belong to your school');
    }
    const amount = this.requireFee(student.productVariant, await this.membershipFee('student'));
    const payer = await this.resolvePayer(actor.role === UserRole.ADMIN ? null : actor.sub, {
      email: student.email,
      name: student.fullName,
    });
    const payment = await this.upsert(
      { studentId },
      student.productVariant,
      amount,
      dto,
      file,
      payer,
    );
    await this.notifyProofSubmitted(payer, [student.fullName], payment.amount, payment.reference);
    return payment;
  }

  async submitForIndividual(
    userId: string,
    dto: SubmitPaymentDto,
    file: Multer.File,
  ): Promise<Payment> {
    const individual = await this.individualsRepository.findOne({ where: { userId } });
    if (!individual) {
      throw new NotFoundException('No application found for this account');
    }
    const amount = this.requireFee(individual.productVariant, await this.membershipFee('individual'));
    const payer = await this.resolvePayer(userId, {
      email: individual.email,
      name: individual.fullName,
    });
    const payment = await this.upsert(
      { individualId: individual.id },
      individual.productVariant,
      amount,
      dto,
      file,
      payer,
    );
    await this.notifyProofSubmitted(payer, [individual.fullName], payment.amount, payment.reference);
    return payment;
  }

  async submitForEmployee(
    actor: JwtPayload,
    employeeId: string,
    dto: SubmitPaymentDto,
    file: Multer.File,
  ): Promise<Payment> {
    const employee = await this.employeesRepository.findOne({
      where: { id: employeeId },
      relations: { company: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (actor.role !== UserRole.ADMIN && employee.company?.ownerUserId !== actor.sub) {
      throw new ForbiddenException('This employee does not belong to your company');
    }
    const amount = this.requireFee(employee.productVariant, await this.membershipFee('employee'));
    const payer = await this.resolvePayer(actor.role === UserRole.ADMIN ? null : actor.sub, {
      email: employee.email,
      name: employee.fullName,
    });
    const payment = await this.upsert(
      { employeeId },
      employee.productVariant,
      amount,
      dto,
      file,
      payer,
    );
    await this.notifyProofSubmitted(payer, [employee.fullName], payment.amount, payment.reference);
    return payment;
  }

  /** Fee for a registration: its plan's fee, or the membership fee when it has no plan. */
  async feeFor(
    kind: RegistrationKind,
    variant: number | null | undefined,
  ): Promise<number | null> {
    return registrationOrMembershipFee(variant, await this.membershipFee(kind));
  }

  /** The membership fee set by the admin (payment settings). */
  private async membershipFee(kind: RegistrationKind): Promise<number> {
    return membershipFeeFor(await this.getSettings(), kind);
  }

  /** The fee to charge: the plan's fee, or the membership fee when there is no plan. */
  private requireFee(variant: number | null, membershipFee: number): number {
    const amount = registrationOrMembershipFee(variant, membershipFee);
    if (amount === null) {
      throw new BadRequestException('This registration has an invalid takaful plan variant.');
    }
    return amount;
  }

  /**
   * Admin override: mark an application's registration payment as CONFIRMED
   * without any uploaded proof — for payments settled offline (cash in person,
   * or via a relative/friend). Creates the payment row if none exists, or
   * confirms an existing pending/rejected one. The application then flows to
   * EFU review exactly like a normally-verified payment.
   */
  async markPaidOffline(
    kind: 'student' | 'individual' | 'employee',
    id: string,
    adminId: string,
    reference?: string,
  ): Promise<Payment> {
    let key: { studentId?: string; individualId?: string; employeeId?: string };
    let variant: number | null;
    let contact: Payer;

    if (kind === 'student') {
      const student = await this.studentsRepository.findOne({ where: { id } });
      if (!student) throw new NotFoundException('Student not found');
      key = { studentId: id };
      variant = student.productVariant;
      contact = { email: student.email, name: student.fullName };
    } else if (kind === 'individual') {
      const individual = await this.individualsRepository.findOne({ where: { id } });
      if (!individual) throw new NotFoundException('Individual not found');
      key = { individualId: id };
      variant = individual.productVariant;
      contact = { email: individual.email, name: individual.fullName };
    } else {
      const employee = await this.employeesRepository.findOne({ where: { id } });
      if (!employee) throw new NotFoundException('Employee not found');
      key = { employeeId: id };
      variant = employee.productVariant;
      contact = { email: employee.email, name: employee.fullName };
    }

    const amount = this.requireFee(variant, await this.membershipFee(kind));
    const note = reference?.trim() || 'Offline / cash payment (confirmed by admin)';

    const existing = await this.paymentsRepository.findOne({ where: key });
    if (existing?.status === PaymentStatus.CONFIRMED) {
      throw new BadRequestException('This registration is already paid and confirmed.');
    }

    const payment =
      existing ??
      this.paymentsRepository.create({ ...key, batchId: null, proofImageUrl: null });
    payment.amount = amount;
    payment.productVariant = variant;
    payment.method = PaymentMethod.CASH;
    payment.status = PaymentStatus.CONFIRMED;
    payment.reference = note;
    payment.reviewedByUserId = adminId;
    payment.reviewedAt = new Date();
    payment.rejectionReason = null;
    if (!payment.payerEmail) {
      payment.payerEmail = contact.email;
      payment.payerName = contact.name;
    }
    const saved = await this.paymentsRepository.save(payment);
    await this.commissionService.recordForPayment(saved);
    await this.notifyPayerOfDecision([await this.findByIdOrThrow(saved.id)], 'confirmed');
    return saved;
  }

  private async upsert(
    key: { studentId?: string; individualId?: string; employeeId?: string },
    productVariant: number | null,
    amount: number,
    dto: SubmitPaymentDto,
    file: Multer.File,
    payer: Payer,
  ): Promise<Payment> {
    const uploaded = await this.cloudinary.uploadBuffer(
      file.buffer,
      'payment-proofs',
      file.originalname,
    );
    return this.upsertWithProof(key, productVariant, amount, {
      proofImageUrl: uploaded.url,
      proofImagePublicId: uploaded.publicId,
      reference: dto.reference ?? null,
      batchId: null,
      payer,
    });
  }

  /**
   * Creates or resets a payment row to PENDING with the given (already uploaded)
   * proof. Shared by single and batch submissions. A CONFIRMED payment is never
   * overwritten.
   */
  private async upsertWithProof(
    key: { studentId?: string; individualId?: string; employeeId?: string },
    productVariant: number | null,
    amount: number,
    proof: {
      proofImageUrl: string;
      proofImagePublicId: string | null;
      reference: string | null;
      batchId: string | null;
      payer: Payer;
    },
  ): Promise<Payment> {
    const existing = await this.paymentsRepository.findOne({ where: key });
    if (existing?.status === PaymentStatus.CONFIRMED) {
      throw new BadRequestException('This registration has already been paid and confirmed.');
    }

    if (existing) {
      // Replace the previous (rejected/pending) proof and reset to pending.
      // Don't destroy a proof that's shared with other rows of the same batch.
      if (
        existing.proofImagePublicId &&
        existing.proofImagePublicId !== proof.proofImagePublicId
      ) {
        await this.cloudinary.destroy(existing.proofImagePublicId);
      }
      existing.amount = amount;
      existing.productVariant = productVariant;
      existing.method = PaymentMethod.MANUAL_BANK_TRANSFER;
      existing.status = PaymentStatus.PENDING;
      existing.proofImageUrl = proof.proofImageUrl;
      existing.proofImagePublicId = proof.proofImagePublicId;
      existing.reference = proof.reference;
      existing.batchId = proof.batchId;
      existing.reviewedByUserId = null;
      existing.reviewedAt = null;
      existing.rejectionReason = null;
      existing.payerEmail = proof.payer.email;
      existing.payerName = proof.payer.name;
      return this.paymentsRepository.save(existing);
    }

    return this.paymentsRepository.save(
      this.paymentsRepository.create({
        ...key,
        amount,
        productVariant,
        method: PaymentMethod.MANUAL_BANK_TRANSFER,
        status: PaymentStatus.PENDING,
        proofImageUrl: proof.proofImageUrl,
        proofImagePublicId: proof.proofImagePublicId,
        reference: proof.reference,
        batchId: proof.batchId,
        payerEmail: proof.payer.email,
        payerName: proof.payer.name,
      }),
    );
  }

  // ---- School: outstanding fees + combined (batch) payment ----

  /**
   * Lists the school's students with their payment status and fee, plus the
   * outstanding total (students with no payment or a rejected one).
   */
  async getSchoolOutstanding(actor: JwtPayload): Promise<{
    items: Array<{
      id: string;
      fullName: string;
      className: string;
      sectionName: string | null;
      productVariant: number | null;
      fee: number | null;
      paymentStatus: 'none' | 'pending' | 'confirmed' | 'rejected';
      needsPayment: boolean;
    }>;
    totalOutstanding: number;
    outstandingCount: number;
  }> {
    const students = await this.studentsRepository.find({
      where: { institution: { ownerUserId: actor.sub } },
      relations: { institution: true, section: true },
      order: { createdAt: 'DESC' },
    });
    const ids = students.map((s) => s.id);
    const payments = ids.length
      ? await this.paymentsRepository.find({ where: { studentId: In(ids) } })
      : [];
    const byStudent = new Map(payments.map((p) => [p.studentId as string, p]));

    const membershipFee = await this.membershipFee('student');
    let totalOutstanding = 0;
    let outstandingCount = 0;
    const items = students.map((s) => {
      const payment = byStudent.get(s.id);
      const paymentStatus = payment ? payment.status : 'none';
      const needsPayment =
        paymentStatus === 'none' || paymentStatus === PaymentStatus.REJECTED;
      const fee = registrationOrMembershipFee(s.productVariant, membershipFee);
      if (needsPayment && fee) {
        totalOutstanding += fee;
        outstandingCount += 1;
      }
      return {
        id: s.id,
        fullName: s.fullName,
        className: s.className,
        sectionName: s.section?.name ?? null,
        productVariant: s.productVariant,
        fee,
        paymentStatus: paymentStatus as 'none' | 'pending' | 'confirmed' | 'rejected',
        needsPayment,
      };
    });

    return { items, totalOutstanding, outstandingCount };
  }

  /**
   * One combined transfer for several students: a single proof is shared across
   * one payment row per student (same batchId), confirmed/rejected together.
   */
  async submitBatchForStudents(
    actor: JwtPayload,
    studentIds: string[],
    reference: string | undefined,
    file: Multer.File,
  ): Promise<{ batchId: string; count: number; totalAmount: number }> {
    const unique = [...new Set(studentIds)].filter(Boolean);
    if (unique.length === 0) {
      throw new BadRequestException('Select at least one student to pay for.');
    }

    const students = await this.studentsRepository.find({
      where: { id: In(unique) },
      relations: { institution: true },
    });
    if (students.length !== unique.length) {
      throw new NotFoundException('One or more selected students were not found.');
    }

    for (const student of students) {
      if (actor.role !== UserRole.ADMIN && student.institution?.ownerUserId !== actor.sub) {
        throw new ForbiddenException('One or more students do not belong to your school.');
      }
    }

    // Snapshot each fee; block the batch if any selected student has no variant.
    const membershipFee = await this.membershipFee('student');
    const fees = students.map((s) => ({ student: s, amount: this.requireFee(s.productVariant, membershipFee) }));

    // Skip any student already confirmed (nothing to pay).
    const existing = await this.paymentsRepository.find({
      where: { studentId: In(unique) },
    });
    const confirmed = new Set(
      existing.filter((p) => p.status === PaymentStatus.CONFIRMED).map((p) => p.studentId),
    );
    const payable = fees.filter((f) => !confirmed.has(f.student.id));
    if (payable.length === 0) {
      throw new BadRequestException('All selected students are already paid and confirmed.');
    }

    const uploaded = await this.cloudinary.uploadBuffer(
      file.buffer,
      'payment-proofs',
      file.originalname,
    );
    const batchId = randomUUID();

    const payer = await this.resolvePayer(
      actor.role === UserRole.ADMIN ? null : actor.sub,
      NO_PAYER_CONTACT,
    );

    let totalAmount = 0;
    for (const { student, amount } of payable) {
      await this.upsertWithProof({ studentId: student.id }, student.productVariant, amount, {
        proofImageUrl: uploaded.url,
        proofImagePublicId: uploaded.publicId,
        reference: reference ?? null,
        batchId,
        payer,
      });
      totalAmount += amount;
    }

    await this.notifyProofSubmitted(
      payer,
      payable.map(({ student }) => student.fullName),
      totalAmount,
      reference ?? null,
    );
    return { batchId, count: payable.length, totalAmount };
  }

  async confirmBatch(batchId: string, adminId: string): Promise<{ count: number }> {
    const rows = await this.paymentsRepository.find({
      where: { batchId },
      relations: { student: true, individual: true, employee: true },
    });
    if (rows.length === 0) {
      throw new NotFoundException('Payment batch not found');
    }
    let count = 0;
    const confirmed: Payment[] = [];
    // Atomic: a mid-loop failure must not leave a batch half-confirmed.
    await this.paymentsRepository.manager.transaction(async (manager) => {
      count = 0;
      confirmed.length = 0;
      for (const payment of rows) {
        if (payment.status !== PaymentStatus.PENDING) continue;
        payment.status = PaymentStatus.CONFIRMED;
        payment.reviewedByUserId = adminId;
        payment.reviewedAt = new Date();
        payment.rejectionReason = null;
        await manager.save(payment);
        confirmed.push(payment);
        count += 1;
      }
    });
    // Freeze each confirmed row's partner commission after the batch commits.
    for (const payment of confirmed) {
      await this.commissionService.recordForPayment(payment);
    }
    await this.notifyPayerOfDecision(confirmed, 'confirmed');
    return { count };
  }

  async rejectBatch(batchId: string, adminId: string, reason?: string): Promise<{ count: number }> {
    const rows = await this.paymentsRepository.find({
      where: { batchId },
      relations: { student: true, individual: true, employee: true },
    });
    if (rows.length === 0) {
      throw new NotFoundException('Payment batch not found');
    }
    let count = 0;
    const rejected: Payment[] = [];
    // Atomic: a mid-loop failure must not leave a batch half-rejected.
    await this.paymentsRepository.manager.transaction(async (manager) => {
      count = 0;
      rejected.length = 0;
      for (const payment of rows) {
        if (payment.status !== PaymentStatus.PENDING) continue;
        payment.status = PaymentStatus.REJECTED;
        payment.reviewedByUserId = adminId;
        payment.reviewedAt = new Date();
        payment.rejectionReason = reason ?? null;
        await manager.save(payment);
        rejected.push(payment);
        count += 1;
      }
    });
    await this.notifyPayerOfDecision(rejected, 'rejected');
    return { count };
  }

  // ---- Company: outstanding fees + combined (batch) payment ----

  async getCompanyOutstanding(actor: JwtPayload): Promise<{
    items: Array<{
      id: string;
      fullName: string;
      department: string | null;
      designation: string | null;
      productVariant: number | null;
      fee: number | null;
      paymentStatus: 'none' | 'pending' | 'confirmed' | 'rejected';
      needsPayment: boolean;
    }>;
    totalOutstanding: number;
    outstandingCount: number;
  }> {
    const employees = await this.employeesRepository.find({
      where: { company: { ownerUserId: actor.sub } },
      relations: { company: true },
      order: { createdAt: 'DESC' },
    });
    const ids = employees.map((e) => e.id);
    const payments = ids.length
      ? await this.paymentsRepository.find({ where: { employeeId: In(ids) } })
      : [];
    const byEmployee = new Map(payments.map((p) => [p.employeeId as string, p]));

    const membershipFee = await this.membershipFee('employee');
    let totalOutstanding = 0;
    let outstandingCount = 0;
    const items = employees.map((e) => {
      const payment = byEmployee.get(e.id);
      const paymentStatus = payment ? payment.status : 'none';
      const needsPayment =
        paymentStatus === 'none' || paymentStatus === PaymentStatus.REJECTED;
      const fee = registrationOrMembershipFee(e.productVariant, membershipFee);
      if (needsPayment && fee) {
        totalOutstanding += fee;
        outstandingCount += 1;
      }
      return {
        id: e.id,
        fullName: e.fullName,
        department: e.department,
        designation: e.designation,
        productVariant: e.productVariant,
        fee,
        paymentStatus: paymentStatus as 'none' | 'pending' | 'confirmed' | 'rejected',
        needsPayment,
      };
    });

    return { items, totalOutstanding, outstandingCount };
  }

  async submitBatchForEmployees(
    actor: JwtPayload,
    employeeIds: string[],
    reference: string | undefined,
    file: Multer.File,
  ): Promise<{ batchId: string; count: number; totalAmount: number }> {
    const unique = [...new Set(employeeIds)].filter(Boolean);
    if (unique.length === 0) {
      throw new BadRequestException('Select at least one employee to pay for.');
    }

    const employees = await this.employeesRepository.find({
      where: { id: In(unique) },
      relations: { company: true },
    });
    if (employees.length !== unique.length) {
      throw new NotFoundException('One or more selected employees were not found.');
    }
    for (const employee of employees) {
      if (actor.role !== UserRole.ADMIN && employee.company?.ownerUserId !== actor.sub) {
        throw new ForbiddenException('One or more employees do not belong to your company.');
      }
    }

    const membershipFee = await this.membershipFee('employee');
    const fees = employees.map((e) => ({ employee: e, amount: this.requireFee(e.productVariant, membershipFee) }));
    const existing = await this.paymentsRepository.find({ where: { employeeId: In(unique) } });
    const confirmed = new Set(
      existing.filter((p) => p.status === PaymentStatus.CONFIRMED).map((p) => p.employeeId),
    );
    const payable = fees.filter((f) => !confirmed.has(f.employee.id));
    if (payable.length === 0) {
      throw new BadRequestException('All selected employees are already paid and confirmed.');
    }

    const uploaded = await this.cloudinary.uploadBuffer(
      file.buffer,
      'payment-proofs',
      file.originalname,
    );
    const batchId = randomUUID();

    const payer = await this.resolvePayer(
      actor.role === UserRole.ADMIN ? null : actor.sub,
      NO_PAYER_CONTACT,
    );

    let totalAmount = 0;
    for (const { employee, amount } of payable) {
      await this.upsertWithProof(
        { employeeId: employee.id },
        employee.productVariant,
        amount,
        {
          proofImageUrl: uploaded.url,
          proofImagePublicId: uploaded.publicId,
          reference: reference ?? null,
          batchId,
          payer,
        },
      );
      totalAmount += amount;
    }

    await this.notifyProofSubmitted(
      payer,
      payable.map(({ employee }) => employee.fullName),
      totalAmount,
      reference ?? null,
    );
    return { batchId, count: payable.length, totalAmount };
  }

  // ---- Public (no-login) payment/tracking link for a school student or employee ----

  async getPublicApplication(token: string): Promise<{
    kind: 'student' | 'employee';
    applicant: {
      id: string;
      fullName: string;
      group: string | null; // class/section for students, department for employees
      orgName: string | null; // school or company name
      productVariant: number | null;
      status: string;
      certificateIssued: boolean;
      card: { cardNumber: string; status: string } | null;
    };
    payment: Partial<Payment> | null;
    settings: PaymentSettings;
    fee: number | null;
  }> {
    const settings = await this.getSettings();

    const student = await this.studentsRepository.findOne({
      where: { publicToken: token },
      relations: { institution: true, section: true, card: true },
    });
    if (student) {
      const payment = await this.getForStudent(student.id);
      const group = [student.className, student.section?.name].filter(Boolean).join(' · ') || null;
      return {
        kind: 'student',
        applicant: {
          id: student.id,
          fullName: student.fullName,
          group,
          orgName: student.institution?.name ?? student.institutionNameFreeText ?? null,
          productVariant: student.productVariant,
          status: student.status,
          certificateIssued: student.certificateIssued,
          card: student.card
            ? { cardNumber: student.card.cardNumber, status: student.card.status }
            : null,
        },
        payment: this.publicPayment(payment),
        settings,
        fee: registrationOrMembershipFee(student.productVariant, membershipFeeFor(settings, 'student')),
      };
    }

    const employee = await this.employeesRepository.findOne({
      where: { publicToken: token },
      relations: { company: true, card: true },
    });
    if (employee) {
      const payment = await this.getForEmployee(employee.id);
      const group = [employee.designation, employee.department].filter(Boolean).join(' · ') || null;
      return {
        kind: 'employee',
        applicant: {
          id: employee.id,
          fullName: employee.fullName,
          group,
          orgName: employee.company?.name ?? null,
          productVariant: employee.productVariant,
          status: employee.status,
          certificateIssued: employee.certificateIssued,
          card: employee.card
            ? { cardNumber: employee.card.cardNumber, status: employee.card.status }
            : null,
        },
        payment: this.publicPayment(payment),
        settings,
        fee: registrationOrMembershipFee(employee.productVariant, membershipFeeFor(settings, 'employee')),
      };
    }

    throw new NotFoundException('This link is invalid or has expired.');
  }

  async submitByPublicToken(
    token: string,
    dto: SubmitPaymentDto,
    file: Multer.File,
  ): Promise<Payment> {
    const student = await this.studentsRepository.findOne({ where: { publicToken: token } });
    if (student) {
      const amount = this.requireFee(student.productVariant, await this.membershipFee('student'));
      const payer: Payer = { email: student.email, name: student.fullName };
      const payment = await this.upsert(
        { studentId: student.id },
        student.productVariant,
        amount,
        dto,
        file,
        payer,
      );
      await this.notifyProofSubmitted(payer, [student.fullName], payment.amount, payment.reference);
      return payment;
    }
    const employee = await this.employeesRepository.findOne({ where: { publicToken: token } });
    if (employee) {
      const amount = this.requireFee(employee.productVariant, await this.membershipFee('employee'));
      const payer: Payer = { email: employee.email, name: employee.fullName };
      const payment = await this.upsert(
        { employeeId: employee.id },
        employee.productVariant,
        amount,
        dto,
        file,
        payer,
      );
      await this.notifyProofSubmitted(payer, [employee.fullName], payment.amount, payment.reference);
      return payment;
    }
    throw new NotFoundException('This link is invalid or has expired.');
  }

  // ---- Admin verification ----

  async listForAdmin(filters: PaymentListFilters = {}): Promise<{
    items: Payment[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(1, Number(filters.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(filters.limit) || 20));
    const where = filters.status ? { status: filters.status } : {};
    const [items, total] = await this.paymentsRepository.findAndCount({
      where,
      relations: { student: true, individual: true, employee: true },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { items, total, page, limit };
  }

  private async findByIdOrThrow(id: string): Promise<Payment> {
    const payment = await this.paymentsRepository.findOne({
      where: { id },
      relations: { student: true, individual: true, employee: true },
    });
    if (!payment) {
      throw new NotFoundException('Payment not found');
    }
    return payment;
  }

  async confirm(id: string, adminId: string): Promise<Payment> {
    const payment = await this.findByIdOrThrow(id);
    if (payment.status !== PaymentStatus.PENDING) {
      throw new BadRequestException('Only a pending payment can be confirmed.');
    }
    payment.status = PaymentStatus.CONFIRMED;
    payment.reviewedByUserId = adminId;
    payment.reviewedAt = new Date();
    payment.rejectionReason = null;
    const saved = await this.paymentsRepository.save(payment);
    // Freeze the partner commission at the rate in force right now.
    await this.commissionService.recordForPayment(saved);
    await this.notifyPayerOfDecision([saved], 'confirmed');
    return saved;
  }

  async reject(id: string, adminId: string, reason?: string): Promise<Payment> {
    const payment = await this.findByIdOrThrow(id);
    if (payment.status !== PaymentStatus.PENDING) {
      throw new BadRequestException('Only a pending payment can be rejected.');
    }
    payment.status = PaymentStatus.REJECTED;
    payment.reviewedByUserId = adminId;
    payment.reviewedAt = new Date();
    payment.rejectionReason = reason ?? null;
    const saved = await this.paymentsRepository.save(payment);
    await this.notifyPayerOfDecision([saved], 'rejected');
    return saved;
  }

  /**
   * Admin manually links a payment to a referral (franchise/district) code and
   * freezes the referral reward on it. Used when a referee was referred but the
   * code wasn't applied at signup. The code is the referrer's franchise code
   * (e.g. SSC-7231-0002); a per-referee referral record is created (or reused)
   * and the district referral reward for the payment's plan variant is frozen.
   *
   * Only student and individual registrations can be referred (not employees).
   */
  async linkReferral(
    paymentId: string,
    referralCode: string,
    adminId: string,
    reason?: string,
  ): Promise<Payment> {
    const payment = await this.findByIdOrThrow(paymentId);

    const code = referralCode?.trim();
    if (!code) {
      throw new BadRequestException('A referral code is required.');
    }

    // A registration that already earns a franchise commission is not also a
    // referral: linking one would pay the district twice for the same person.
    if (payment.commissionChannel === CommissionChannel.FRANCHISE && payment.commissionAmount != null) {
      throw new BadRequestException(
        'This registration already earns a franchise commission, so a referral reward cannot be added to it.',
      );
    }

    // Determine the referee from the payment (student or individual only).
    let refereeType: RefereeType;
    let refereeId: string;
    if (payment.individualId) {
      refereeType = RefereeType.INDIVIDUAL;
      refereeId = payment.individualId;
    } else if (payment.studentId) {
      refereeType = RefereeType.STUDENT;
      refereeId = payment.studentId;
    } else {
      throw new BadRequestException(
        'Referral linking is only supported for student and individual registrations.',
      );
    }

    // Resolve the code: an area-manager franchise code (district referral) OR
    // another individual's referral code (individual referral).
    const manager = await this.areaManagersRepository.findOne({
      where: { franchiseCode: code },
    });
    const referrerIndividual = manager
      ? null
      : await this.individualsRepository.findOne({
          where: { referralCode: code },
        });
    if (!manager && !referrerIndividual) {
      throw new NotFoundException(`Referral code not found: ${code}`);
    }

    const referrerType = manager
      ? ReferrerType.DISTRICT
      : ReferrerType.INDIVIDUAL;
    const referrerId = manager ? manager.id : (referrerIndividual as Individual).id;
    const referrerUserId = manager
      ? manager.userId
      : (referrerIndividual as Individual).userId;

    // Reuse an existing referral row for this code + referee, else create one.
    let referral = await this.referralsRepository.findOne({
      where: { referralCode: code, refereeId },
    });
    if (!referral) {
      referral = await this.referralsRepository.save(
        this.referralsRepository.create({
          referralCode: code,
          referrerType,
          referrerId,
          referrerUserId,
          refereeType,
          refereeId,
          status:
            payment.status === PaymentStatus.CONFIRMED
              ? ReferralStatus.CONFIRMED
              : ReferralStatus.PENDING,
          productVariant: payment.productVariant,
          confirmedAt:
            payment.status === PaymentStatus.CONFIRMED ? new Date() : null,
        }),
      );
    }

    payment.referralId = referral.id;

    if (manager) {
      // District referral — the district is the primary (and only) beneficiary.
      payment.referralChannel = CommissionChannel.REFERRAL_DISTRICT;
      payment.referralPartnerId = manager.id;
      payment.referralCommissionAmount = await this.commissionService.getRate(
        'referral_district',
        payment.productVariant,
      );
      payment.referralDistrictPartnerId = null;
      payment.referralDistrictAmount = null;
    } else {
      // Individual referral — the individual earns, and the district franchise
      // that started the referral chain earns the district override.
      const referrer = referrerIndividual as Individual;
      payment.referralChannel = CommissionChannel.REFERRAL_INDIVIDUAL;
      payment.referralPartnerId = referrer.id;
      payment.referralCommissionAmount = await this.commissionService.getRate(
        'referral_individual',
        payment.productVariant,
      );

      payment.referralDistrictPartnerId = null;
      payment.referralDistrictAmount = null;
      const rootId = await this.commissionService.resolveRootFranchiseId(referrer.id);
      const root = rootId
        ? await this.areaManagersRepository.findOne({
            where: { id: rootId, level: In([AreaLevel.DISTRICT, AreaLevel.COUNTRY]) },
            select: { id: true },
          })
        : null;
      if (root) {
        payment.referralDistrictPartnerId = root.id;
        payment.referralDistrictAmount = await this.commissionService.getRate(
          'referral_district',
          payment.productVariant,
        );
      }
    }

    return this.paymentsRepository.save(payment);
  }

  // ---- Gating helpers (used by EFU approval) ----

  async isConfirmedForStudent(studentId: string): Promise<boolean> {
    const payment = await this.getForStudent(studentId);
    return payment?.status === PaymentStatus.CONFIRMED;
  }

  async isConfirmedForIndividual(individualId: string): Promise<boolean> {
    const payment = await this.getForIndividual(individualId);
    return payment?.status === PaymentStatus.CONFIRMED;
  }

  async isConfirmedForEmployee(employeeId: string): Promise<boolean> {
    const payment = await this.getForEmployee(employeeId);
    return payment?.status === PaymentStatus.CONFIRMED;
  }
}
