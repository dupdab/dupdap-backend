import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('API key scopes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const apiKeyHeader = (key: string) => ({ 'x-api-key': key });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();

    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('scope enforcement', () => {
    it('rejects a key without payments:write when calling POST /payments', async () => {
      const { body: created } = await request(app.getHttpServer())
        .post('/api-keys')
        .send({ name: 'read-only-key', scopes: ['payments:read'] })
        .expect(201);

      await request(app.getHttpServer())
        .post('/payments')
        .set(apiKeyHeader(created.key))
        .send({ amount: 100, currency: 'USD' })
        .expect(403);
    });
  });

  describe('scope downgrade on key regeneration', () => {
    it('revokes the old key (401) and restricts the new key to payments:read', async () => {
      const { body: created } = await request(app.getHttpServer())
        .post('/api-keys')
        .send({ name: 'elevated-key', scopes: ['payments:read', 'payments:write'] })
        .expect(201);

      const oldKey: string = created.key;
      const keyId: string = created.id;

      // Sanity check: the elevated key can create payments before regeneration.
      await request(app.getHttpServer())
        .post('/payments')
        .set(apiKeyHeader(oldKey))
        .send({ amount: 100, currency: 'USD' })
        .expect(201);

      // Regenerate the key with reduced scopes.
      const { body: regenerated } = await request(app.getHttpServer())
        .post(`/api-keys/${keyId}/regenerate`)
        .send({ scopes: ['payments:read'] })
        .expect(201);

      const newKey: string = regenerated.key;
      expect(newKey).not.toEqual(oldKey);

      // Old key must no longer authenticate.
      await request(app.getHttpServer())
        .get('/payments')
        .set(apiKeyHeader(oldKey))
        .expect(401);

      // New key with payments:read only cannot call POST /payments.
      await request(app.getHttpServer())
        .post('/payments')
        .set(apiKeyHeader(newKey))
        .send({ amount: 100, currency: 'USD' })
        .expect(403);

      // New key can still read payments.
      await request(app.getHttpServer())
        .get('/payments')
        .set(apiKeyHeader(newKey))
        .expect(200);
    });
  });
});
