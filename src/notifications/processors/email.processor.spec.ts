import { EmailProcessor } from './email.processor';

describe('EmailProcessor idempotency', () => {
  it('does not create a second unique message ID on retry', async () => {
    const sendMail = jest.fn().mockRejectedValueOnce(new Error('SMTP timeout')).mockResolvedValueOnce({ messageId: 'smtp-ok' });
    const transporter = { sendMail } as any;
    const processor = new EmailProcessor(transporter);

    const jobData: any = {
      to: 'user@example.com',
      subject: 'Test',
      body: 'Hello',
    };

    await expect(processor.process(jobData)).rejects.toThrow('SMTP timeout');
    const firstMessageId = jobData.messageId;
    expect(firstMessageId).toBeDefined();

    await processor.process(jobData);

    expect(jobData.messageId).toBe(firstMessageId);
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(sendMail.mock.calls[0][0].headers['X-Idempotency-Key']).toBe(firstMessageId);
    expect(sendMail.mock.calls[1][0].headers['X-Idempotency-Key']).toBe(firstMessageId);
  });
});
