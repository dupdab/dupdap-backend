import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  JoinColumn,
  OneToMany,
  Index,
  Check,
} from 'typeorm';
import { Merchant } from '../../merchants/entities/merchant.entity';
import { Payment } from '../../payments/entities/payment.entity';
import { numericColumnTransformer } from '../../database/numeric-column.transformer';

export enum SettlementStatus {
  PENDING = 'pending',
  PENDING_APPROVAL = 'pending_approval',
  PROCESSING = 'processing',
  COMPLETED = 'completed',
  FAILED = 'failed',
}

@Entity('settlements')
@Index('IDX_SETTLEMENT_STATUS', ['status'])
@Index('IDX_SETTLEMENT_MERCHANT_STATUS', ['merchantId', 'status'])
@Index('IDX_SETTLEMENT_STATUS_CREATED_AT', ['status', 'createdAt'])
@Index('IDX_SETTLEMENT_MERCHANT_STATUS_CREATED_AT', ['merchantId', 'status', 'createdAt'])
// Reconciliation filters by completion date, overall and per merchant (#1216).
@Index('IDX_SETTLEMENT_MERCHANT_COMPLETED_AT', ['merchantId', 'completedAt'])
@Check('CHK_SETTLEMENT_FEE_AMOUNT_USD', '"feeAmountUsd" >= 0')
export class Settlement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Merchant, (merchant) => merchant.settlements)
  @JoinColumn({ name: 'merchantId' })
  merchant: Merchant;

  @Index('IDX_SETTLEMENT_MERCHANT_ID')
  @Column()
  merchantId: string;

  @OneToMany(() => Payment, (payment) => payment.settlement)
  payments: Payment[];

  @Column({ type: 'decimal', precision: 18, scale: 6, transformer: numericColumnTransformer })
  totalAmountUsd: string;

  @Column({ type: 'decimal', precision: 18, scale: 6, transformer: numericColumnTransformer })
  feeAmountUsd: string;

  /**
   * Fee rate (decimal fraction, e.g. 0.015) actually applied when this
   * settlement was created. Persisted so later fee changes never alter
   * historical settlements (#1217).
   */
  @Column({ type: 'decimal', precision: 10, scale: 6, default: 0.015, transformer: numericColumnTransformer })
  feeRateApplied: string;

  @Column({ type: 'decimal', precision: 18, scale: 6, transformer: numericColumnTransformer })
  netAmountUsd: string;

  @Column({ nullable: true })
  fiatCurrency: string;

  @Column({ type: 'decimal', precision: 18, scale: 6, nullable: true, transformer: numericColumnTransformer })
  fiatAmount: string | null;

  @Index('IDX_SETTLEMENT_MERCHANT_STATUS', ['merchantId', 'status'])
  @Column({ type: 'enum', enum: SettlementStatus, default: SettlementStatus.PENDING })
  status: SettlementStatus;

  @Column({ nullable: true })
  partnerReference: string;

  @Column({ nullable: true })
  bankReference: string;

  @Column({ nullable: true })
  failureReason: string;

  @Column({ default: false })
  requiresApproval: boolean;

  @Column({ nullable: true })
  approvedBy: string;

  @Column({ nullable: true })
  approvedAt: Date;

  /** Set when the settlement transitions to COMPLETED (#1214). */
  @Index('IDX_SETTLEMENT_COMPLETED_AT')
  @Column({ type: 'timestamp', nullable: true })
  completedAt: Date;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @DeleteDateColumn()
  deletedAt: Date;
}
