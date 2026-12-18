import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';

export interface DisputeEvidenceRecord {
  id: string;
  paymentId: string;
  disputeId: string;
  fileName: string;
  contentType: string;
  size: number;
  s3Key: string;
  url: string;
  createdAt: Date;
}

export interface UploadedEvidenceFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const ALLOWED_MIME_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

const MAX_EVIDENCE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const PRESIGNED_URL_EXPIRES_IN_SECONDS = 60 * 60; // 1 hour for admin review

@Injectable()
export class DisputesService {
  private readonly s3Client: S3Client;
  private readonly bucket: string;
  private readonly evidenceStore = new Map<string, DisputeEvidenceRecord[]>();

  constructor() {
    this.bucket = process.env.S3_EVIDENCE_BUCKET || process.env.S3_BUCKET || '';
    this.s3Client = new S3Client({
      region: process.env.AWS_REGION || process.env.S3_REGION || 'us-east-1',
    });
  }

  async uploadEvidence(
    paymentId: string,
    disputeId: string,
    file: UploadedEvidenceFile,
  ): Promise<DisputeEvidenceRecord> {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Evidence file is required');
    }

    const extension = ALLOWED_MIME_TYPES[file.mimetype];
    if (!extension) {
      throw new BadRequestException(
        'Unsupported evidence file type. Allowed types: PDF, JPEG, PNG',
      );
    }

    if (file.size > MAX_EVIDENCE_SIZE_BYTES || file.buffer.length > MAX_EVIDENCE_SIZE_BYTES) {
      throw new BadRequestException('Evidence file exceeds the 10 MB size limit');
    }

    if (!this.bucket) {
      throw new BadRequestException('Evidence storage bucket is not configured');
    }

    const evidenceId = randomUUID();
    const s3Key = `payments/${paymentId}/disputes/${disputeId}/evidence/${evidenceId}.${extension}`;

    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: s3Key,
        Body: file.buffer,
        ContentType: file.mimetype,
      }),
    );

    const url = await getSignedUrl(
      this.s3Client,
      new GetObjectCommand({ Bucket: this.bucket, Key: s3Key }),
      { expiresIn: PRESIGNED_URL_EXPIRES_IN_SECONDS },
    );

    const record: DisputeEvidenceRecord = {
      id: evidenceId,
      paymentId,
      disputeId,
      fileName: file.originalname,
      contentType: file.mimetype,
      size: file.buffer.length,
      s3Key,
      url,
      createdAt: new Date(),
    };

    const key = this.storeKey(paymentId, disputeId);
    const existing = this.evidenceStore.get(key) || [];
    existing.push(record);
    this.evidenceStore.set(key, existing);

    return record;
  }

  async listEvidence(paymentId: string, disputeId: string): Promise<DisputeEvidenceRecord[]> {
    const records = this.evidenceStore.get(this.storeKey(paymentId, disputeId)) || [];
    if (records.length === 0) {
      return [];
    }

    return Promise.all(
      records.map(async (record) => ({
        ...record,
        url: await getSignedUrl(
          this.s3Client,
          new GetObjectCommand({ Bucket: this.bucket, Key: record.s3Key }),
          { expiresIn: PRESIGNED_URL_EXPIRES_IN_SECONDS },
        ),
      })),
    );
  }

  async getEvidence(
    paymentId: string,
    disputeId: string,
    evidenceId: string,
  ): Promise<DisputeEvidenceRecord> {
    const records = this.evidenceStore.get(this.storeKey(paymentId, disputeId)) || [];
    const record = records.find((r) => r.id === evidenceId);
    if (!record) {
      throw new NotFoundException('Evidence not found');
    }

    const url = await getSignedUrl(
      this.s3Client,
      new GetObjectCommand({ Bucket: this.bucket, Key: record.s3Key }),
      { expiresIn: PRESIGNED_URL_EXPIRES_IN_SECONDS },
    );

    return { ...record, url };
  }

  private storeKey(paymentId: string, disputeId: string): string {
    return `${paymentId}:${disputeId}`;
  }
}
