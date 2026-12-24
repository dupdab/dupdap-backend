import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Merchant } from '../../merchants/entities/merchant.entity';
import { numericColumnTransformer } from '../../database/numeric-column.transformer';

export enum RecurringPaymentStatus {
  ACTIVE = 'active',
  CANCELLED = 'cancelled',
}

@Entity('recurring_payments')
@Index(['status', 'nextChargeAt'])
export class RecurringPayment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Merchant)
  @JoinColumn({ name: 'merchantId' })
  merchant: Merchant;

  @Index()
  @Column()
  merchantId: string;

  @Column({ type: 'decimal', precision: 18, scale: 6, transformer: numericColumnTransformer })
  amountUsd: string;

  @Column({ nullable: true })
  description: string;

  /** Days between charges (null for month-based schedules). */
  @Column({ type: 'int', nullable: true })
  intervalDays: number | null;

  /** Calendar months between charges (null for day-based schedules). */
  @Column({ type: 'int', nullable: true })
  intervalMonths: number | null;

  /** UTC day of month (1–31) a month-based schedule is anchored to. */
  @Column({ type: 'int', nullable: true })
  anchorDay: number | null;

  @Column({ type: 'enum', enum: RecurringPaymentStatus, default: RecurringPaymentStatus.ACTIVE })
  status: RecurringPaymentStatus;

  /** When the next payment request is created (stored and computed in UTC). */
  @Column({ type: 'timestamptz' })
  nextChargeAt: Date;

  /** The nextChargeAt value the merchant was last notified about. */
  @Column({ type: 'timestamptz', nullable: true })
  notifiedForChargeAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
