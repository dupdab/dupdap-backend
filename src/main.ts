import { NestFactory } from '@nestjs/core';
import { UnprocessableEntityException, ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { CookieConfigMiddleware } from './common/middleware/cookie-config.middleware';

async function bootstrap() {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';
  const isDevelopment = nodeEnv === 'development';

  // Issue #943: TypeORM synchronize must be hard-disabled outside development.
  // Never trust the env var alone — force it off in code for non-dev environments.
  const requestedSynchronize = process.env.TYPEORM_SYNCHRONIZE === 'true';
  const synchronize = isDevelopment ? requestedSynchronize : false;

  if (isProduction && requestedSynchronize) {
    // eslint-disable-next-line no-console
    console.error(
      '[fatal] TYPEORM_SYNCHRONIZE=true is not allowed in production. ' +
        'TypeORM synchronize can silently drop columns. Refusing to start.',
    );
    process.exit(1);
  }

  // Expose the resolved value so the TypeORM config reads the guarded flag.
  process.env.TYPEORM_SYNCHRONIZE = synchronize ? 'true' : 'false';

  const app = await NestFactory.create(AppModule);

  // Issue #840: enforce Secure/HttpOnly/SameSite=Strict on session cookies.
  const cookieConfigMiddleware = new CookieConfigMiddleware();
  app.use(cookieConfigMiddleware.use.bind(cookieConfigMiddleware));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      exceptionFactory: (errors) => {
        const messages = errors.flatMap((error) =>
          Object.values(error.constraints ?? {}),
        );
        const isInvalidCountry = messages.includes('INVALID_COUNTRY_CODE');
        return new UnprocessableEntityException({
          errorCode: isInvalidCountry ? 'INVALID_COUNTRY_CODE' : 'INVALID_REQUEST',
          message: messages.length ? messages : 'Validation failed',
        });
      },
    }),
  );

  await app.listen(process.env.PORT ?? 3000);
}

bootstrap();
