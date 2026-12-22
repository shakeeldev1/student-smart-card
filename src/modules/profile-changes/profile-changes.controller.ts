import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { ProfileChangeStatus } from './entities/profile-change-request.entity';
import { ProfileAuditService } from './profile-audit.service';
import { ProfileChangeRequestsService } from './profile-change-requests.service';
import { ProfileEntityType } from './profile-changes.policy';
import { ReviewChangeRequestDto } from './dto/review-change-request.dto';

const ENTITY_TYPES: readonly ProfileEntityType[] = ['student', 'individual', 'employee'];

/** Admin and operator review of holder change requests, and the profile history. */
@Controller('profile-changes')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN, UserRole.OPERATOR)
export class ProfileChangesController {
  constructor(
    private readonly requests: ProfileChangeRequestsService,
    private readonly audit: ProfileAuditService,
  ) {}

  /** Count of requests awaiting review, for the admin navigation badge. */
  @Get('admin/pending-count')
  async pendingCount() {
    return { count: await this.requests.countPending() };
  }

  @Get('admin')
  list(@Query('status') status?: string) {
    const value = (Object.values(ProfileChangeStatus) as string[]).includes(status ?? '')
      ? (status as ProfileChangeStatus)
      : ProfileChangeStatus.PENDING;
    return this.requests.list(value);
  }

  @Patch('admin/:id/approve')
  approve(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ReviewChangeRequestDto,
  ) {
    return this.requests.approve(id, { userId: user.sub, role: user.role }, dto.note);
  }

  @Patch('admin/:id/reject')
  reject(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ReviewChangeRequestDto,
  ) {
    return this.requests.reject(id, { userId: user.sub, role: user.role }, dto.note);
  }

  @Get('admin/history/:entityType/:entityId')
  history(@Param('entityType') entityType: string, @Param('entityId') entityId: string) {
    if (!ENTITY_TYPES.includes(entityType as ProfileEntityType)) {
      throw new BadRequestException('Unknown profile type');
    }
    return this.audit.history(entityType as ProfileEntityType, entityId);
  }
}
