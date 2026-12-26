const base = require('../../jest.config.base');

/** @type {import('jest').Config} */
const config = {
  ...base,
  testEnvironment: 'jsdom',
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: { jsx: 'react-jsx' } }],
    '^.+\\.jsx?$': ['ts-jest', { tsconfig: { jsx: 'react-jsx', allowJs: true } }],
  },
  testMatch: ['<rootDir>/src/__tests__/**/*.test.{ts,tsx}'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
  // marked は browser 条件で ESM を返すため、transform の対象に含める
  transformIgnorePatterns: ['/node_modules/(?!(marked)/)'],
  maxWorkers: 2,
  collectCoverageFrom: [...base.collectCoverageFrom],
};
module.exports = config;
