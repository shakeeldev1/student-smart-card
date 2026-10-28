import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { Employee } from '../corporate/entities/employee.entity';
import { Payment } from './entities/payment.entity';
import { PaymentSettings } from './entities/payment-settings.entity';
import { Referral } from '../referrals/entities/referral.entity';
import { AreaManager } from '../area/entities/area-manager.entity';
import { User } from '../users/entities/user.entity';
import { PaymentsService } from './payments.service';
import { PaymentsController } from './payments.controller';
import { PublicPaymentsController } from './public-payments.controller';
import { CommissionModule } from '../commission/commission.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Payment,
      PaymentSettings,
      Student,
      Individual,
      Employee,
      Referral,
      AreaManager,
      User,
    ]),
    CloudinaryModule,
    CommissionModule,
  ],
  controllers: [PaymentsController, PublicPaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
