import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { UpdateCardAdminDto } from './dto/update-card-admin.dto';
import type { ChangeSet } from '../profile-changes/profile-changes.policy';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { randomInt } from 'crypto';
import { Inject } from '@nestjs/common';
import { Card } from './entities/card.entity';
import { IndividualCard } from '../individuals/entities/individual-card.entity';
import { EmployeeCard } from '../corporate/entities/employee-card.entity';
import { Student } from '../students/entities/student.entity';
import { CardStatus } from './enums/card-status.enum';
import {
  CARD_VALIDITY_MONTHS_DEFAULT,
  cardExpiryFrom,
  consumeVerificationCode,
  issueVerificationCode,
} from './card-verification.util';
import {
  EMAIL_SERVICE,
  type EmailProvider,
} from '../email/interfaces/email-provider.interface';
import type { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { UserRole } from '../users/enums/user-role.enum';
import {
  SSCP_PREFIX,
  provinceCode,
  districtCode,
} from '../../common/geo/pakistan-geo-codes';
import { isGoldenSuffix } from './golden-number.util';
import { IntegrationEventsService } from '../integration-events/integration-events.service';
import type { CardHolderKind } from '../integration-events/integration-event.types';

export interface CardLookupResult {
  cardNumber: string;
  status: CardStatus;
  holderName: string;
  className: string | null;
  issuedAt: Date;
  expiresAt: Date | null;
}

/** The fields an admin can change, shared by student and individual cards. */
type CardLike = {
  id: string;
  cardNumber: string;
  status: CardStatus;
  expiresAt: Date | null;
};

@Injectable()
export class CardsService {
  constructor(
    @InjectRepository(Card)
    private readonly cardsRepository: Repository<Card>,
    @InjectRepository(IndividualCard)
    private readonly individualCardsRepository: Repository<IndividualCard>,
    @InjectRepository(EmployeeCard)
    private readonly employeeCardsRepository: Repository<EmployeeCard>,
    @InjectRepository(Student)
    private readonly studentsRepository: Repository<Student>,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailProvider,
    private readonly config: ConfigService,
    private readonly integrationEvents: IntegrationEventsService,
  ) {}

  /** Expiry for a card issued now, per CARD_VALIDITY_MONTHS. */
  newCardExpiry(issuedAt: Date): Date {
    const months =
      Number(this.config.get('CARD_VALIDITY_MONTHS')) ||
      CARD_VALIDITY_MONTHS_DEFAULT;
    return cardExpiryFrom(issuedAt, months);
  }

  /**
   * Builds a bank-style 16-digit card number:
   *   7727 (SSCP) + PP (province) + DD (district) + 8 random digits.
   * The 8 random digits are re-rolled until the full number is unique across
   * both student and individual cards, so numbers are safe to later attach to
   * bank accounts.
   */
  async generateCardNumber(
    province?: string | null,
    district?: string | null,
  ): Promise<string> {
    const prefix = `${SSCP_PREFIX}${provinceCode(province)}${districtCode(province, district)}`;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const random8 = String(randomInt(0, 100_000_000)).padStart(8, '0');
      // Golden suffixes are reserved for admin-assigned VIP cards — never auto-issue one.
      if (isGoldenSuffix(random8)) continue;
      const cardNumber = `${prefix}${random8}`;
      const [asStudent, asIndividual, asEmployee] = await Promise.all([
        this.cardsRepository.findOne({ where: { cardNumber } }),
        this.individualCardsRepository.findOne({ where: { cardNumber } }),
        this.employeeCardsRepository.findOne({ where: { cardNumber } }),
      ]);
      if (!asStudent && !asIndividual && !asEmployee) {
        return cardNumber;
      }
    }
    // Astronomically unlikely; surface loudly rather than issuing a dup.
    throw new BadRequestException(
      'Could not generate a unique card number, please try again',
    );
  }

  async issueForStudent(studentId: string): Promise<Card> {
    const existing = await this.cardsRepository.findOne({
      where: { studentId },
    });
    if (existing) {
      return existing;
    }

    const student = await this.studentsRepository.findOne({
      where: { id: studentId },
    });
    const cardNumber = await this.generateCardNumber(
      student?.province,
      student?.district,
    );

    const issuedAt = new Date();
    const card = this.cardsRepository.create({
      studentId,
      cardNumber,
      status: CardStatus.PENDING_VERIFICATION,
      issuedAt,
      expiresAt: this.newCardExpiry(issuedAt),
    });
    return this.cardsRepository.save(card);
  }

  /** Used when a student's application is rejected after a card exists. */
  async suspendForStudent(studentId: string): Promise<void> {
    const card = await this.cardsRepository.findOne({ where: { studentId } });
    if (card && card.status !== CardStatus.SUSPENDED) {
      const previousStatus = card.status;
      card.status = CardStatus.SUSPENDED;
      card.verificationCode = null;
      card.verificationCodeExpiresAt = null;
      await this.cardsRepository.save(card);
      await this.integrationEvents.notifyStatusChange({
        holderType: 'student',
        cardNumber: card.cardNumber,
        previousStatus,
        status: CardStatus.SUSPENDED,
        expiresAt: card.expiresAt,
      });
    }
  }

  /** Admin correction of a student's card (number, status, expiry). */
  async updateStudentCardAsAdmin(
    studentId: string,
    dto: UpdateCardAdminDto,
  ): Promise<{ card: Card; changes: ChangeSet }> {
    const card = await this.cardsRepository.findOne({ where: { studentId } });
    if (!card) {
      throw new NotFoundException('This student does not have a card yet');
    }
    const previousStatus = card.status;
    const changes = await this.applyAdminCardChanges(card, dto);
    if (Object.keys(changes).length === 0) {
      return { card, changes };
    }
    const saved = await this.cardsRepository.save(card);
    await this.notifyAdminCardChange('student', previousStatus, saved);
    return { card: saved, changes };
  }

  /** Admin correction of an individual's card (number, status, expiry). */
  async updateIndividualCardAsAdmin(
    individualId: string,
    dto: UpdateCardAdminDto,
  ): Promise<{ card: IndividualCard; changes: ChangeSet }> {
    const card = await this.individualCardsRepository.findOne({
      where: { individualId },
    });
    if (!card) {
      throw new NotFoundException('This individual does not have a card yet');
    }
    const previousStatus = card.status;
    const changes = await this.applyAdminCardChanges(card, dto);
    if (Object.keys(changes).length === 0) {
      return { card, changes };
    }
    const saved = await this.individualCardsRepository.save(card);
    await this.notifyAdminCardChange('individual', previousStatus, saved);
    return { card: saved, changes };
  }

  /** Admin correction of an employee's card (number, status, expiry). */
  async updateEmployeeCardAsAdmin(
    employeeId: string,
    dto: UpdateCardAdminDto,
  ): Promise<{ card: EmployeeCard; changes: ChangeSet }> {
    const card = await this.employeeCardsRepository.findOne({
      where: { employeeId },
    });
    if (!card) {
      throw new NotFoundException('This employee does not have a card yet');
    }
    const previousStatus = card.status;
    const changes = await this.applyAdminCardChanges(card, dto);
    if (Object.keys(changes).length === 0) {
      return { card, changes };
    }
    const saved = await this.employeeCardsRepository.save(card);
    await this.notifyAdminCardChange('employee', previousStatus, saved);
    return { card: saved, changes };
  }

  /**
   * Applies the fields the admin sent to the card in memory and returns what changed,
   * as before and after values. A new card number must not already belong to another
   * card in any of the three card tables.
   */
  private async applyAdminCardChanges(
    card: CardLike,
    dto: UpdateCardAdminDto,
  ): Promise<ChangeSet> {
    const changes: ChangeSet = {};

    if (dto.cardNumber !== undefined && dto.cardNumber !== card.cardNumber) {
      const taken = await this.findAnyCardByNumber(dto.cardNumber);
      if (taken && taken.card.id !== card.id) {
        throw new ConflictException(
          `Card number ${dto.cardNumber} is already in use`,
        );
      }
      changes.cardNumber = { from: card.cardNumber, to: dto.cardNumber };
      card.cardNumber = dto.cardNumber;
    }

    if (dto.status !== undefined && dto.status !== card.status) {
      changes.status = { from: card.status, to: dto.status };
      card.status = dto.status;
    }

    if (dto.expiresAt !== undefined) {
      const nextExpiry = dto.expiresAt ? new Date(dto.expiresAt) : null;
      const currentTime = card.expiresAt ? card.expiresAt.getTime() : null;
      if ((nextExpiry?.getTime() ?? null) !== currentTime) {
        changes.expiresAt = { from: card.expiresAt, to: nextExpiry };
        card.expiresAt = nextExpiry;
      }
    }

    return changes;
  }

  private async notifyAdminCardChange(
    holderType: CardHolderKind,
    previousStatus: CardStatus,
    card: CardLike,
  ): Promise<void> {
    await this.integrationEvents.notifyStatusChange({
      holderType,
      cardNumber: card.cardNumber,
      previousStatus,
      status: card.status,
      expiresAt: card.expiresAt,
    });
  }

  async sendVerificationEmail(
    currentUser: JwtPayload,
    studentId: string,
  ): Promise<{ message: string }> {
    const card = await this.cardsRepository.findOne({
      where: { studentId },
      relations: { student: { institution: true } },
    });

    if (!card) {
      throw new NotFoundException('Card not found for this student');
    }

    this.assertCanManageStudentCard(currentUser, card);

    if (!card.student?.email) {
      throw new BadRequestException(
        'Student email is required before card verification can be sent',
      );
    }

    const code = issueVerificationCode(card);
    await this.cardsRepository.save(card);

    await this.emailService.sendCardVerificationEmail(
      card.student.email,
      card.student.fullName,
      card.cardNumber,
      code,
    );

    return { message: 'Verification email sent successfully' };
  }

  /**
   * The student themselves, their school, or staff. Previously this
   * endpoint was unauthenticated, letting anyone trigger emails for any
   * student id.
   */
  private assertCanManageStudentCard(currentUser: JwtPayload, card: Card) {
    const student = card.student;
    const isStaff =
      currentUser.role === UserRole.ADMIN ||
      currentUser.role === UserRole.SUPER_ADMIN ||
      currentUser.role === UserRole.OPERATOR;
    const isHolder =
      Boolean(student?.userId) && student.userId === currentUser.sub;
    const isOwningSchool =
      currentUser.role === UserRole.SCHOOL &&
      student?.institution?.ownerUserId === currentUser.sub;
    if (!isStaff && !isHolder && !isOwningSchool) {
      throw new ForbiddenException('You cannot manage this card');
    }
  }

  private async findAnyCardByNumber(
    cardNumber: string,
  ): Promise<
    | { kind: 'student'; card: Card }
    | { kind: 'individual'; card: IndividualCard }
    | { kind: 'employee'; card: EmployeeCard }
    | null
  > {
    const normalized = cardNumber?.trim().toUpperCase();
    if (!normalized) {
      return null;
    }

    const studentCard = await this.cardsRepository.findOne({
      where: { cardNumber: normalized },
      relations: { student: true },
    });
    if (studentCard) {
      return { kind: 'student', card: studentCard };
    }

    const individualCard = await this.individualCardsRepository.findOne({
      where: { cardNumber: normalized },
      relations: { individual: { user: true } },
    });
    if (individualCard) {
      return { kind: 'individual', card: individualCard };
    }

    const employeeCard = await this.employeeCardsRepository.findOne({
      where: { cardNumber: normalized },
      relations: { employee: { user: true, company: true } },
    });
    if (employeeCard) {
      return { kind: 'employee', card: employeeCard };
    }

    return null;
  }

  private async saveMatch(
    match:
      | { kind: 'student'; card: Card }
      | { kind: 'individual'; card: IndividualCard }
      | { kind: 'employee'; card: EmployeeCard },
  ): Promise<void> {
    if (match.kind === 'student') {
      await this.cardsRepository.save(match.card);
    } else if (match.kind === 'individual') {
      await this.individualCardsRepository.save(match.card);
    } else {
      await this.employeeCardsRepository.save(match.card);
    }
  }

  async requestVerificationCodeByCardNumber(
    cardNumber: string,
  ): Promise<{ message: string }> {
    const match = await this.findAnyCardByNumber(cardNumber);

    if (!match) {
      throw new NotFoundException('Card not found');
    }

    const holderEmail =
      match.kind === 'student'
        ? match.card.student?.email
        : match.kind === 'individual'
          ? // Individuals register themselves, so their login email is a
            // reliable fallback when the application's email field is blank.
            (match.card.individual?.email ?? match.card.individual?.user?.email)
          : (match.card.employee?.email ?? match.card.employee?.user?.email);
    const holderName =
      match.kind === 'student'
        ? match.card.student?.fullName
        : match.kind === 'individual'
          ? match.card.individual?.fullName
          : match.card.employee?.fullName;

    if (!holderEmail) {
      throw new BadRequestException(
        'No email address on file for this card. Ask your school (or support) to add one.',
      );
    }

    const code = issueVerificationCode(match.card);
    await this.saveMatch(match);

    await this.emailService.sendCardVerificationEmail(
      holderEmail,
      holderName ?? '',
      match.card.cardNumber,
      code,
    );

    return { message: 'Verification code sent to your email address' };
  }

  async verifyCard(
    cardNumber: string,
    code: string,
  ): Promise<{ valid: boolean }> {
    const match = await this.findAnyCardByNumber(cardNumber);
    if (!match || typeof code !== 'string' || !code.trim()) {
      return { valid: false };
    }

    const previousStatus = match.card.status;
    const valid = consumeVerificationCode(match.card, code);
    // Persist either way: failed attempts are counted.
    await this.saveMatch(match);
    await this.integrationEvents.notifyStatusChange({
      holderType: match.kind,
      cardNumber: match.card.cardNumber,
      previousStatus,
      status: match.card.status,
      expiresAt: match.card.expiresAt,
    });
    return { valid };
  }

  async findByCardNumber(cardNumber: string): Promise<Card | null> {
    return this.cardsRepository.findOne({
      where: { cardNumber },
      relations: { student: true },
    });
  }

  async lookupByCardNumber(
    cardNumber: string,
  ): Promise<CardLookupResult | null> {
    const match = await this.findAnyCardByNumber(cardNumber);
    if (!match) {
      return null;
    }

    if (match.kind === 'student') {
      return {
        cardNumber: match.card.cardNumber,
        status: match.card.status,
        holderName: match.card.student?.fullName ?? '',
        className: match.card.student?.className ?? null,
        issuedAt: match.card.issuedAt,
        expiresAt: match.card.expiresAt,
      };
    }

    if (match.kind === 'employee') {
      return {
        cardNumber: match.card.cardNumber,
        status: match.card.status,
        holderName: match.card.employee?.fullName ?? '',
        className: match.card.employee?.company?.name ?? null,
        issuedAt: match.card.issuedAt,
        expiresAt: match.card.expiresAt,
      };
    }

    return {
      cardNumber: match.card.cardNumber,
      status: match.card.status,
      holderName: match.card.individual?.fullName ?? '',
      className: null,
      issuedAt: match.card.issuedAt,
      expiresAt: match.card.expiresAt,
    };
  }
}
