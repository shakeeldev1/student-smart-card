import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Student } from './entities/student.entity';
import { Payment } from '../payments/entities/payment.entity';
import { PaymentSettings } from '../payments/entities/payment-settings.entity';
import { StudentsService } from './students.service';
import { StudentsController } from './students.controller';
import { InstitutionsModule } from '../institutions/institutions.module';
import { CardsModule } from '../cards/cards.module';
import { ProfileChangesModule } from '../profile-changes/profile-changes.module';
import { ClassesModule } from '../classes/classes.module';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { UsersModule } from '../users/users.module';
import { GuardianBudgetModule } from '../guardian-budget/guardian-budget.module';
import { CommissionModule } from '../commission/commission.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Student, Payment, PaymentSettings]),
    InstitutionsModule,
    CardsModule,
    ProfileChangesModule,
    GuardianBudgetModule,
    ClassesModule,
    CloudinaryModule,
    UsersModule,
    CommissionModule,
  ],
  providers: [StudentsService],
  controllers: [StudentsController],
  exports: [StudentsService],
})
export class StudentsModule {}
