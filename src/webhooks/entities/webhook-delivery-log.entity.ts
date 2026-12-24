import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";

@Entity("webhook_delivery_logs")
export class WebhookDeliveryLog {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column()
  webhookId: string;

  @Column({ nullable: true })
  eventId: string;

  @Column()
  event: string;

  @Column()
  requestUrl: string;

  @Column("text")
  requestBody: string;

  @Column({ default: 1 })
  attemptNumber: number;

  @Column({ default: "failure" })
  status: "success" | "failure";

  @Column({ nullable: true })
  responseCode: number;

  @Column({ type: "text", nullable: true })
  error: string;

  /** First 2KB of the response body, for both 2xx and failed attempts (#1239). */
  @Column({ type: "text", nullable: true })
  responseBody: string;

  /** True when the stored response body was truncated at 2KB (#1239). */
  @Column({ default: false })
  responseBodyTruncated: boolean;

  @Column({ default: 0 })
  retryDelayMs: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
