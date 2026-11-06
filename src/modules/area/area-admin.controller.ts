import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { AreaLevel } from './enums/area-level.enum';
import { AreaService } from './area.service';
import { CreateAreaManagerDto } from './dto/create-area-manager.dto';
import { UpdateAreaManagerDto } from './dto/update-area-manager.dto';

/**
 * Admin provisioning of area managers. Admins create a manager, assign the
 * area, and the account receives a password-setup link by email.
 */
@Controller('admin/area-managers')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AreaAdminController {
  constructor(private readonly areaService: AreaService) {}

  @Get()
  list() {
    return this.areaService.listAreaManagers();
  }

  // Static routes before the ':id' routes so they aren't captured as an id.
  @Get('commission')
  getCommission() {
    return this.areaService.getCommissionSettings();
  }

  @Patch('commission')
  setCommission(
    @CurrentUser('sub') adminId: string,
    @Body()
    body: {
      commissionPerIndividual?: number;
      commissionPerStudent?: number;
      commissionPerEmployee?: number;
      areaCommissionPerStudent?: number;
      areaCommissionPerEmployee?: number;
      referralRewardPerIndividual?: number;
      referralRewardPerDistrict?: number;
    },
  ) {
    return this.areaService.setCommission(adminId, {
      commissionPerIndividual: body.commissionPerIndividual,
      commissionPerStudent: body.commissionPerStudent,
      commissionPerEmployee: body.commissionPerEmployee,
      areaCommissionPerStudent: body.areaCommissionPerStudent,
      areaCommissionPerEmployee: body.areaCommissionPerEmployee,
      referralRewardPerIndividual: body.referralRewardPerIndividual,
      referralRewardPerDistrict: body.referralRewardPerDistrict,
    });
  }

  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateAreaManagerDto) {
    if (dto.level === AreaLevel.COUNTRY && user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only a super admin can create the country-level franchise.');
    }
    return this.areaService.createAreaManager(dto);
  }

  @Get(':id/details')
  managerDetails(@Param('id') id: string) {
    return this.areaService.getManagerDetailsForAdmin(id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateAreaManagerDto,
  ) {
    if (dto.level === AreaLevel.COUNTRY && user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only a super admin can set the country-level franchise.');
    }
    return this.areaService.updateAreaManager(id, dto);
  }

  @Post(':id/resend-setup')
  resend(@Param('id') id: string) {
    return this.areaService.resendSetup(id);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.areaService.removeAreaManager(id);
  }
}
