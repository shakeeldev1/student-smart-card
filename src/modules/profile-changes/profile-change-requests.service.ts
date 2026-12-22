import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { Multer } from 'multer';
import {
  ProfileChangeRequest,
  ProfileChangeStatus,
} from './entities/profile-change-request.entity';
import { ProfileAuditService, holderOf, type ActorRef } from './profile-audit.service';
import {
  HOLDER_REQUEST_FIELDS,
  PHOTO_FIELDS,
  ChangeSet,
  ProfileEntityType,
  diffFields,
  fieldLabel,
  pickDefined,
} from './profile-changes.policy';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { Employee } from '../corporate/entities/employee.entity';
import { CloudinaryService } from '../cloudinary/cloudinary.service';

/** A profile record as this service sees it: the shared fields plus any others. */
export type ProfileRecord = {
  id: string;
  fullName: string;
  email?: string | null;
  userId?: string | null;
  photoUrl: string | null;
  photoPublicId: string | null;
} & Record<string, unknown>;

/** View an entity instance as a profile record for this service. */
export function asProfileRecord(entity: object): ProfileRecord {
  return entity as ProfileRecord;
}

const PHOTO_FOLDER = 'student-smart-card/applicant-photos';

/** One row of the admin review list. */
export interface ProfileChangeRequestRow {
  id: string;
  entityType: ProfileEntityType;
  holderName: string;
  holderNote: string | null;
  status: ProfileChangeStatus;
  createdAt: Date;
  reviewedAt: Date | null;
  reviewNote: string | null;
  changes: ChangeSet;
}

/** One of the holder's own requests, as shown on their profile page. */
export interface HolderChangeRequestRow {
  id: string;
  status: ProfileChangeStatus;
  holderNote: string | null;
  createdAt: Date;
  reviewedAt: Date | null;
  reviewNote: string | null;
  fields: string[];
}

/** Human wording for the fields in a change, e.g. `photo, contact number`. */
function describeFields(changes: ChangeSet): string {
  const names = Object.keys(changes).map((key) =>
    key === 'photoUrl' ? 'photo' : fieldLabel(key).toLowerCase(),
  );
  return names.length ? names.join(', ') : 'your details';
}

/**
 * Holder change requests for identity, coverage and photo details. Nothing changes on
 * the profile until an admin approves the request. Approval applies only the allow-listed
 * fields, and replaces the photo in storage when one was approved.
 */
@Injectable()
export class ProfileChangeRequestsService {
  private readonly logger = new Logger(ProfileChangeRequestsService.name);

