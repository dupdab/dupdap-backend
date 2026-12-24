import { Logger } from '@nestjs/common';
import { DataCorruptionException } from '../exceptions/data-corruption.exception';
import { NumericTransformer } from './numeric.transformer';

describe('NumericTransformer', () => {
  let transformer: NumericTransformer;

  beforeEach(() => {
    transformer = new NumericTransformer();
  });

  describe('to', () => {
    it('should return the numeric value unchanged', () => {
      expect(transformer.to(42)).toBe(42);
      expect(transformer.to(3.14)).toBe(3.14);
    });

    it.each([NaN, Infinity, -Infinity])(
      'throws DataCorruptionException for invalid numeric value %s',
      (value) => {
        expect(() => transformer.to(value)).toThrow(DataCorruptionException);
      },
    );

    it('should return null when value is null', () => {
      expect(transformer.to(null)).toBeNull();
    });

    it('should return undefined when value is undefined', () => {
      expect(transformer.to(undefined)).toBeUndefined();
    });
  });

  describe('from', () => {
    it('should convert a numeric string to a number', () => {
      expect(transformer.from('42')).toBe(42);
      expect(transformer.from('3.14')).toBe(3.14);
    });

    it('should return a number unchanged', () => {
      expect(transformer.from(42)).toBe(42);
    });

    it.each([NaN, Infinity, -Infinity, 'NaN', 'Infinity', '-Infinity'])(
      'throws DataCorruptionException for invalid numeric string %s',
      (value) => {
        expect(() => transformer.from(value as number | string)).toThrow(DataCorruptionException);
      },
    );

    it('throws a contextual corruption error and logs available row context', () => {
      const loggerError = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      try {
        expect(() => transformer.from('NaN', { columnName: 'amount', rowId: 'row-1' })).toThrow(
          expect.objectContaining({
            name: 'DataCorruptionException',
            message: expect.stringContaining('column "amount", row "row-1"'),
          }),
        );
        expect(loggerError).toHaveBeenCalledWith(
          expect.stringContaining('column "amount", row "row-1"'),
        );
      } finally {
        loggerError.mockRestore();
      }
    });

    it('should return null when value is null', () => {
      expect(transformer.from(null)).toBeNull();
    });

    it('should return null when value is undefined', () => {
      expect(transformer.from(undefined)).toBeNull();
    });
  });
});
