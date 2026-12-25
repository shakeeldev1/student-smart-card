import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { CardsService } from '../cards/cards.service';
import { AccountProfileResponseDto } from './dto/account-profile-response.dto';
import { CardHolderProfileResponseDto } from './dto/card-holder-profile-response.dto';
import {
  CardUnavailableReason,
  EcommerceIntegrationService,
} from './ecommerce-integration.service';

/** Holder-facing reasons. SSC shows its own wording; these are a fallback for other callers. */
const UNAVAILABLE_MESSAGE: Record<CardUnavailableReason, string> = {
  CARD_NOT_FOUND: 'Card not found',
  CARD_NOT_ACTIVATED: 'This card has not been activated yet',
  CARD_SUSPENDED: 'This card is suspended',
  CARD_UNAVAILABLE: 'This card is not active',
};

class IntegrationVerifyCodeDto {
  @IsString()
  @MinLength(4)
  @MaxLength(20)
  code: string;
}

class AccountLookupDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(255)
  email: string;
}

/**
 * Server-to-server surface for SSC. All calls come from SSC's server IP, so
 * the per-IP throttler is skipped here (it would otherwise rate-limit every
 * SSC user together); the API key authenticates the caller and the per-card
 * attempt counter in CardsService still stops code brute-forcing.
 */
@Controller('integrations/ecommerce')
@UseGuards(ApiKeyGuard)
@SkipThrottle()
export class EcommerceIntegrationController {
  constructor(
    private readonly ecommerceIntegrationService: EcommerceIntegrationService,
    private readonly cardsService: CardsService,
  ) {}

  @Get('cards/:cardNumber/profile')
  async getCardProfile(
    @Param('cardNumber') cardNumber: string,
  ): Promise<CardHolderProfileResponseDto> {
    const profile =
      await this.ecommerceIntegrationService.getActiveCardHolderProfile(
        cardNumber,
      );

    if (!profile) {
      // Still a 404 (existing callers keep working). The body adds `errorCode` so SSC can
      // tell a card that is not activated from one that is suspended or unknown.
      const errorCode = await this.ecommerceIntegrationService.getUnavailableReason(cardNumber);
      throw new NotFoundException({
        message: UNAVAILABLE_MESSAGE[errorCode],
        errorCode,
      });
    }

    return profile;
  }

  @Post('cards/:cardNumber/request-verification-code')
  @HttpCode(HttpStatus.OK)
  requestVerificationCode(@Param('cardNumber') cardNumber: string) {
    return this.cardsService.requestVerificationCodeByCardNumber(cardNumber);
  }

  @Post('cards/:cardNumber/verify')
  @HttpCode(HttpStatus.OK)
  verify(
    @Param('cardNumber') cardNumber: string,
    @Body() body: IntegrationVerifyCodeDto,
  ): Promise<{ valid: boolean }> {
    return this.cardsService.verifyCard(cardNumber, body.code);
  }

  /**
   * Look up a holder account by email so SSC can import it into the store.
   * Email is sent in the body (never a query string). 404 when there is no
   * importable holder account for that email — SSC treats that as "no .com
   * account", exactly like a card that isn't found.
   */
  @Post('accounts/lookup')
  @HttpCode(HttpStatus.OK)
  async lookupAccount(
    @Body() body: AccountLookupDto,
  ): Promise<AccountProfileResponseDto> {
    const account =
      await this.ecommerceIntegrationService.getImportableAccountByEmail(
        body.email,
      );
    if (!account) {
      throw new NotFoundException({
        message: 'No importable account found for this email',
        errorCode: 'ACCOUNT_NOT_FOUND',
      });
    }
    return account;
  }
}
