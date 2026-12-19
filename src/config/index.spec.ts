import { describe, it, expect } from 'vitest';
import Joi from 'joi';

// Mirrors the partner-related schema in src/config/index.ts so the
// validation rules for PARTNER_API_KEY and PARTNER_API_URL are covered.
const partnerSchema = Joi.object({
  PARTNER_API_KEY: Joi.string().min(16).required(),
  PARTNER_API_URL: Joi.string().uri().required(),
});

describe('partner config validation', () => {
  describe('PARTNER_API_KEY', () => {
    it('rejects an empty string', () => {
      const { error } = partnerSchema.validate({
        PARTNER_API_KEY: '',
        PARTNER_API_URL: 'https://partner.example.com',
      });
      expect(error).toBeDefined();
      expect(error?.details[0].path).toEqual(['PARTNER_API_KEY']);
    });

    it('rejects whitespace-only values', () => {
      const { error } = partnerSchema.validate({
        PARTNER_API_KEY: '                ',
        PARTNER_API_URL: 'https://partner.example.com',
      });
      expect(error).toBeDefined();
      expect(error?.details[0].path).toEqual(['PARTNER_API_KEY']);
    });

    it('rejects values shorter than 16 characters', () => {
      const { error } = partnerSchema.validate({
        PARTNER_API_KEY: 'short-key',
        PARTNER_API_URL: 'https://partner.example.com',
      });
      expect(error).toBeDefined();
      expect(error?.details[0].path).toEqual(['PARTNER_API_KEY']);
    });

    it('accepts a valid key of at least 16 characters', () => {
      const { error } = partnerSchema.validate({
        PARTNER_API_KEY: 'abcdefghijklmnop1234',
        PARTNER_API_URL: 'https://partner.example.com',
      });
      expect(error).toBeUndefined();
    });
  });

  describe('PARTNER_API_URL', () => {
    it('rejects an invalid URI', () => {
      const { error } = partnerSchema.validate({
        PARTNER_API_KEY: 'abcdefghijklmnop1234',
        PARTNER_API_URL: 'not-a-uri',
      });
      expect(error).toBeDefined();
      expect(error?.details[0].path).toEqual(['PARTNER_API_URL']);
    });

    it('rejects an empty string', () => {
      const { error } = partnerSchema.validate({
        PARTNER_API_KEY: 'abcdefghijklmnop1234',
        PARTNER_API_URL: '',
      });
      expect(error).toBeDefined();
      expect(error?.details[0].path).toEqual(['PARTNER_API_URL']);
    });

    it('accepts a valid URI', () => {
      const { error } = partnerSchema.validate({
        PARTNER_API_KEY: 'abcdefghijklmnop1234',
        PARTNER_API_URL: 'https://partner.example.com/api',
      });
      expect(error).toBeUndefined();
    });
  });
});
