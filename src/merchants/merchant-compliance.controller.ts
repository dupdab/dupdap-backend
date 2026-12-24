  @Post('kyc/documents') uploadKycDocument(@Request() req: { user: { merchantId: string } }, @Body() body: { name: string; mimeType: string; data: string }) {
    return this.merchants.addKycDocument(req.user.merchantId, body);
  }

  @Post('compliance/documents')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: COMPLIANCE_DOCUMENT_MAX_BYTES } }),
  )
  @ApiOperation({
    summary: 'Upload compliance document',
    description:
      'Upload a compliance document (PDF, JPEG or PNG, up to 10 MB). ' +
      'The file is stored in S3 and a presigned URL is returned for admin review.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
      required: ['file'],
    },
  })
  @ApiOkResponse({ description: 'Document uploaded; presigned URL returned' })
  @ApiBadRequestResponse({ description: 'Missing, unsupported or oversized file' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
  async uploadComplianceDocument(
    @Request() req: { user: { merchantId: string } },
    @UploadedFile() file: UploadedComplianceFile,
  ) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Compliance document file is required');
    }

    const extension = COMPLIANCE_DOCUMENT_MIME_TYPES[file.mimetype];
    if (!extension) {
      throw new BadRequestException(
        'Unsupported compliance document type. Allowed types: PDF, JPEG, PNG',
      );
    }

    if (file.size > COMPLIANCE_DOCUMENT_MAX_BYTES || file.buffer.length > COMPLIANCE_DOCUMENT_MAX_BYTES) {
      throw new BadRequestException('Compliance document exceeds the 10 MB size limit');
    }

    const bucket = process.env.S3_COMPLIANCE_BUCKET || process.env.S3_BUCKET || '';
    if (!bucket) {
      throw new BadRequestException('Compliance document storage bucket is not configured');
    }

    const s3Client = new S3Client({
      region: process.env.AWS_REGION || process.env.S3_REGION || 'us-east-1',
    });

    const documentId = randomUUID();
    const s3Key = `merchants/${req.user.merchantId}/compliance/documents/${documentId}.${extension}`;

    await s3Client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: s3Key,
        Body: file.buffer,
        ContentType: file.mimetype,
      }),
    );

    const url = await getSignedUrl(
      s3Client,
      new GetObjectCommand({ Bucket: bucket, Key: s3Key }),
      { expiresIn: COMPLIANCE_DOCUMENT_URL_TTL_SECONDS },
    );

    return {
      id: documentId,
      merchantId: req.user.merchantId,
      fileName: file.originalname,
      contentType: file.mimetype,
      size: file.buffer.length,
      s3Key,
      url,
      createdAt: new Date(),
    };
  }
}

@ApiTags('merchant-compliance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('merchant')
export class MerchantComplianceController {
  constructor(private readonly merchants: MerchantsService) {}
  @Post('bank-accounts') addBankAccount(@Request() req: { user: { merchantId: string } }, @Body() body: { currency: string; accountNumber: string; routingNumber: string }) {
    return this.merchants.addBankAccount(req.user.merchantId, body);
  }
  @Patch('bank-accounts/:id/default') setDefault(@Request() req: { user: { merchantId: string } }, @Param('id') id: string) {
    return this.merchants.setDefaultBankAccount(req.user.merchantId, id);
  }
  @Post('kyc/documents') uploadKycDocument(@Request() req: { user: { merchantId: string } }, @Body() body: { name: string; mimeType: string; data: string }) {
    return this.merchants.addKycDocument(req.user.merchantId, body);
  }
}
