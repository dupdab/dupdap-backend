import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

export type RuntimeConfigType = 'string' | 'number' | 'boolean' | 'json';

export interface RuntimeConfigSchemaEntry {
  type: RuntimeConfigType;
  defaultValue: unknown;
  description?: string;
}

export interface RuntimeConfigValidationResult {
  key: string;
  valid: boolean;
  storedValue: unknown;
  effectiveValue: unknown;
  error?: string;
}

/**
 * Schema of all known runtime config keys. Values are stored in the DB as
 * strings and parsed according to the declared type.
 */
export const RUNTIME_CONFIG_SCHEMA: Record<string, RuntimeConfigSchemaEntry> = {
  'app.maintenanceMode': {
    type: 'boolean',
    defaultValue: false,
    description: 'When true, the app serves maintenance responses.',
  },
  'app.maxUploadSizeMb': {
    type: 'number',
    defaultValue: 25,
    description: 'Maximum upload size in megabytes.',
  },
  'app.featureFlags': {
    type: 'json',
    defaultValue: {},
    description: 'JSON object of feature flag toggles.',
  },
  'app.supportEmail': {
    type: 'string',
    defaultValue: '',
    description: 'Support contact email address.',
  },
};

@Injectable()
export class RuntimeConfigService implements OnModuleInit {
  private readonly logger = new Logger(RuntimeConfigService.name);

  /** In-memory cache of validated, parsed runtime config values. */
  private readonly cache = new Map<string, unknown>();

  /**
   * Loads and validates every known runtime config key at startup so corrupt
   * DB values are caught immediately instead of at first use.
   */
  async onModuleInit(): Promise<void> {
    const results = await this.validateAll();
    for (const result of results) {
      if (!result.valid) {
        this.logger.warn(
          `Invalid runtime config value for "${result.key}": ${result.error}. Using default.`,
        );
      }
    }
  }

  /**
   * Validates all known runtime config keys against the schema. Invalid values
   * fall back to their schema defaults and are reported as invalid.
   */
  async validateAll(): Promise<RuntimeConfigValidationResult[]> {
    const results: RuntimeConfigValidationResult[] = [];
    for (const key of Object.keys(RUNTIME_CONFIG_SCHEMA)) {
      results.push(await this.validateKey(key));
    }
    return results;
  }

  /**
   * Validates a single runtime config key, caching the effective value.
   */
  async validateKey(key: string): Promise<RuntimeConfigValidationResult> {
    const entry = RUNTIME_CONFIG_SCHEMA[key];
    if (!entry) {
      return {
        key,
        valid: false,
        storedValue: undefined,
        effectiveValue: undefined,
        error: 'Unknown runtime config key',
      };
    }

    const storedValue = await this.readStoredValue(key);
    if (storedValue === undefined || storedValue === null) {
      this.cache.set(key, entry.defaultValue);
      return {
        key,
        valid: true,
        storedValue,
        effectiveValue: entry.defaultValue,
      };
    }

    const parsed = this.parseValue(storedValue, entry.type);
    if (!parsed.ok) {
      this.cache.set(key, entry.defaultValue);
      return {
        key,
        valid: false,
        storedValue,
        effectiveValue: entry.defaultValue,
        error: parsed.error,
      };
    }

    this.cache.set(key, parsed.value);
    return {
      key,
      valid: true,
      storedValue,
      effectiveValue: parsed.value,
    };
  }

  /**
   * Returns the validated value for a key, falling back to the schema default
   * when the key is unknown or not yet loaded.
   */
  get<T = unknown>(key: string): T {
    if (this.cache.has(key)) {
      return this.cache.get(key) as T;
    }
    const entry = RUNTIME_CONFIG_SCHEMA[key];
    return (entry ? entry.defaultValue : undefined) as T;
  }

  private parseValue(
    raw: unknown,
    type: RuntimeConfigType,
  ): { ok: true; value: unknown } | { ok: false; error: string } {
    const str = typeof raw === 'string' ? raw : String(raw);
    switch (type) {
      case 'string':
        return { ok: true, value: str };
      case 'number': {
        const num = Number(str);
        if (str.trim() === '' || Number.isNaN(num)) {
          return { ok: false, error: `expected number, got "${str}"` };
        }
        return { ok: true, value: num };
      }
      case 'boolean': {
        const normalized = str.trim().toLowerCase();
        if (normalized === 'true' || normalized === '1') {
          return { ok: true, value: true };
        }
        if (normalized === 'false' || normalized === '0') {
          return { ok: true, value: false };
        }
        return { ok: false, error: `expected boolean, got "${str}"` };
      }
      case 'json': {
        try {
          return { ok: true, value: JSON.parse(str) };
        } catch {
          return { ok: false, error: 'expected valid JSON' };
        }
      }
      default:
        return { ok: false, error: `unsupported type "${type}"` };
    }
  }

  /**
   * Reads the raw stored value for a key. Override or wire to the DB layer as
   * needed; returns undefined when no value is stored.
   */
  protected async readStoredValue(_key: string): Promise<unknown> {
    return undefined;
  }
}
