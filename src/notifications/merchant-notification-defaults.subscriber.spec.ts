import { MerchantNotificationDefaultsSubscriber } from './merchant-notification-defaults.subscriber';

describe('MerchantNotificationDefaultsSubscriber', () => {
  it('does not throw when preference creation fails during afterInsert', async () => {
    const failingRepository = {
      save: jest.fn().mockRejectedValue(new Error('db failure')),
    } as any;

    const subscriber = new MerchantNotificationDefaultsSubscriber(
      failingRepository,
    );

    const merchant = Object.assign(new (class Merchant {})(), {
      id: 'merchant-1',
    });

    await expect(
      subscriber.afterInsert({ entity: merchant } as any),
    ).resolves.toBeUndefined();

    expect(failingRepository.save).toHaveBeenCalled();
  });

  it('creates default preferences for a merchant', async () => {
    const repository = {
      save: jest.fn().mockResolvedValue([]),
    } as any;

    const subscriber = new MerchantNotificationDefaultsSubscriber(repository);
    const merchant = Object.assign(new (class Merchant {})(), {
      id: 'merchant-2',
    });

    await subscriber.afterInsert({ entity: merchant } as any);

    expect(repository.save).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ merchantId: 'merchant-2', channel: 'email' }),
      ]),
    );
  });
});
