import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Card } from '../cards/entities/card.entity';
import { CardsModule } from '../cards/cards.module';
import { IndividualCard } from '../individuals/entities/individual-card.entity';
import { EmployeeCard } from '../corporate/entities/employee-card.entity';
import { User } from '../users/entities/user.entity';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { Employee } from '../corporate/entities/employee.entity';
import { EcommerceIntegrationController } from './ecommerce-integration.controller';
import { EcommerceIntegrationService } from './ecommerce-integration.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Card,
      IndividualCard,
      EmployeeCard,
      User,
      Student,
      Individual,
      Employee,
    ]),
    CardsModule,
  ],
  controllers: [EcommerceIntegrationController],
  providers: [EcommerceIntegrationService],
})
export class EcommerceIntegrationModule {}
