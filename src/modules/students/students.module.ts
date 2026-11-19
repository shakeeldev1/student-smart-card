import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Student } from './entities/student.entity';
import { Payment } from '../payments/entities/payment.entity';
import { StudentsService } from './students.service';
import { StudentsController } from './students.controller';
import { InstitutionsModule } from '../institutions/institutions.module';
import { CardsModule } from '../cards/cards.module';
import { ClassesModule } from '../classes/classes.module';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { UsersModule } from '../users/users.module';
import { GuardianBudgetModule } from '../guardian-budget/guardian-budget.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Student, Payment]),
    InstitutionsModule,
    CardsModule,
    GuardianBudgetModule,
    ClassesModule,
    CloudinaryModule,
    UsersModule,
  ],
  providers: [StudentsService],
  controllers: [StudentsController],
  exports: [StudentsService],
})
export class StudentsModule {}
