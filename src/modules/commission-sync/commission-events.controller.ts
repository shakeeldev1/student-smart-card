import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { CommissionEventDto } from './dto/commission-sync.dto';
import { CommissionEventsService } from './services/commission-events.service';

/** Receives purchase commission lines from SSC (design 16.2). Same API-key guard as the profile endpoint. */
@Controller('integrations/ecommerce')
@UseGuards(ApiKeyGuard)
@SkipThrottle()
export class CommissionEventsController {
  constructor(private readonly events: CommissionEventsService) {}

  @Post('commission-events')
  @HttpCode(HttpStatus.OK)
  receive(
    @Headers('x-commission-event-id') eventId: string | undefined,
    @Headers('x-commission-event-timestamp') timestamp: string | undefined,
    @Headers('x-commission-event-signature') signature: string | undefined,
    @Body() body: CommissionEventDto,
  ) {
    return this.events.receive(
      { eventId: eventId ?? '', timestamp: timestamp ?? '', signature: signature ?? '' },
      body,
    );
  }
}
