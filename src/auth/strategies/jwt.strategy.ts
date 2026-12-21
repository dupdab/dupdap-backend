import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';
import { CacheService } from '../../cache/cache.service';
import { Merchant } from '../../merchants/entities/merchant.entity';
import { AuthService } from '../auth.service';

export interface JwtPayload {
  sub: string;
  email?: string;
  role?: string;
  jti?: string;
  exp?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(Merchant)
    private readonly merchantsRepo: Repository<Merchant>,
    private readonly cacheService: CacheService,
    private readonly authService: AuthService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey:
        configService.get<string>('JWT_SECRET') ??
        configService.getOrThrow<string>('JWT_SECRET'),
      algorithms: ['HS256'],
    });
  }

  async validate(payload: JwtPayload) {
    if (payload.jti && (await this.authService.isBlacklisted(payload.jti))) {
      throw new UnauthorizedException('Session has been revoked');
    }

    const cacheKey = payload.jti ? `session:${payload.jti}` : null;
    if (cacheKey) {
      const cached = await this.cacheService.get(cacheKey);
      if (cached) {
        return { ...cached, jti: payload.jti, exp: payload.exp };
      }
    }

    const merchant = await this.merchantsRepo.findOne({
      where: { id: payload.sub },
    });
    if (!merchant) {
      throw new UnauthorizedException('Merchant not found');
    }

    const session = {
      merchantId: merchant.id,
      email: merchant.email,
      role: merchant.role,
    };

    if (cacheKey) {
      await this.cacheService.set(cacheKey, session);
    }

    return { ...session, jti: payload.jti, exp: payload.exp };
  }
}
