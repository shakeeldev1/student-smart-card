import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Institution } from '../institutions/entities/institution.entity';
import { AreaManager } from '../area/entities/area-manager.entity';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { EcommerceCommissionLine } from './entities/ecommerce-commission-line.entity';
import { EcommercePayoutRequest } from './entities/ecommerce-payout-request.entity';
import { CommissionEventsController } from './commission-events.controller';
import { SchoolCommissionController } from './school-commission.controller';
import { AreaCommissionController } from './area-commission.controller';
import { EcommercePayoutsAdminController } from './ecommerce-payouts-admin.controller';
import { CommissionEventsService } from './services/commission-events.service';
import { EcommercePayoutsService } from './services/ecommerce-payouts.service';
import { BeneficiaryCommissionService } from './services/beneficiary-commission.service';

/** Purchase commission sync with SSC and the school and franchise payouts (commission design 16). */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      EcommerceCommissionLine,
      EcommercePayoutRequest,
      Institution,
      AreaManager,
      Student,
      Individual,
    ]),
  ],
  controllers: [
    CommissionEventsController,
    SchoolCommissionController,
    AreaCommissionController,
    EcommercePayoutsAdminController,
  ],
  providers: [CommissionEventsService, EcommercePayoutsService, BeneficiaryCommissionService],
})
export class CommissionSyncModule {}
