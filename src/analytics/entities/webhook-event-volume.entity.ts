import { Column, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm';

@Entity('webhook_event_volume_daily')
@Unique('UQ_webhook_event_volume_daily', ['merchantId', 'eventType', 'day'])
export class WebhookEventVolumeDaily {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  merchantId: string;

  @Column()
  eventType: string;

  @Column({ type: 'date' })
  day: string;

  @Column({ type: 'int', default: 0 })
  deliveryCount: number;

  @Column({ type: 'int', default: 0 })
  successCount: number;

  @Column({ type: 'int', default: 0 })
  failureCount: number;
}
