import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('API key scopes (integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await prisma.apiKey.deleteMany();
    await prisma.payment.deleteMany();
  });

  async function createApiKey(scopes: string[]): Promise<{ id: string; key: string }> {
    const res = await request(app.getHttpServer())
      .post('/api-keys')
      .send({ name: 'test-key', scopes })
      .expect(201);
    return { id: res.body.id, key: res.body.key };
  }

  async function regenerateApiKey(id: string, scopes: string[]): Promise<{ key: string }> {
    const res = await request(app.getHttpServer())
      .post(`/api-keys/${id}/regenerate`)
      .send({ scopes })
      .expect(201);
    return { key: res.body.key };
  }

  it('enforces scopes on protected endpoints', async () => {
    const { key } = await createApiKey(['payments:read']);

    await request(app.getHttpServer())
      .get('/payments')
      .set('x-api-key', key)
      .expect(200);

    await request(app.getHttpServer())
      .post('/payments')
      .set('x-api-key', key)
      .send({ amount: 100, currency: 'USD' })
      .expect(403);
  });

  it('revokes the old key when regenerated with reduced scopes', async () => {
    const { id, key: oldKey } = await createApiKey(['payments:read', 'payments:write']);

    await request(app.getHttpServer())
      .post('/payments')
      .set('x-api-key', oldKey)
      .send({ amount: 100, currency: 'USD' })
      .expect(201);

    const { key: newKey } = await regenerateApiKey(id, ['payments:read']);

    await request(app.getHttpServer())
      .get('/payments')
      .set('x-api-key', oldKey)
      .expect(401);

    await request(app.getHttpServer())
      .get('/payments')
      .set('x-api-key', newKey)
      .expect(200);
  });

  it('prevents a downgraded key from calling POST /payments', async () => {
    const { id, key: oldKey } = await createApiKey(['payments:read', 'payments:write']);

    const { key: newKey } = await regenerateApiKey(id, ['payments:read']);

    await request(app.getHttpServer())
      .post('/payments')
      .set('x-api-key', oldKey)
      .send({ amount: 100, currency: 'USD' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/payments')
      .set('x-api-key', newKey)
      .send({ amount: 100, currency: 'USD' })
      .expect(403);
  });
});
