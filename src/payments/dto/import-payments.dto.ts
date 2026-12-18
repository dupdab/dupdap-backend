export interface PaymentImportRow {
  rowNumber: number;
  amount?: string | number | null;
  reference?: string | null;
  [key: string]: unknown;
}

export interface PaymentImportRowError {
  rowNumber: number;
  missingFields: string[];
}

export interface PaymentImportValidationResult {
  valid: boolean;
  errors: PaymentImportRowError[];
}

const REQUIRED_FIELDS = ['amount', 'reference'] as const;

function isMissing(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value === 'string') {
    return value.trim().length === 0;
  }
  return false;
}

/**
 * Validates all CSV rows before any import occurs (two-phase, all-or-nothing).
 * Returns the row numbers and missing required fields for every invalid row.
 */
export function validatePaymentImportRows(
  rows: PaymentImportRow[],
): PaymentImportValidationResult {
  const errors: PaymentImportRowError[] = [];

  for (const row of rows) {
    const missingFields: string[] = [];

    for (const field of REQUIRED_FIELDS) {
      if (isMissing(row[field])) {
        missingFields.push(field);
      }
    }

    if (missingFields.length > 0) {
      errors.push({ rowNumber: row.rowNumber, missingFields });
    }
  }

  return { valid: errors.length === 0, errors };
}
