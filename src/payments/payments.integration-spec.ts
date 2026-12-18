import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Payment, PaymentStatus } from './entities/payment.entity';
import { PaymentsService } from './payments.service';
import { SorobanEventIndexer } from '../soroban-monitor/soroban-event-indexer.service';
import { SorobanRpcClient } from '../soroban-monitor/soroban-rpc.client';

/**
 * Integration tests for the payments module.
 *
 * Covers both confirmation paths:
 *  - Horizon transaction path (existing)
 *  - Soroban SEP-41 transfer event path (issue #1300)
 */
describe('Payments integration', () => {
  let app: INestApplication;
  let paymentsService: PaymentsService;
  let paymentRepo: Repository<Payment>;
  let indexer: SorobanEventIndexer;
  let rpcClient: SorobanRpcClient;

  const mockRpcServer = {
    getEvents: jest.fn(),
    getLatestLedger: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        SorobanEventIndexer,
        {
          provide: SorobanRpcClient,
          useValue: mockRpcServer,
        },
        {
          provide: getRepositoryToken(Payment),
          useValue: {
            save: jest.fn(),
            findOne: jest.fn(),
            update: jest.fn(),
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();

    paymentsService = moduleRef.get(PaymentsService);
    paymentRepo = moduleRef.get(getRepositoryToken(Payment));
    indexer = moduleRef.get(SorobanEventIndexer);
    rpcClient = moduleRef.get(SorobanRpcClient);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Horizon transaction path', () => {
    it('confirms a payment when the Horizon transaction is found', async () => {
      const payment = {
        id: 'pay-horizon-1',
        status: PaymentStatus.PENDING,
        txHash: 'horizon-tx-hash',
      } as Payment;

      (paymentRepo.findOne as jest.Mock).mockResolvedValue(payment);
      (paymentRepo.save as jest.Mock).mockImplementation(async (p) => p);

      const result = await paymentsService.confirmFromHorizon(payment.id, payment.txHash);

      expect(result.status).toBe(PaymentStatus.CONFIRMED);
      expect(paymentRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: PaymentStatus.CONFIRMED }),
      );
    });
  });

  describe('Soroban SEP-41 transfer event path', () => {
    it('transitions a payment to CONFIRMED when a SEP-41 transfer event is indexed', async () => {
      const payment = {
        id: 'pay-soroban-1',
        status: PaymentStatus.PENDING,
        txHash: 'soroban-tx-hash',
        contractId: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
        amount: '10000000',
      } as Payment;

      (paymentRepo.findOne as jest.Mock).mockResolvedValue(payment);
      (paymentRepo.save as jest.Mock).mockImplementation(async (p) => p);

      // Mock Soroban RPC server returning a SEP-41 transfer event.
      (rpcClient.getEvents as jest.Mock).mockResolvedValue({
        events: [
          {
            type: 'contract',
            contractId: payment.contractId,
            topic: ['transfer', 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'],
            value: { amount: payment.amount },
            txHash: payment.txHash,
            ledger: 123456,
          },
        ],
        latestLedger: 123456,
      });

      await indexer.pollOnce();

      expect(rpcClient.getEvents).toHaveBeenCalled();
      expect(paymentRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: payment.id,
          status: PaymentStatus.CONFIRMED,
        }),
      );
    });

    it('does not confirm a payment when no matching SEP-41 event is present', async () => {
      const payment = {
        id: 'pay-soroban-2',
        status: PaymentStatus.PENDING,
        txHash: 'soroban-tx-hash-2',
        contractId: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
        amount: '10000000',
      } as Payment;

      (paymentRepo.findOne as jest.Mock).mockResolvedValue(payment);
      (rpcClient.getEvents as jest.Mock).mockResolvedValue({
        events: [],
        latestLedger: 123456,
      });

      await indexer.pollOnce();

      expect(paymentRepo.save).not.toHaveBeenCalledWith(
        expect.objectContaining({ status: PaymentStatus.CONFIRMED }),
      );
    });
  });
});
