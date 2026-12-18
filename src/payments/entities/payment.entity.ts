import { Transform } from 'class-transformer';
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Check,
} from 'typeorm';
import { Merchant } from '../../merchants/entities/merchant.entity';
import { Settlement } from '../../settlements/entities/settlement.entity';
import { numericColumnTransformer } from '../../database/numeric-column.transformer';
import { encryptedColumnTransformer } from '../../security/encrypted-column.transformer';
@Index(['status', 'expiresAt'])
@Index('UQ_payments_stellar_mem

export enum PaymentStatus {
  PENDING = 'pending',
  CONFIRMED = 'confirmed',
  SETTLING = 'settling',
  SETTLED = 'settled',
  FAILED = 'failed',
  EXPIRED = 'expired',
  REFUNDED = 'refunded',
  PARTIALLY_REFUNDED = 'partially_refunded',
  CANCELLED = 'cancelled',
}

export enum PaymentNetwork {
  STELLAR = 'stellar',
}

@Entity('payments')
@Index(['merchantId', 'status'])
@Index(['merchantId', 'createdAt'])
@Index('UQ_payments_stellar_memo', ['stellarMemo'], { unique: true, where: '"stellarMemo" IS NOT NULL' })
@Index('IDX_payments_status_expires_at', ['status', 'expiresAt'])
// GIN index is created by migration 1772500000000; declared here so schema diffs don't drop it
@Index('IDX_payments_metadata_gin', ['metadata'], { synchronize: false })
@Check('CHK_payments_amount_usd_positive', '"amountUsd" > 0')
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  reference: string;

  @ManyToOne(() => Merchant, (merchant) => merchant.payments)
  @JoinColumn({ name: 'merchantId' })
  merchant: Merchant;

  @Index()
  @Column()
  merchantId: string;

  @Column({ type: 'decimal', precision: 18, scale: 6, transformer: numericColumnTransformer })
  amountUsd: string;

  @Column({ type: 'decimal', precision: 18, scale: 7, nullable: true, transformer: numericColumnTransformer })
  amountXlm: string | null;

  @Column({ type: 'decimal', precision: 18, scale: 6, nullable: true, transformer: numericColumnTransformer })
  amountUsdc: string | null;

  @Column({ nullable: true })
  currency: string;

  @Column({ type: 'enum', enum: PaymentNetwork, default: PaymentNetwork.STELLAR })
  network: PaymentNetwork;

  @Column({ type: 'enum', enum: PaymentStatus, default: PaymentStatus.PENDING })
  status: PaymentStatus;

  @Column({ nullable: true })
  stellarDepositAddress: string;

  // Matches IDX_payments_stellar_memo from migration 1772200000011 (partial, non-null memos only).
  @Index('IDX_payments_stellar_memo', { where: '"stellarMemo" IS NOT NULL' })
  @Column({ nullable: true })
  stellarMemo: string;

  @Column({ nullable: true })
  customerWalletAddress: string;

  @Column({ nullable: true })
  txHash: string;

  @Column({ nullable: true })
  description: string;

  @Column({
    type: 'text',
    nullable: true,
    transformer: encryptedColumnTransformer('payments.customerEmail'),
  })
  @Transform(({ value }) => maskEmail(value), { toPlainOnly: true })
  customerEmail: string;

  @Index('IDX_payments_metadata_gin', { synchronize: false })
  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, any>;

  @Column({ nullable: true })
  qrCode: string;

  @Column({ type: 'decimal', precision: 18, scale: 6, nullable: true, transformer: numericColumnTransformer })
  feeUsd: string | null;

  /** Fee rate (as a decimal fraction) captured when the payment was quoted/created.
   *  Settlement uses this snapshot so fee-config changes do not alter quoted amounts. */
  @Column({ type: 'decimal', precision: 10, scale: 6, nullable: true, transformer: numericColumnTransformer })
  feeRateAtCreation: string | null;

  @Column({ type: 'decimal', precision: 18, scale: 6, nullable: true, transformer: numericColumnTransformer })
  settlementAmountFiat: string | null;

  @Column({ nullable: true })
  settlementCurrency: string;

  @Index('IDX_payments_expires_at')
  @Column({ nullable: true })
  expiresAt: Date;

  /** Stellar ledger sequence number after which this payment cannot be confirmed.
   *  Mirrors expiry_ledger: u32 in the Soroban contract. */
  @Column({ type: 'int', nullable: true })
  expiryLedger: number;

  @Column({ nullable: true })
  confirmedAt: Date;

  @Column({ type: 'decimal', precision: 18, scale: 6, nullable: true, transformer: numericColumnTransformer })
  refundAmountUsd: string | null;

  @Column({ nullable: true })
  refundReason: string;

  @Column({ nullable: true })
  refundTxHash: string;

  @Column({ nullable: true })
  refundedAt: Date;

  @ManyToOne(() => Settlement, { nullable: true })
  @JoinColumn({ name: 'settlementId' })
  settlement: Settlement;

  @Column({ nullable: true })
  settlementId: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @DeleteDateColumn()
  deletedAt: Date;
}
