import { faker } from '@faker-js/faker';

export interface UserFactoryInput {
  email?: string;
  name?: string;
  password?: string;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  password: string;
  createdAt: Date;
}

export interface EntityFactoryInput {
  id?: string;
  name?: string;
  slug?: string;
}

export interface EntityRecord {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
}

/**
 * Generates a unique email address for test users.
 * Uses faker plus a monotonic counter to guarantee uniqueness even when
 * faker's internal RNG is seeded deterministically across tests.
 */
let uniqueCounter = 0;

function nextUniqueSuffix(): string {
  uniqueCounter += 1;
  return `${Date.now().toString(36)}-${uniqueCounter.toString(36)}`;
}

export function buildUser(overrides: UserFactoryInput = {}): UserRecord {
  const suffix = nextUniqueSuffix();
  const firstName = faker.person.firstName();
  const lastName = faker.person.lastName();

  return {
    id: faker.string.uuid(),
    email: overrides.email ?? `user-${suffix}@${faker.internet.domainName()}`,
    name: overrides.name ?? `${firstName} ${lastName}`,
    password: overrides.password ?? faker.internet.password({ length: 16 }),
    createdAt: faker.date.recent(),
  };
}

export function buildEntity(overrides: EntityFactoryInput = {}): EntityRecord {
  const suffix = nextUniqueSuffix();
  const name = overrides.name ?? faker.company.name();

  return {
    id: overrides.id ?? faker.string.uuid(),
    name,
    slug: overrides.slug ?? `${faker.helpers.slugify(name).toLowerCase()}-${suffix}`,
    createdAt: faker.date.recent(),
  };
}

export const factory = {
  user: buildUser,
  entity: buildEntity,
};

export default factory;
