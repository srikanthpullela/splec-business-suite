/** End-to-end tests against a real PostgreSQL test database (RLS enforced). */
const swcTransform = require('./jest.swc');
module.exports = {
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/test/**/*.e2e-spec.ts'],
  transform: { '^.+\\.(t|j)s$': swcTransform },
  moduleNameMapper: { '^@splec/shared$': '<rootDir>/../../packages/shared/src/index.ts' },
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  globalSetup: '<rootDir>/test/global-setup.ts',
  testTimeout: 30000,
};
