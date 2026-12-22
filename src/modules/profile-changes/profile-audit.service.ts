import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  ProfileChangeAction,
  ProfileChangeLog,
} from './entities/profile-change-log.entity';
import {
  ChangeSet,
  ProfileEntityType,
  describeChangedFields,
} from './profile-changes.policy';
import {
  EMAIL_SERVICE,
  type EmailProvider,
} from '../email/interfaces/email-provider.interface';
import { notifySafely, resolveContactEmail } from '../email/notify.util';
import { UserRole } from '../users/enums/user-role.enum';
import { ConfigService } from '@nestjs/config';

/** The person whose profile changed. */
export interface HolderRef {
  id: string;
  fullName: string;
  email: string | null;
  userId: string | null;
}

/** The account that made a change. */
export interface ActorRef {
  userId: string | null;
  role: string;
}

/** The holder reference for a profile record (student, individual or employee). */
export function holderOf(entity: {
  id: string;
  fullName: string;
  email?: string | null;
  userId?: string | null;
}): HolderRef {
  return {
    id: entity.id,
    fullName: entity.fullName,
    email: entity.email ?? null,
    userId: entity.userId ?? null,
  };
}

/** How the holder is referred to in an email, by the role that made the change. */
const ACTOR_LABEL: Partial<Record<string, string>> = {
  [UserRole.SCHOOL]: 'your school',
  [UserRole.CORPORATE]: 'your company',
  [UserRole.ADMIN]: 'the Student Smart Card admin team',
  [UserRole.SUPER_ADMIN]: 'the Student Smart Card admin team',
  [UserRole.OPERATOR]: 'the Student Smart Card team',
  [UserRole.EFU]: 'the Student Smart Card team',
};

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Writes the profile audit trail and tells holders when someone else changed their
 * details. Emails name the fields that changed, never their old or new values.
 */
@Injectable()
export class ProfileAuditService {
  private readonly logger = new Logger(ProfileAuditService.name);

  constructor(
    @InjectRepository(ProfileChangeLog)
    private readonly logsRepository: Repository<ProfileChangeLog>,
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(EMAIL_SERVICE) private readonly email: EmailProvider,
    private readonly config: ConfigService,
  ) {}

  async record(entry: {
    entityType: ProfileEntityType;
    entityId: string;
    actor: ActorRef | null;
    action: ProfileChangeAction;
    changes: ChangeSet;
    note?: string | null;
  }): Promise<void> {
    await this.logsRepository.save(
      this.logsRepository.create({
        entityType: entry.entityType,
        entityId: entry.entityId,
        actorUserId: entry.actor?.userId ?? null,
        actorRole: entry.actor?.role ?? null,
        action: entry.action,
        changes: entry.changes,
        note: entry.note ?? null,
      }),
    );
  }

  /** Tells the holder that someone else changed their details. */
  async notifyHolderOfChanges(
    holder: HolderRef,
    changes: ChangeSet,
    actor: ActorRef,
  ): Promise<void> {
    if (Object.keys(changes).length === 0) return;
    const to = await resolveContactEmail(
      this.dataSource.manager,
      holder.email,
      holder.userId,
    );
    if (!to) return;
    const who = ACTOR_LABEL[actor.role] ?? 'the Student Smart Card team';
    const text = [
      `Hello ${holder.fullName},`,
      '',
      `${capitalise(who)} updated your details on Student Smart Card.`,
      `Changed: ${describeChangedFields(changes)}.`,
      '',
      'If you did not expect this change, please contact us.',
    ].join('\n');
    await notifySafely(this.logger, 'Profile change', () =>
      this.email.sendMail({
        to,
        subject: 'Your Student Smart Card details were updated',
        text,
      }),
    );
  }

  /**
   * Tells the admin team that a holder sent a change request, so it is reviewed
   * without anyone having to open the page first. Only the field names are sent.
   */
  async notifyAdminOfRequest(request: {
    entityType: ProfileEntityType;
    holderName: string;
    fields: ChangeSet;
    holderNote: string | null;
  }): Promise<void> {
    const to = this.config.get<string>('ADMIN_NOTIFICATION_EMAIL');
    if (!to) return;
    const lines = [
      `${request.holderName} (${request.entityType}) asked to change: ${describeChangedFields(request.fields)}.`,
    ];
    if (request.holderNote) {
      lines.push('', `Note from the holder: ${request.holderNote}`);
    }
    lines.push('', 'Review it in the admin portal under Profile Requests.');
    await notifySafely(this.logger, 'Profile change request', () =>
      this.email.sendMail({
        to,
        subject: `Profile change request: ${request.holderName}`,
        text: lines.join('\n'),
      }),
    );
  }

  /** Tells the holder whether their change request was approved or not. */
  async notifyHolderOfDecision(
    holder: HolderRef,
    decision: { approved: boolean; fields: string; reason: string | null },
  ): Promise<void> {
    const to = await resolveContactEmail(
      this.dataSource.manager,
      holder.email,
      holder.userId,
    );
    if (!to) return;
    const lines = [
      `Hello ${holder.fullName},`,
      '',
      decision.approved
        ? `Your request to change ${decision.fields} was approved and is now on your record.`
        : `Your request to change ${decision.fields} was not approved.`,
    ];
    if (!decision.approved && decision.reason) {
      lines.push('', `Reason: ${decision.reason}`);
    }
    await notifySafely(this.logger, 'Change request decision', () =>
      this.email.sendMail({
        to,
        subject: decision.approved
          ? 'Your change request was approved'
          : 'Your change request was not approved',
        text: lines.join('\n'),
      }),
    );
  }

  /** Newest first. Used by the admin history view. */
  history(
    entityType: ProfileEntityType,
    entityId: string,
    limit = 100,
  ): Promise<ProfileChangeLog[]> {
    return this.logsRepository.find({
      where: { entityType, entityId },
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }
}
