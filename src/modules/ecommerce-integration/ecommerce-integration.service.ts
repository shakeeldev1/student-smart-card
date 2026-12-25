import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Card } from '../cards/entities/card.entity';
import { CardStatus } from '../cards/enums/card-status.enum';
import { IndividualCard } from '../individuals/entities/individual-card.entity';
import { EmployeeCard } from '../corporate/entities/employee-card.entity';
import { User } from '../users/entities/user.entity';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { Employee } from '../corporate/entities/employee.entity';
import { AccountProfileResponseDto } from './dto/account-profile-response.dto';
import { CardHolderProfileResponseDto } from './dto/card-holder-profile-response.dto';
import { coverageForVariant } from '../../common/insurance/coverage.util';

/**
 * The status a partner should act on. A card whose expiry date has passed is
 * reported as EXPIRED even if its stored status still says ACTIVE, so an
 * expired card can never look usable to a partner.
 */
function effectiveStatus(card: {
  status: CardStatus;
  expiresAt: Date | null;
}): CardStatus {
  if (
    card.status === CardStatus.ACTIVE &&
    card.expiresAt &&
    new Date(card.expiresAt).getTime() < Date.now()
  ) {
    return CardStatus.EXPIRED;
  }
  return card.status;
}

/** Why a card has no profile. Sent to SSC as `errorCode` on the 404 response. */
export type CardUnavailableReason =
  | 'CARD_NOT_FOUND'
  | 'CARD_NOT_ACTIVATED'
  | 'CARD_SUSPENDED'
  | 'CARD_UNAVAILABLE';

/** Only active and expired cards get a profile. Suspended and pending cards get 404. */
function isServableStatus(status: CardStatus): boolean {
  return status === CardStatus.ACTIVE || status === CardStatus.EXPIRED;
}

/**
 * Read-only lookups for the e-commerce integration (SSC). Deliberately kept
 * separate from CardsService/StudentsService/IndividualsService so this new
 * integration surface cannot affect any existing behavior in this app.
 */
@Injectable()
export class EcommerceIntegrationService {
  constructor(
    @InjectRepository(Card)
    private readonly cardsRepository: Repository<Card>,
    @InjectRepository(IndividualCard)
    private readonly individualCardsRepository: Repository<IndividualCard>,
    @InjectRepository(EmployeeCard)
    private readonly employeeCardsRepository: Repository<EmployeeCard>,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @InjectRepository(Student)
    private readonly studentsRepository: Repository<Student>,
    @InjectRepository(Individual)
    private readonly individualsRepository: Repository<Individual>,
    @InjectRepository(Employee)
    private readonly employeesRepository: Repository<Employee>,
  ) {}

  /**
   * Looks up a *holder account* by email so SSC can import it into the store
   * (the holder proves ownership with an OTP SSC sends to this same email;
   * no password is ever shared across sites). Only card-holder accounts
   * (student / individual / employee) are importable  staff, school,
   * company, area and admin accounts return null. When the holder has an
   * active card, its number is included so SSC can also pull the full card
   * profile and link the card in one step.
   */
  async getImportableAccountByEmail(
    email: string,
  ): Promise<AccountProfileResponseDto | null> {
    const user = await this.usersRepository.findOne({
      where: { email: email.toLowerCase() },
    });
    if (!user) {
      return null;
    }

    const individual = await this.individualsRepository.findOne({
      where: { userId: user.id },
    });
    if (individual) {
      const card = await this.individualCardsRepository.findOne({
        where: { individualId: individual.id, status: CardStatus.ACTIVE },
        order: { issuedAt: 'DESC' },
      });
      return {
        email: individual.email ?? user.email,
        fullName: individual.fullName,
        holderType: 'individual',
        contactNumber: individual.contactNumber ?? null,
        bloodGroup: individual.bloodGroup ?? null,
        activeCardNumber: card?.cardNumber ?? null,
      };
    }

    const student = await this.studentsRepository.findOne({
      where: { userId: user.id },
    });
    if (student) {
      const card = await this.cardsRepository.findOne({
        where: { studentId: student.id, status: CardStatus.ACTIVE },
        order: { issuedAt: 'DESC' },
      });
      return {
        email: student.email ?? user.email,
        fullName: student.fullName,
        holderType: 'student',
        contactNumber: student.contactNumber ?? null,
        bloodGroup: student.bloodGroup ?? null,
        activeCardNumber: card?.cardNumber ?? null,
      };
    }

    const employee = await this.employeesRepository.findOne({
      where: { userId: user.id },
    });
    if (employee) {
      const card = await this.employeeCardsRepository.findOne({
        where: { employeeId: employee.id, status: CardStatus.ACTIVE },
        order: { issuedAt: 'DESC' },
      });
      return {
        email: employee.email ?? user.email,
        fullName: employee.fullName,
        holderType: 'employee',
        contactNumber: employee.contactNumber ?? null,
        bloodGroup: employee.bloodGroup ?? null,
        activeCardNumber: card?.cardNumber ?? null,
      };
    }

    // A real account, but not a card holder (staff/school/company/area) — not importable.
    return null;
  }

