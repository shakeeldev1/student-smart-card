import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Company } from './entities/company.entity';
import { AreaManager } from '../area/entities/area-manager.entity';
import { Employee } from './entities/employee.entity';
import { EmployeeCard } from './entities/employee-card.entity';
import { Payment } from '../payments/entities/payment.entity';
import { CompaniesService } from './companies.service';
import { EmployeesService } from './employees.service';
import { CompaniesController } from './companies.controller';
import { EmployeesController } from './employees.controller';
import { CardsModule } from '../cards/cards.module';
import { ProfileChangesModule } from '../profile-changes/profile-changes.module';
import { PaymentsModule } from '../payments/payments.module';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { UsersModule } from '../users/users.module';
import { CommissionModule } from '../commission/commission.module';
import { GuardianBudgetModule } from '../guardian-budget/guardian-budget.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Company, Employee, EmployeeCard, Payment, AreaManager]),
    CardsModule,
    ProfileChangesModule,
    GuardianBudgetModule,
    PaymentsModule,
    CloudinaryModule,
    UsersModule,
    CommissionModule,
  ],
  providers: [CompaniesService, EmployeesService],
  controllers: [CompaniesController, EmployeesController],
  exports: [CompaniesService, EmployeesService],
})
export class CorporateModule {}
