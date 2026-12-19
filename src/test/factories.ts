import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import { faker } from '@faker-js/faker';
import { Merchant, MerchantStatus } from '../merchants/entities/merchant.entity';
import { Payment, PaymentStatus, PaymentNetwork } from '../payments/entities/payment.entity';
import { Settlement, SettlementStatus } from '../settlements/entities/settlement.entity';

// ─── Merchant ────────────────────────────────────────────────────────────────

export function merchantFactory(overrides: Partial<Merchant> = {}): Partial<Merchant> {
  return {
    id: uuid(),
    email: faker.internet.email(),
    passwordHash: '$2b$12$hashedpassword',
    businessName: faker.company.name(),
    businessType: 'retail',
    country: faker.location.countryCode(),
    status: MerchantStatus.ACTIVE,
    feeRate: 0.015,
    totalVolumeUsd: 0,
    ...overrides,
  };
}

export async function createMerchant(
  dataSource: DataSource,
  overrides: Partial<Merchant> = {},
): Promise<Merchant> {
  const repo = dataSource.getRepository(Merchant);
  return repo.save(repo.create(merchantFactory(overrides) as Merchant));
}

// ─── Payment ─────────────────────────────────────────────────────────────────

export function paymentFactory(overrides: Partial<Payment> = {}): Partial<Payment> {
  return {
    id: uuid(),
    reference: `PAY-${faker.string.alphanumeric(8).toUpperCase()}`,
    amountUsd: 100,
    network: PaymentNetwork.STELLAR,
    status: PaymentStatus.PENDING,
    stellarDepositAddress: faker.string.alphanumeric(56).toUpperCase(),
    stellarMemo: faker.string.alphanumeric(8).toUpperCase(),
    currency: 'USD',
    ...overrides,
  };
}

export async function createPayment(
  dataSource: DataSource,
  merchantId: string,
  overrides: Partial<Payment> = {},
): Promise<Payment> {
  const repo = dataSource.getRepository(Payment);
  return repo.save(repo.create(paymentFactory({ merchantId, ...overrides }) as Payment));
}

// ─── Settlement ───────────────────────────────────────────────────────────────

export function settlementFactory(overrides: Partial<Settlement> = {}): Partial<Settlement> {
  return {
    id: uuid(),
    totalAmountUsd: 100,
    feeAmountUsd: 1.5,
    netAmountUsd: 98.5,
    fiatCurrency: 'USD',
    fiatAmount: 98.5,
    status: SettlementStatus.PENDING,
    ...overrides,
  };
}

export async function createSettlement(
  dataSource: DataSource,
  merchantId: string,
  overrides: Partial<Settlement> = {},
): Promise<Settlement> {
  const repo = dataSource.getRepository(Settlement);
  return repo.save(repo.create(settlementFactory({ merchantId, ...overrides }) as Settlement));
}
