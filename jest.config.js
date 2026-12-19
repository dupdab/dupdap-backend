module.exports = {
  moduleFileExtensions: ["js", "json", "ts"],
  rootDir: ".",
  testRegex: "src/.*\\.spec\\.ts$",
  transform: {
    "^.+\\.(t|j)s$": [
      "ts-jest",
      { isolatedModules: true, tsconfig: { allowJs: true } },
    ],
  },
  collectCoverageFrom: [
    "src/**/*.(t|j)s",
    "!src/**/*.module.ts",
    "!src/main.ts",
    "!src/**/*.spec.ts",
    "!src/**/*.mock.ts",
  ],
  coverageDirectory: "coverage",
  coverageReporters: ["lcov", "json-summary", "text-summary"],
  coverageThreshold: {
    global: {
      lines: 70,
      branches: 70,
      functions: 70,
      statements: 70,
    },
  },
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  transformIgnorePatterns: ["node_modules/(?!.pnpm|uuid)"],
  testEnvironment: "node",
  projects: [
    {
      displayName: "unit",
      testRegex: "src/.*\\.spec\\.ts$",
      testPathIgnorePatterns: ["/node_modules/", "\\.e2e-spec\\.ts$"],
    },
    {
      displayName: "e2e",
      testRegex: "src/.*\\.e2e-spec\\.ts$",
      globalSetup: "<rootDir>/test/global-setup.ts",
      globalTeardown: "<rootDir>/test/global-teardown.ts",
    },
  ],
};
