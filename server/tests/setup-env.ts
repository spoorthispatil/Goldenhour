import { TEST_DATABASE_URL } from './test-database';

// Runs before each test file imports application modules, so the Prisma client
// and env.ts both see the throwaway test database.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.JWT_SECRET = 'goldenhour-test-only-secret';
// The manual dispatch desk is what most of the API suite exercises: a call must
// stay queued until the dispatcher assigns it, instead of intake grabbing the
// ambulance and bed first. The automatic dispatch path has its own test below.
process.env.AUTO_DISPATCH_ENABLED = 'false';
