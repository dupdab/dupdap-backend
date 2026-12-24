#!/usr/bin/env ts-node
/**
 * CI check: fails if there are uncommitted migration files.
 * Ensures generated migrations are always committed before merging,
 * and that every migration filename follows the required convention.
 */
import { execSync } from 'child_process';
import { readdirSync } from 'fs';
import { join } from 'path';

/** Migration filenames must be `<13-digit timestamp>-<KebabName>.ts` (#1256). */
const MIGRATION_FILENAME_PATTERN = /^[0-9]{13}-[A-Za-z0-9-]+\.ts$/;

const MIGRATIONS_DIR = join(process.cwd(), 'src/database/migrations');

let output = '';
try {
  output = execSync('git status --porcelain src/database/migrations/', { encoding: 'utf8' });
} catch (err) {
  console.error('ERROR: Failed to inspect migration directory via git status.');
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

if (output.trim().length > 0) {
  console.error('ERROR: Uncommitted migration files detected:');
  console.error(output);
  console.error('');
  console.error('A migration was generated but not committed. To fix this:');
  console.error('  1. Generate the migration if you have not already:');
  console.error('       npm run migration:generate -- src/database/migrations/<Name>');
  console.error('  2. Review the generated file under src/database/migrations/.');
  console.error('  3. Stage and commit it:');
  console.error('       git add src/database/migrations/');
  console.error('       git commit -m "chore: add migration"');
  console.error('  4. Push your branch so CI can re-run this check.');
  process.exit(1);
}

let migrationFiles: string[] = [];
try {
  migrationFiles = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.ts'));
} catch (err) {
  console.error('ERROR: Failed to read migration directory:');
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const misnamed = migrationFiles.filter((name) => !MIGRATION_FILENAME_PATTERN.test(name));
if (misnamed.length > 0) {
  console.error('ERROR: Migration files with invalid names detected:');
  for (const name of misnamed) {
    console.error(`  ${name}`);
  }
  console.error('');
  console.error(
    `Migration filenames must match ^[0-9]{13}-[A-Za-z0-9-]+\\.ts$ ` +
      '(a 13-digit millisecond timestamp prefix, a hyphen, and a alphanumeric/kebab-case name), ' +
      'e.g. 1772500000000-AddMerchantSuspensionNotes.ts. ' +
      'Misnamed migrations can run out of order or be skipped entirely. ' +
      'Rename the file(s) above to the correct format and commit the rename.',
  );
  process.exit(1);
}

console.log('Migration check passed: no uncommitted or misnamed migration files.');
