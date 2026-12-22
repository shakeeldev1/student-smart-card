import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProfileChangeLog } from './entities/profile-change-log.entity';
import { ProfileChangeRequest } from './entities/profile-change-request.entity';
import { ProfileAuditService } from './profile-audit.service';
import { ProfileChangeRequestsService } from './profile-change-requests.service';
import { ProfileChangesController } from './profile-changes.controller';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { Employee } from '../corporate/entities/employee.entity';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';

/**
 * Audit trail and holder change requests for student, individual and employee profiles.
 * The student, individual and corporate modules import this to record changes.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProfileChangeLog,
      ProfileChangeRequest,
      Student,
      Individual,
      Employee,
    ]),
    CloudinaryModule,
  ],
  controllers: [ProfileChangesController],
  providers: [ProfileAuditService, ProfileChangeRequestsService],
  exports: [ProfileAuditService, ProfileChangeRequestsService],
})
export class ProfileChangesModule {}
