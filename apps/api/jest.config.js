// Unit tests: src/**/*.spec.ts (no database).
module.exports = {
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/src/**/*.spec.ts'],
  transform: { '^.+\\.(t|j)s$': require('./jest.swc') },
  moduleNameMapper: { '^@splec/shared$': '<rootDir>/../../packages/shared/src/index.ts' },
};
