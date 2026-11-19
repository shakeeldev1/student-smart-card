import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';
import type { Request } from 'express';

interface PartnerKey {
  name: string;
  key: string;
}

/**
 * Authenticates partner integrations by the `x-api-key` header.
 *
 * Keys come from two settings:
 *  - ECOMMERCE_API_KEY: the legacy single key, reported as partner "legacy".
 *  - ECOMMERCE_PARTNER_KEYS: named keys, "name:key,name:key". One per partner,
 *    so each can be rotated or revoked on its own.
 *
 * On success the partner's name is attached to the request as `partner`, so
 * logs can say which integration made the call.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<Request & { partner?: string }>();
    const header = request.headers['x-api-key'];
    const providedKey = Array.isArray(header) ? undefined : header;

    const partner = providedKey ? this.findPartner(providedKey) : null;
    if (!partner) {
      throw new UnauthorizedException('Invalid API key');
    }

    request.partner = partner;
    return true;
  }

  /** Returns the partner name for a matching key, or null. Compares every key so timing does not reveal which one matched. */
  private findPartner(providedKey: string): string | null {
    let matched: string | null = null;
    for (const { name, key } of this.partnerKeys()) {
      if (this.safeEqual(providedKey, key) && matched === null) {
        matched = name;
      }
    }
    return matched;
  }

  private partnerKeys(): PartnerKey[] {
    const keys: PartnerKey[] = [];

    const legacy = this.config.get<string>('ECOMMERCE_API_KEY');
    if (legacy) {
      keys.push({ name: 'legacy', key: legacy });
    }

    const named = this.config.get<string>('ECOMMERCE_PARTNER_KEYS') ?? '';
    for (const entry of named.split(',')) {
      const separator = entry.indexOf(':');
      if (separator <= 0) continue;
      const name = entry.slice(0, separator).trim();
      const key = entry.slice(separator + 1).trim();
      if (name && key) {
        keys.push({ name, key });
      }
    }

    return keys;
  }

  /** Constant-time comparison to avoid leaking the key via timing. */
  private safeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) {
      return false;
    }
    return timingSafeEqual(bufA, bufB);
  }
}
