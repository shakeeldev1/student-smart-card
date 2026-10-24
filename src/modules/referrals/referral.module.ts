import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Referral } from './entities/referral.entity';
import { ReferralRewardConfig } from './entities/referral-reward-config.entity';
import { ReferralLedger } from './entities/referral-ledger.entity';
import { ReferralAuditLog } from './entities/referral-audit-log.entity';
import { ReferralService } from './services/referral.service';
import { ReferralController } from './referral.controller';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { AreaManager } from '../area/entities/area-manager.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Referral,
      ReferralRewardConfig,
      ReferralLedger,
      ReferralAuditLog,
      Student,
      Individual,
      AreaManager,
    ]),
  ],
  controllers: [ReferralController],
  providers: [ReferralService],
  exports: [ReferralService],
})
export class ReferralModule {}