  /**
   * Why a card has no profile. Called only after getActiveCardHolderProfile returned
   * null, so SSC can show the holder the right message instead of a generic 404.
   */
  async getUnavailableReason(cardNumber: string): Promise<CardUnavailableReason> {
    const card =
      (await this.cardsRepository.findOne({ where: { cardNumber } })) ??
      (await this.individualCardsRepository.findOne({ where: { cardNumber } })) ??
      (await this.employeeCardsRepository.findOne({ where: { cardNumber } }));
    if (!card) {
      return 'CARD_NOT_FOUND';
    }
    const status = effectiveStatus(card);
    if (status === CardStatus.PENDING_VERIFICATION) {
      return 'CARD_NOT_ACTIVATED';
    }
    if (status === CardStatus.SUSPENDED) {
      return 'CARD_SUSPENDED';
    }
    return 'CARD_UNAVAILABLE';
  }

  async getActiveCardHolderProfile(
    cardNumber: string,
  ): Promise<CardHolderProfileResponseDto | null> {
    const studentCard = await this.cardsRepository.findOne({
      where: { cardNumber },
      relations: { student: { institution: true, section: true } },
    });

    if (studentCard) {
      const status = effectiveStatus(studentCard);
      if (!isServableStatus(status) || !studentCard.student) {
        return null;
      }
      const student = studentCard.student;

      return {
        cardNumber: studentCard.cardNumber,
        holderId: student.id,
        province: student.province ?? null,
        district: student.district ?? null,
        cardStatus: status,
        holderType: 'student',
        institutionId: student.institution?.id ?? null,
        franchiseId: student.institution?.franchiseId ?? null,
        fullName: student.fullName,
        email: student.email,
        contactNumber: student.contactNumber,
        dateOfBirth: student.dateOfBirth,
        gender: student.gender,
        photoUrl: student.photoUrl,
        // Parent-registered students have no institution row, only the
        // free-text school name they typed.
        institutionName:
          student.institution?.name ?? student.institutionNameFreeText ?? null,
        className: student.className,
        issuedAt: studentCard.issuedAt,
        expiresAt: studentCard.expiresAt,
        institutionVerified: Boolean(student.institution),
        institutionLogoUrl: student.institution?.logoUrl ?? null,
        sectionName: student.section?.name ?? null,
        rollNumber: student.rollNumber,
        productVariant: student.productVariant ?? null,
        coverageAmount: coverageForVariant(student.productVariant),
        membership: student.planOptIn === false,
        fatherName: student.fatherName ?? null,
        bFormNumber: student.bFormNumber ?? null,
        cnicNumber: null,
        address: student.guardianAddress ?? null,
        city: student.guardianCity ?? null,
        guardianName: student.guardianName ?? null,
        guardianRelationship: student.guardianRelationship ?? null,
        guardianMobile: student.guardianMobile ?? null,
        nomineeName: null,
        nomineeRelationship: null,
        nomineeMobile: null,
        institutionAddress: student.institution?.address ?? null,
        institutionCity: student.institution?.city ?? null,
        institutionContact: student.institution?.contactNumber ?? null,
      };
    }

    const individualCard = await this.individualCardsRepository.findOne({
      where: { cardNumber },
      relations: { individual: { user: true } },
    });

    if (individualCard) {
      const status = effectiveStatus(individualCard);
      if (!isServableStatus(status) || !individualCard.individual) {
        return null;
      }
      const individual = individualCard.individual;

      return {
        cardNumber: individualCard.cardNumber,
        holderId: individual.id,
        province: individual.province ?? null,
        district: individual.district ?? null,
        cardStatus: status,
        holderType: 'individual',
        institutionId: null,
        franchiseId: individual.rootFranchiseId ?? null,
        fullName: individual.fullName,
        email: individual.email ?? individual.user?.email ?? null,
        contactNumber: individual.contactNumber,
        dateOfBirth: individual.dateOfBirth,
        gender: individual.gender,
        photoUrl: individual.photoUrl,
        institutionName: null,
        className: null,
        issuedAt: individualCard.issuedAt,
        expiresAt: individualCard.expiresAt,
        institutionVerified: false,
        institutionLogoUrl: null,
        sectionName: null,
        rollNumber: null,
        productVariant: individual.productVariant ?? null,
        coverageAmount: coverageForVariant(individual.productVariant),
        membership: individual.planOptIn === false,
        fatherName: individual.fatherName ?? null,
        bFormNumber: null,
        cnicNumber: individual.cnicNumber ?? null,
        address: individual.address ?? null,
        city: individual.city ?? null,
        guardianName: null,
        guardianRelationship: null,
        guardianMobile: null,
        nomineeName: individual.nomineeName ?? null,
        nomineeRelationship: individual.nomineeRelationship ?? null,
        nomineeMobile: individual.nomineeMobile ?? null,
        institutionAddress: null,
        institutionCity: null,
        institutionContact: null,
      };
    }

    const employeeCard = await this.employeeCardsRepository.findOne({
      where: { cardNumber },
      relations: { employee: { company: true, user: true } },
    });

    if (employeeCard) {
      const status = effectiveStatus(employeeCard);
      if (!isServableStatus(status) || !employeeCard.employee) {
        return null;
      }
      const employee = employeeCard.employee;

      return {
        cardNumber: employeeCard.cardNumber,
        holderId: employee.id,
        province: employee.province ?? null,
        district: employee.district ?? null,
        cardStatus: status,
        holderType: 'employee',
        institutionId: null,
        franchiseId: null,
        fullName: employee.fullName,
        email: employee.email ?? employee.user?.email ?? null,
        contactNumber: employee.contactNumber,
        dateOfBirth: employee.dateOfBirth,
        gender: employee.gender,
        photoUrl: employee.photoUrl,
        institutionName: null,
        className: null,
        issuedAt: employeeCard.issuedAt,
        expiresAt: employeeCard.expiresAt,
        institutionVerified: false,
        institutionLogoUrl: null,
        sectionName: null,
        rollNumber: null,
        productVariant: employee.productVariant ?? null,
        coverageAmount: coverageForVariant(employee.productVariant),
        membership: employee.planOptIn === false,
        fatherName: employee.fatherOrHusbandName ?? null,
        bFormNumber: null,
        cnicNumber: employee.cnicNumber ?? null,
        address: null,
        city: null,
        guardianName: null,
        guardianRelationship: null,
        guardianMobile: null,
        nomineeName: employee.nomineeName ?? null,
        nomineeRelationship: employee.nomineeRelationship ?? null,
        nomineeMobile: employee.nomineeMobile ?? null,
        institutionAddress: null,
        institutionCity: null,
        institutionContact: null,
        companyName: employee.company?.name ?? null,
        employeeCode: employee.employeeCode ?? null,
        designation: employee.designation ?? null,
        department: employee.department ?? null,
        branchLocation: employee.branchLocation ?? null,
      };
    }

    return null;
  }
}
