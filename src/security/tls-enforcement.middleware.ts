import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';

const HSTS_HEADER_VALUE = 'max-age=63072000; includeSubDomains; preload';

@Injectable()
export class TlsEnforcementMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const isSecure = this.isHttpsRequest(req);

    if (!isSecure) {
      const host = req.headers.host ?? '';
      const target = `https://${host}${req.originalUrl ?? req.url ?? ''}`;
      res.redirect(301, target);
      return;
    }

    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', HSTS_HEADER_VALUE);
    }

    next();
  }

  private isHttpsRequest(req: Request): boolean {
    if (req.secure) {
      return true;
    }

    const forwardedProto = req.headers['x-forwarded-proto'];
    if (typeof forwardedProto === 'string') {
      return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
    }

    if (Array.isArray(forwardedProto) && forwardedProto.length > 0) {
      return forwardedProto[0].trim().toLowerCase() === 'https';
    }

    return false;
  }
}