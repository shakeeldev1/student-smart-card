import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Payment } from '../payments/entities/payment.entity';
import { PaymentSettings } from '../payments/entities/payment-settings.entity';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { Employee } from '../corporate/entities/employee.entity';
import { FranchiseSettings } from '../area/entities/franchise-settings.entity';
import { AreaManager } from '../area/entities/area-manager.entity';
import { Institution } from '../institutions/entities/institution.entity';
import { Company } from '../corporate/entities/company.entity';
import { CommissionRate } from './entities/commission-rate.entity';
import { CommissionPayout } from './entities/commission-payout.entity';
import { CommissionPayoutRequest } from './entities/commission-payout-request.entity';
import { ReferralProgramSettings } from './entities/referral-program-settings.entity';
import { PersonReferral } from './entities/person-referral.entity';
import { CommissionService } from './commission.service';
import { CommissionController } from './commission.controller';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';

/**
 * Commission ledger: snapshots a per-registration commission at payment
 * confirmation, tracks payouts, and resolves per-variant rate overrides.
 * Depends only on entities (no other feature module) so it can be imported by
 * payments / area / institutions / corporate without a dependency cycle.
 */
@Module({
  imports: [
    CloudinaryModule,
    TypeOrmModule.forFeature([
      Payment,
      PaymentSettings,
      Student,
      Individual,
      Employee,
      FranchiseSettings,
      AreaManager,
      Institution,
      Company,
      CommissionRate,
      CommissionPayout,
      CommissionPayoutRequest,
      ReferralProgramSettings,
      PersonReferral,
    ]),
  ],
  providers: [CommissionService],
  controllers: [CommissionController],
  exports: [CommissionService],
})
export class CommissionModule {}
