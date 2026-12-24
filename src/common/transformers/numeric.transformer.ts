import { Logger } from '@nestjs/common';
import { ValueTransformer } from 'typeorm';
import {
  DataCorruptionContext,
  DataCorruptionException,
} from '../exceptions/data-corruption.exception';

export class NumericTransformer implements ValueTransformer {
  private readonly logger = new Logger(NumericTransformer.name);

  to(value?: number | null, context?: DataCorruptionContext): number | null {
    if (value === null || value === undefined) {
      return null;
    }
    return this.ensureFinite(value, context);
  }

  /**
   * TypeORM passes only the column value to ValueTransformer methods, not the
   * entity or row ID. Direct callers with row context can pass it explicitly.
   */
  from(value?: string | number | null, context?: DataCorruptionContext): number | null {
    if (value === null || value === undefined) {
      return null;
    }

    const numericValue =
      typeof value === 'number' ? value : value.trim() === '' ? NaN : Number(value);
    return this.ensureFinite(numericValue, context);
  }

  private ensureFinite(value: number, context?: DataCorruptionContext): number {
    if (!Number.isFinite(value)) {
      const error = new DataCorruptionException(context);
      if (context?.columnName || context?.rowId !== undefined) {
        this.logger.error(error.message);
      }
      throw error;
    }

    return value;
  }
}
