import { Module } from '@nestjs/common';
import { GuardianBudgetService } from './guardian-budget.service';
import { GuardianBudgetController } from './guardian-budget.controller';

@Module({
  controllers: [GuardianBudgetController],
  providers: [GuardianBudgetService],
  exports: [GuardianBudgetService],
})
export class GuardianBudgetModule {}
