import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  EMAIL_SERVICE,
  type ApplicationDecision,
  type EmailProvider,
} from '../email/interfaces/email-provider.interface';
import { notifySafely, resolveContactEmail } from '../email/notify.util';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { CreateInternshipApplicationDto } from './dto/create-internship-application.dto';
import { InternshipApplication } from './entities/internship-application.entity';
import { InternshipApplicationStatus } from './enums/internship-application-status.enum';

export interface InternshipFilters {
  status?: InternshipApplicationStatus;
  search?: string;
}

export interface InternshipDocumentPaths {
  recentPhotographPath: string;
  studentCardInstitutionIdPath: string;
  academicCertificateTranscriptPath: string;
  recommendationLetterNocPath: string;
}

@Injectable()
export class InternshipsService {
  private readonly logger = new Logger(InternshipsService.name);

  constructor(
    @InjectRepository(InternshipApplication)
    private readonly internshipRepository: Repository<InternshipApplication>,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailProvider,
  ) {}

  async create(
    currentUser: JwtPayload,
    dto: CreateInternshipApplicationDto,
    documents: InternshipDocumentPaths,
  ): Promise<InternshipApplication> {
    const duplicate = await this.internshipRepository.findOne({
      where: { bFormOrCnicNo: dto.bFormOrCnicNo },
    });
    if (duplicate) {
      throw new ConflictException(
        'An internship application already exists for this B-Form/CNIC number',
      );
    }

    const application = this.internshipRepository.create({
      ...dto,
      ...documents,
      registeredByUserId: currentUser.sub,
      status: InternshipApplicationStatus.PENDING,
    });

    return this.internshipRepository.save(application);
  }

  async findAllForUser(
    currentUser: JwtPayload,
    filters: InternshipFilters = {},
  ): Promise<InternshipApplication[]> {
    const qb = this.internshipRepository.createQueryBuilder('application');

    if (
      currentUser.role !== UserRole.OPERATOR &&
      currentUser.role !== UserRole.ADMIN
    ) {
      qb.andWhere('application.registeredByUserId = :userId', {
        userId: currentUser.sub,
      });
    }

    if (filters.status) {
      qb.andWhere('application.status = :status', { status: filters.status });
    }

    if (filters.search) {
      qb.andWhere(
        `(application.fullName ILIKE :search
          OR application.fatherGuardianName ILIKE :search
          OR application.bFormOrCnicNo ILIKE :search
          OR application.studentRegistrationNo ILIKE :search
          OR application.institutionName ILIKE :search)`,
        { search: `%${filters.search}%` },
      );
    }

    qb.orderBy('application.createdAt', 'DESC');
    return qb.getMany();
  }

  async findOneForUser(
    currentUser: JwtPayload,
    id: string,
  ): Promise<InternshipApplication> {
    const application = await this.findByIdOrThrow(id);
    if (
      currentUser.role !== UserRole.OPERATOR &&
      currentUser.role !== UserRole.ADMIN &&
      application.registeredByUserId !== currentUser.sub
    ) {
      throw new ForbiddenException(
        'You do not have access to this internship application',
      );
    }
    return application;
  }

  async approve(operatorId: string, id: string): Promise<InternshipApplication> {
    const application = await this.findByIdOrThrow(id);
    application.status = InternshipApplicationStatus.APPROVED;
    application.reviewedByUserId = operatorId;
    application.reviewedAt = new Date();
    application.reviewNote = null;
    const saved = await this.internshipRepository.save(application);
    await this.notifyDecision(saved, 'approved', null);
    return saved;
  }

  async reject(
    operatorId: string,
    id: string,
    reason?: string,
  ): Promise<InternshipApplication> {
    const application = await this.findByIdOrThrow(id);
    application.status = InternshipApplicationStatus.REJECTED;
    application.reviewedByUserId = operatorId;
    application.reviewedAt = new Date();
    application.reviewNote = reason ?? null;
    const saved = await this.internshipRepository.save(application);
    await this.notifyDecision(saved, 'rejected', saved.reviewNote);
    return saved;
  }

  async requestChanges(
    operatorId: string,
    id: string,
    reason: string,
  ): Promise<InternshipApplication> {
    const application = await this.findByIdOrThrow(id);
    application.status = InternshipApplicationStatus.CHANGES_REQUESTED;
    application.reviewedByUserId = operatorId;
    application.reviewedAt = new Date();
    application.reviewNote = reason;
    const saved = await this.internshipRepository.save(application);
    await this.notifyDecision(saved, 'changes_requested', saved.reviewNote);
    return saved;
  }

  /** Tells the applicant the outcome of a review. A failed send never fails the review. */
  private async notifyDecision(
    application: InternshipApplication,
    decision: ApplicationDecision,
    reason: string | null,
  ): Promise<void> {
    await notifySafely(this.logger, 'Internship decision', async () => {
      const to = await resolveContactEmail(
        this.internshipRepository.manager,
        application.emailAddress,
        null,
      );
      if (!to) return;
      await this.emailService.sendApplicationDecisionEmail(to, {
        name: application.fullName,
        applicationLabel: 'internship application',
        decision,
        reason,
      });
    });
  }

  private async findByIdOrThrow(id: string): Promise<InternshipApplication> {
    const application = await this.internshipRepository.findOne({
      where: { id },
    });
    if (!application) {
      throw new NotFoundException('Internship application not found');
    }
    return application;
  }
}
