# Contributing

## Lockfile consistency

This repository uses pnpm and commits `pnpm-lock.yaml`. CI installs dependencies with `pnpm install --frozen-lockfile`, which fails if `pnpm-lock.yaml` is out of sync with `package.json`.

When you add, remove, or update dependencies:

1. Run `pnpm install` locally to update `pnpm-lock.yaml`.
2. Commit the updated `pnpm-lock.yaml` together with your `package.json` changes.
3. Verify consistency before pushing by running `pnpm install --frozen-lockfile`.

Do not hand-edit `pnpm-lock.yaml`, and do not merge changes that leave the lockfile out of sync with `package.json`.
