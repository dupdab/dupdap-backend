import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import * as Sentry from '@sentry/nestjs';
import { getCorrelationId } from '../correlation-id.context';

interface RequestWithUser {
  user?: { merchantId?: string; email?: string; role?: string };
}

@Injectable()
export class SentryInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const user = request.user;

    // Link Sentry events to request logs (#1270). The isolation scope is per
    // request, so these survive past the short-lived withScope below.
    const scope0 = Sentry.getIsolationScope();
    const correlationId = getCorrelationId();
    if (correlationId) {
      scope0.setTag('correlationId', correlationId);
      scope0.setExtra('correlationId', correlationId);
    }
    if (user?.merchantId) {
      scope0.setTag('merchantId', user.merchantId);
    }

    Sentry.withScope((scope) => {
      if (user) {
        scope.setUser({ id: user.merchantId, email: user.email });
        scope.setTag('user_type', 'merchant');
        if (user.role) {
          scope.setTag('merchant_role', user.role);
        }
      }
      scope.setTag('handler', `${context.getClass().name}.${context.getHandler().name}`);
    });

    return next.handle();
  }
}