  constructor(
    @InjectRepository(ProfileChangeRequest)
    private readonly requestsRepository: Repository<ProfileChangeRequest>,
    @InjectRepository(Student)
    private readonly studentsRepository: Repository<Student>,
    @InjectRepository(Individual)
    private readonly individualsRepository: Repository<Individual>,
    @InjectRepository(Employee)
    private readonly employeesRepository: Repository<Employee>,
    private readonly audit: ProfileAuditService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  /** Holder asks to change identity or coverage fields. Unknown fields are dropped. */
  async submitFields(params: {
    entityType: ProfileEntityType;
    entity: ProfileRecord;
    actor: ActorRef & { userId: string };
    fields: Record<string, unknown>;
    holderNote?: string | null;
  }): Promise<ProfileChangeRequest> {
    const proposed = pickDefined(params.fields, HOLDER_REQUEST_FIELDS[params.entityType]);
    if (Object.keys(proposed).length === 0) {
      throw new BadRequestException('Choose at least one detail to change');
    }
    return this.submit({ ...params, proposed });
  }

  /** Holder asks to replace their photo. The file is stored now and kept until a decision. */
  async submitPhoto(params: {
    entityType: ProfileEntityType;
    entity: ProfileRecord;
    actor: ActorRef & { userId: string };
    file: Multer.File;
  }): Promise<ProfileChangeRequest> {
    const uploaded = await this.cloudinary.uploadBuffer(
      params.file.buffer,
      PHOTO_FOLDER,
      params.file.originalname,
    );
    try {
      return await this.submit({
        entityType: params.entityType,
        entity: params.entity,
        actor: params.actor,
        proposed: { photoUrl: uploaded.url, photoPublicId: uploaded.publicId },
      });
    } catch (error) {
      await this.destroyPhotoSafely(uploaded.publicId);
      throw error;
    }
  }

  private async submit(params: {
    entityType: ProfileEntityType;
    entity: ProfileRecord;
    actor: ActorRef & { userId: string };
    proposed: Record<string, unknown>;
    holderNote?: string | null;
  }): Promise<ProfileChangeRequest> {
    const pending = await this.requestsRepository.findOne({
      where: {
        entityType: params.entityType,
        entityId: params.entity.id,
        status: ProfileChangeStatus.PENDING,
      },
    });
    if (pending) {
      throw new ConflictException(
        'You already have a change request waiting for review. Wait for the decision before sending another.',
      );
    }

    const changes = diffFields(params.entity, params.proposed, Object.keys(params.proposed));
    if (Object.keys(changes).length === 0) {
      throw new BadRequestException('These details are already on your record');
    }

    const saved = await this.requestsRepository.save(
      this.requestsRepository.create({
        entityType: params.entityType,
        entityId: params.entity.id,
        requestedByUserId: params.actor.userId,
        proposed: params.proposed,
        holderNote: params.holderNote ?? null,
        status: ProfileChangeStatus.PENDING,
      }),
    );
    await this.audit.record({
      entityType: params.entityType,
      entityId: params.entity.id,
      actor: params.actor,
      action: 'change_requested',
      changes,
      note: params.holderNote ?? null,
    });
    await this.audit.notifyAdminOfRequest({
      entityType: params.entityType,
      holderName: params.entity.fullName,
      fields: changes,
      holderNote: params.holderNote ?? null,
    });
    return saved;
  }

  /** How many requests are waiting for a decision. Drives the admin nav badge. */
  countPending(): Promise<number> {
    return this.requestsRepository.count({
      where: { status: ProfileChangeStatus.PENDING },
    });
  }

  /** The holder's own requests, newest first, with status and any review note. */
  async listOwn(
    entityType: ProfileEntityType,
    entityId: string,
    limit = 20,
  ): Promise<HolderChangeRequestRow[]> {
    const rows = await this.requestsRepository.find({
      where: { entityType, entityId },
      order: { createdAt: 'DESC' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      holderNote: row.holderNote,
      createdAt: row.createdAt,
      reviewedAt: row.reviewedAt,
      reviewNote: row.reviewNote,
      fields: Object.keys(row.proposed)
        .filter((key) => key !== 'photoPublicId')
        .map((key) => (key === 'photoUrl' ? 'Photo' : fieldLabel(key))),
    }));
  }

  /** Pending (or any status) requests, with the current values beside the proposed ones. */
  async list(status: ProfileChangeStatus = ProfileChangeStatus.PENDING) {
    const rows = await this.requestsRepository.find({
      where: { status },
      order: { createdAt: 'ASC' },
      take: 200,
    });
    const out: ProfileChangeRequestRow[] = [];
    for (const row of rows) {
      const entity = await this.findEntity(row.entityType, row.entityId);
      out.push({
        id: row.id,
        entityType: row.entityType,
        holderName: entity?.fullName ?? 'Unknown',
        holderNote: row.holderNote,
        status: row.status,
        createdAt: row.createdAt,
        reviewedAt: row.reviewedAt,
        reviewNote: row.reviewNote,
        changes: entity
          ? diffFields(entity, row.proposed, Object.keys(row.proposed))
          : {},
      });
    }
    return out;
  }

  async approve(
    requestId: string,
    reviewer: ActorRef,
    reviewNote?: string | null,
  ): Promise<ProfileChangeRequest> {
    const request = await this.findPendingOrThrow(requestId);
    const entity = await this.loadEntity(request.entityType, request.entityId);

    const applied = pickDefined(request.proposed, [
      ...HOLDER_REQUEST_FIELDS[request.entityType],
      ...PHOTO_FIELDS,
    ]);
    const changes = diffFields(entity, applied, Object.keys(applied));
    const previousPhoto = entity.photoPublicId;

    Object.assign(entity, applied);
    await this.repoFor(request.entityType).save(entity);

    request.status = ProfileChangeStatus.APPROVED;
    request.reviewedByUserId = reviewer.userId;
    request.reviewedAt = new Date();
    request.reviewNote = reviewNote ?? null;
    const saved = await this.requestsRepository.save(request);

    if (
      typeof applied.photoPublicId === 'string' &&
      previousPhoto &&
      previousPhoto !== applied.photoPublicId
    ) {
      await this.destroyPhotoSafely(previousPhoto);
    }

    await this.audit.record({
      entityType: request.entityType,
      entityId: request.entityId,
      actor: reviewer,
      action: 'change_approved',
      changes,
      note: reviewNote ?? null,
    });
    await this.audit.notifyHolderOfDecision(holderOf(entity), {
      approved: true,
      fields: describeFields(changes),
      reason: null,
    });
    return saved;
  }

  async reject(
    requestId: string,
    reviewer: ActorRef,
    reason?: string | null,
  ): Promise<ProfileChangeRequest> {
    const request = await this.findPendingOrThrow(requestId);
    const entity = await this.loadEntity(request.entityType, request.entityId);

    request.status = ProfileChangeStatus.REJECTED;
    request.reviewedByUserId = reviewer.userId;
    request.reviewedAt = new Date();
    request.reviewNote = reason ?? null;
    const saved = await this.requestsRepository.save(request);

    // The photo that was waiting for approval is not used, so remove it from storage.
    if (typeof request.proposed.photoPublicId === 'string') {
      await this.destroyPhotoSafely(request.proposed.photoPublicId);
    }

    const applied = pickDefined(request.proposed, [
      ...HOLDER_REQUEST_FIELDS[request.entityType],
      ...PHOTO_FIELDS,
    ]);
    const changes = diffFields(entity, applied, Object.keys(applied));
    await this.audit.record({
      entityType: request.entityType,
      entityId: request.entityId,
      actor: reviewer,
      action: 'change_rejected',
      changes,
      note: reason ?? null,
    });
    await this.audit.notifyHolderOfDecision(holderOf(entity), {
      approved: false,
      fields: describeFields(changes),
      reason: reason ?? null,
    });
    return saved;
  }

  private async findPendingOrThrow(id: string): Promise<ProfileChangeRequest> {
    const request = await this.requestsRepository.findOne({ where: { id } });
    if (!request) {
      throw new NotFoundException('Change request not found');
    }
    if (request.status !== ProfileChangeStatus.PENDING) {
      throw new ConflictException('This change request has already been reviewed');
    }
    return request;
  }

  private repoFor(type: ProfileEntityType): Repository<ProfileRecord> {
    const repos: Record<ProfileEntityType, Repository<ProfileRecord>> = {
      student: this.studentsRepository as unknown as Repository<ProfileRecord>,
      individual: this.individualsRepository as unknown as Repository<ProfileRecord>,
      employee: this.employeesRepository as unknown as Repository<ProfileRecord>,
    };
    return repos[type];
  }

  private async findEntity(
    type: ProfileEntityType,
    id: string,
  ): Promise<ProfileRecord | null> {
    return this.repoFor(type).findOne({ where: { id } });
  }

  private async loadEntity(type: ProfileEntityType, id: string): Promise<ProfileRecord> {
    const entity = await this.findEntity(type, id);
    if (!entity) {
      throw new NotFoundException('The profile for this request no longer exists');
    }
    return entity;
  }

  private async destroyPhotoSafely(publicId: string): Promise<void> {
    try {
      await this.cloudinary.destroy(publicId);
    } catch (error) {
      this.logger.error(`Could not remove photo ${publicId}: ${(error as Error).message}`);
    }
  }
}
