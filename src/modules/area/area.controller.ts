import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { AreaService } from './area.service';
import type { SubFilter } from './area.service';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Read-only, area-scoped analytics for an AREA_MANAGER. Every response is
 * limited to the manager's own province / region / district / tehsil and
 * contains aggregate figures only — no student personal information.
 */
@Controller('area')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.AREA_MANAGER)
export class AreaController {
  constructor(private readonly areaService: AreaService) {}

  @Get('me')
  getMyArea(@CurrentUser('sub') userId: string) {
    return this.areaService.getMyArea(userId);
  }

  @Get('analytics')
  getAnalytics(@CurrentUser('sub') userId: string) {
    return this.areaService.getAnalytics(userId);
  }

  @Get('franchise')
  getFranchise(@CurrentUser('sub') userId: string) {
    return this.areaService.getFranchiseForUser(userId);
  }

  @Post('franchise/invite')
  invite(
    @CurrentUser('sub') userId: string,
    @Body('email') email: string,
  ) {
    const to = (email || '').trim();
    if (!EMAIL_RE.test(to)) {
      throw new BadRequestException('Enter a valid email address');
    }

    return this.areaService.invite(userId, to);
  }

  @Post('franchise/payout-request')
  requestPayout(
    @CurrentUser('sub') userId: string,
    @Body()
    body: {
      amount: number;
      bankName: string;
      accountNumber: string;
      accountHolderName: string;
    },
  ) {
    return this.areaService.requestFranchisePayout(userId, body.amount, body);
  }

  @Post('franchise/payout-request/:id/confirm')
  confirmPayout(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
  ) {
    return this.areaService.confirmFranchisePayout(userId, id);
  }

  @Get('sub-areas')
  listSubAreas(
    @CurrentUser('sub') userId: string,
    @Query() query: SubFilter,
  ) {
    return this.areaService.listSubAreas(userId, this.pickFilter(query));
  }

  @Get('companies')
  listCompanies(
    @CurrentUser('sub') userId: string,
    @Query() query: SubFilter & { search?: string },
  ) {
    return this.areaService.listCompanies(
      userId,
      this.pickFilter(query),
      query.search,
    );
  }

  @Get('schools')
  listSchools(
    @CurrentUser('sub') userId: string,
    @Query() query: SubFilter & { search?: string },
  ) {
    return this.areaService.listSchools(
      userId,
      this.pickFilter(query),
      query.search,
    );
  }

  @Get('schools/:id')
  getSchool(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
  ) {
    return this.areaService.getSchoolAggregate(userId, id);
  }

  private pickFilter(query: SubFilter): SubFilter {
    return {
      region: query.region || undefined,
      district: query.district || undefined,
      tehsil: query.tehsil || undefined,
    };
  }
}
