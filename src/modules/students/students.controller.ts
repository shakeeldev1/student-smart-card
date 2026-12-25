import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Multer } from 'multer';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import type { JwtPayload } from '../../common/interfaces/jwt-payload.interface';
import { StudentsService } from './students.service';
import { CreateStudentDto } from './dto/create-student.dto';
import { UpdateStudentDto } from './dto/update-student.dto';
import { StudentChangeRequestDto } from './dto/student-change-request.dto';
import { UpdateCardAdminDto } from '../cards/dto/update-card-admin.dto';
import { PromoteStudentsDto } from './dto/promote-students.dto';
import { UpdateOwnStudentProfileDto } from './dto/update-own-student-profile.dto';
import {
  RejectStudentDto,
  RequestChangesStudentDto,
} from './dto/review-student.dto';
import { ApplicationStatus } from './enums/application-status.enum';

@Controller('students')
@UseGuards(JwtAuthGuard)
export class StudentsController {
  constructor(private readonly studentsService: StudentsService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles(UserRole.SCHOOL)
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateStudentDto) {
    return this.studentsService.create(user, dto);
  }

  @Post('promote')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SCHOOL)
  @HttpCode(HttpStatus.OK)
  promote(@CurrentUser() user: JwtPayload, @Body() dto: PromoteStudentsDto) {
    return this.studentsService.promoteStudents(user, dto);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SCHOOL,
    UserRole.OPERATOR,
    UserRole.EFU,
    UserRole.ADMIN,
  )
  findAll(
    @CurrentUser() user: JwtPayload,
    @Query('status') status?: ApplicationStatus,
    @Query('certificateStatus') certificateStatus?: 'issued' | 'not_issued',
    @Query('search') search?: string,
    @Query('institutionId') institutionId?: string,
    @Query('classId') classId?: string,
    @Query('sectionId') sectionId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.studentsService.findAllForUser(user, {
      status,
      certificateStatus,
      search,
      institutionId,
      classId,
      sectionId,
      startDate,
      endDate,
    });
  }

  @Get('me')
  @UseGuards(RolesGuard)
  @Roles(UserRole.STUDENT)
  findMine(@CurrentUser('sub') userId: string) {
    return this.studentsService.findByUserId(userId);
  }

  @Get('me/referral-code')
  @UseGuards(RolesGuard)
  @Roles(UserRole.STUDENT)
  myReferralCode(@CurrentUser('sub') userId: string) {
    return this.studentsService.getMyReferralCode(userId);
  }

  @Get('me/referral')
  @UseGuards(RolesGuard)
  @Roles(UserRole.STUDENT)
  myReferral(@CurrentUser('sub') userId: string) {
    return this.studentsService.getMyReferral(userId);
  }

  @Post('me/referral/payout-request')
  @UseGuards(RolesGuard)
  @Roles(UserRole.STUDENT)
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
    return this.studentsService.requestReferralPayout(userId, body.amount, {
      bankName: body.bankName,
      accountNumber: body.accountNumber,
      accountHolderName: body.accountHolderName,
    });
  }

  @Post('me/referral/payout-request/:id/confirm')
  @UseGuards(RolesGuard)
  @Roles(UserRole.STUDENT)
  confirmReferralPayout(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.studentsService.confirmReferralPayout(userId, id);
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SCHOOL,
    UserRole.OPERATOR,
    UserRole.EFU,
    UserRole.ADMIN,
  )
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.studentsService.findOneForUser(user, id);
  }

  @Patch(':id/approve')
  @UseGuards(RolesGuard)
  @Roles(UserRole.OPERATOR, UserRole.ADMIN)
  approve(@CurrentUser('sub') operatorId: string, @Param('id') id: string) {
    return this.studentsService.approve(operatorId, id);
  }

  @Patch(':id/reject')
  @UseGuards(RolesGuard)
  @Roles(UserRole.OPERATOR, UserRole.ADMIN)
  reject(
    @CurrentUser('sub') operatorId: string,
    @Param('id') id: string,
    @Body() dto: RejectStudentDto,
  ) {
    return this.studentsService.reject(operatorId, id, dto.reason);
  }

  @Patch(':id/request-changes')
  @UseGuards(RolesGuard)
  @Roles(UserRole.OPERATOR, UserRole.ADMIN)
  requestChanges(
    @CurrentUser('sub') operatorId: string,
    @Param('id') id: string,
    @Body() dto: RequestChangesStudentDto,
  ) {
    return this.studentsService.requestChanges(operatorId, id, dto.reason);
  }

  @Patch(':id/issue-certificate')
  @UseGuards(RolesGuard)
  @Roles(UserRole.OPERATOR, UserRole.ADMIN)
  issueCertificate(@Param('id') id: string) {
    return this.studentsService.issueCertificate(id);
  }

  @Post(':id/resend-setup-email')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SCHOOL,
    UserRole.OPERATOR,
    UserRole.ADMIN,
  )
  @HttpCode(HttpStatus.OK)
  resendSetupEmail(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.studentsService.resendSetupEmail(user, id);
  }

  @Post(':id/send-payment-link')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SCHOOL, UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  sendPaymentLink(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.studentsService.sendPaymentLink(user, id);
  }

  @Patch('me')
  @UseGuards(RolesGuard)
  @Roles(UserRole.STUDENT)
  updateMine(
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateOwnStudentProfileDto,
  ) {
    return this.studentsService.updateOwnProfile(userId, dto);
  }

  /** Student's own photo. Waits for admin approval once the card is active. */
  @Post('me/photo')
  @UseGuards(RolesGuard)
  @Roles(UserRole.STUDENT)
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
    return this.studentsService.uploadOwnPhoto(userId, file);
  }

  /** Student asks to change identity details. An admin approves. */
  @Post('me/change-requests')
  @UseGuards(RolesGuard)
  @Roles(UserRole.STUDENT)
  requestMyChanges(@CurrentUser('sub') userId: string, @Body() dto: StudentChangeRequestDto) {
    return this.studentsService.requestOwnChanges(userId, dto);
  }

  /** The student's own change requests, newest first, with status and review notes. */
  @Get('me/change-requests')
  @UseGuards(RolesGuard)
  @Roles(UserRole.STUDENT)
  listMyChangeRequests(@CurrentUser('sub') userId: string) {
    return this.studentsService.listMyChangeRequests(userId);
  }

  @Post(':id/photo')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SCHOOL, UserRole.ADMIN)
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
  uploadPhoto(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @UploadedFile() file: Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('No photo file was provided');
    }
    return this.studentsService.uploadPhoto(user, id, file);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SCHOOL, UserRole.ADMIN)
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateStudentDto,
  ) {
    return this.studentsService.update(user, id, dto);
  }

  @Patch(':id/card')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  updateCard(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateCardAdminDto,
  ) {
    return this.studentsService.updateCardAsAdmin(user, id, dto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SCHOOL, UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    await this.studentsService.remove(user, id);
    return { message: 'Student removed' };
  }
}
