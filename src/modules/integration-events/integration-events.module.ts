import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Card } from '../cards/entities/card.entity';
import { IndividualCard } from '../individuals/entities/individual-card.entity';
import { EmployeeCard } from '../corporate/entities/employee-card.entity';
import { IntegrationEvent } from './entities/integration-event.entity';
import { IntegrationEventsService } from './integration-events.service';

/**
 * Global so the card services can record status changes without importing
 * this module everywhere.
 */
@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([
      IntegrationEvent,
      Card,
      IndividualCard,
      EmployeeCard,
    ]),
  ],
  providers: [IntegrationEventsService],
  exports: [IntegrationEventsService],
})
export class IntegrationEventsModule {}
