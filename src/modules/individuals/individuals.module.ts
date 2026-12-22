import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Individual } from './entities/individual.entity';
import { IndividualCard } from './entities/individual-card.entity';
import { Payment } from '../payments/entities/payment.entity';
import { AreaManager } from '../area/entities/area-manager.entity';
import { IndividualsService } from './individuals.service';
import { IndividualsController } from './individuals.controller';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { CardsModule } from '../cards/cards.module';
import { ProfileChangesModule } from '../profile-changes/profile-changes.module';
import { CommissionModule } from '../commission/commission.module';
import { GuardianBudgetModule } from '../guardian-budget/guardian-budget.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Individual,
      IndividualCard,
      AreaManager,
      Payment,
    ]),
    CloudinaryModule,
    CardsModule,
    ProfileChangesModule,
    GuardianBudgetModule,
    CommissionModule,
  ],
  controllers: [IndividualsController],
  providers: [IndividualsService],
  exports: [IndividualsService],
})
export class IndividualsModule {}
