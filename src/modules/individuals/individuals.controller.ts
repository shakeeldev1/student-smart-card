import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AssignFranchiseDto } from '../../common/dto/assign-franchise.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Multer } from 'multer';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { IndividualsService } from './individuals.service';
import { CreateIndividualApplicationDto } from './dto/create-individual-application.dto';
import { UpdateIndividualApplicationDto } from './dto/update-individual-application.dto';
import { AdminUpdateIndividualDto } from './dto/admin-update-individual.dto';
import { IndividualChangeRequestDto } from './dto/individual-change-request.dto';
import { UpdateCardAdminDto } from '../cards/dto/update-card-admin.dto';
import type { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import {
  RejectIndividualApplicationDto,
  RequestChangesIndividualApplicationDto,
} from './dto/review-individual-application.dto';
import { VerifyIndividualCardDto } from './dto/verify-individual-card.dto';
import { ApplicationStatus } from '../students/enums/application-status.enum';

@Controller('individuals')
@UseGuards(JwtAuthGuard, RolesGuard)
export class IndividualsController {
  constructor(private readonly individualsService: IndividualsService) {}

  @Post()
  @Roles(UserRole.INDIVIDUAL)
  create(
    @CurrentUser('sub') userId: string,
    @Body() dto: CreateIndividualApplicationDto,
  ) {
    return this.individualsService.create(userId, dto);
  }

  @Get('me')
  @Roles(UserRole.INDIVIDUAL)
  findMine(@CurrentUser('sub') userId: string) {
    return this.individualsService.findMine(userId);
  }

  @Patch('me')
  @Roles(UserRole.INDIVIDUAL)
  updateMine(
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateIndividualApplicationDto,
  ) {
    return this.individualsService.updateMine(userId, dto);
  }

  @Post('me/photo')
  @Roles(UserRole.INDIVIDUAL)
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const allowed = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowed.includes(file.mimetype)) {
          cb(
            new BadRequestException('Only JPG, PNG, and WEBP images are allowed'),
            false,
          );
          return;
        }
        cb(null, true);
      },
    }),
  )
  uploadMyPhoto(
    @CurrentUser('sub') userId: string,
    @UploadedFile() file: Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('No photo file was provided');
    }
    return this.individualsService.uploadMyPhoto(userId, file);
  }

  @Post('me/card/send-verification-email')
  @Roles(UserRole.INDIVIDUAL)
  sendCardVerificationEmail(@CurrentUser('sub') userId: string) {
    return this.individualsService.sendCardVerificationEmail(userId);
  }

  @Post('me/card/verify')
  @Roles(UserRole.INDIVIDUAL)
  verifyCard(
    @CurrentUser('sub') userId: string,
    @Body() dto: VerifyIndividualCardDto,
  ) {
    return this.individualsService.verifyCard(userId, dto.code);
  }

  // ---- Individual referral programme ----

  @Get('me/referral')
  @Roles(UserRole.INDIVIDUAL)
  getMyReferral(@CurrentUser('sub') userId: string) {
    return this.individualsService.getMyReferral(userId);
  }

  @Post('me/referral/payout-request')
  @Roles(UserRole.INDIVIDUAL)
  requestReferralPayout(
    @CurrentUser('sub') userId: string,
    @Body()
    body: {
      amount: number;
      bankName: string;
      accountNumber: string;
      accountHolderName: string;
    },
  ) {
    return this.individualsService.requestReferralPayout(userId, body.amount, {
      bankName: body.bankName,
      accountNumber: body.accountNumber,
      accountHolderName: body.accountHolderName,
    });
  }

  @Post('me/referral/payout-request/:id/confirm')
  @Roles(UserRole.INDIVIDUAL)
  confirmReferralPayout(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
  ) {
    return this.individualsService.confirmReferralPayout(userId, id);
  }

  @Get()
  @Roles(UserRole.OPERATOR, UserRole.EFU, UserRole.ADMIN)
  findAll(
    @Query('status') status?: ApplicationStatus,
    @Query('search') search?: string,
  ) {
    return this.individualsService.findAllAdmin({ status, search });
  }

  @Get(':id')
  @Roles(UserRole.OPERATOR, UserRole.EFU, UserRole.ADMIN)
  findOne(@Param('id') id: string) {
    return this.individualsService.findOneAdmin(id);
  }

  @Patch(':id/franchise')
  @Roles(UserRole.ADMIN)
  assignFranchise(@Param('id') id: string, @Body() dto: AssignFranchiseDto) {
    return this.individualsService.assignFranchise(id, dto.franchiseId);
  }

  /** Admin only: correct personal, contact, location or nominee details. */
  @Patch(':id')
  @Roles(UserRole.ADMIN)
  updateAdmin(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AdminUpdateIndividualDto,
  ) {
    return this.individualsService.updateAdmin({ userId: user.sub, role: user.role }, id, dto);
  }

  /** Holder asks to change identity, location or nominee details. An admin approves. */
  @Post('me/change-requests')
  @Roles(UserRole.INDIVIDUAL)
  requestMyChanges(@CurrentUser('sub') userId: string, @Body() dto: IndividualChangeRequestDto) {
    return this.individualsService.requestMyChanges(userId, dto);
  }

  /** The individual's own change requests, newest first, with status and review notes. */
  @Get('me/change-requests')
  @Roles(UserRole.INDIVIDUAL)
  listMyChangeRequests(@CurrentUser('sub') userId: string) {
    return this.individualsService.listMyChangeRequests(userId);
  }

  /** Admin only: replace an individual's photo. */
  @Post(':id/photo')
  @Roles(UserRole.ADMIN)
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const allowed = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowed.includes(file.mimetype)) {
          cb(
            new BadRequestException('Only JPG, PNG, and WEBP images are allowed'),
            false,
          );
          return;
        }
        cb(null, true);
      },
    }),
  )
  uploadPhotoAdmin(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @UploadedFile() file: Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('No photo file was provided');
    }
    return this.individualsService.uploadPhotoAdmin({ userId: user.sub, role: user.role }, id, file);
  }

  /** Admin only: correct the individual's smart card. */
  @Patch(':id/card')
  @Roles(UserRole.ADMIN)
  updateCardAdmin(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateCardAdminDto,
  ) {
    return this.individualsService.updateCardAsAdmin({ userId: user.sub, role: user.role }, id, dto);
  }

  @Patch(':id/approve')
  @Roles(UserRole.OPERATOR, UserRole.ADMIN)
  approve(@CurrentUser('sub') operatorId: string, @Param('id') id: string) {
    return this.individualsService.approve(operatorId, id);
  }

  @Patch(':id/reject')
  @Roles(UserRole.OPERATOR, UserRole.ADMIN)
  reject(
    @CurrentUser('sub') operatorId: string,
    @Param('id') id: string,
    @Body() dto: RejectIndividualApplicationDto,
  ) {
    return this.individualsService.reject(operatorId, id, dto.reason);
  }

  @Patch(':id/request-changes')
  @Roles(UserRole.OPERATOR, UserRole.ADMIN)
  requestChanges(
    @CurrentUser('sub') operatorId: string,
    @Param('id') id: string,
    @Body() dto: RequestChangesIndividualApplicationDto,
  ) {
    return this.individualsService.requestChanges(operatorId, id, dto.reason);
  }

  @Patch(':id/issue-certificate')
  @Roles(UserRole.OPERATOR, UserRole.ADMIN)
  issueCertificate(@Param('id') id: string) {
    return this.individualsService.issueCertificate(id);
  }
}
