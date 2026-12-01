import { defineConfig } from 'vitest/config';

// Minimal, isolated test config added for the account-disable / 401 auto-logout
// hardening. fsdk-ts previously had no test framework; see TRACER report.
export default defineConfig({
  test: {
    environment: 'happy-dom',
    globals: false,
    setupFiles: ['src/__tests__/setup.ts'],
    // conformance/*.test.mjs: the Node conformance runner's own unit tests (TABLE-PLAN §4: widened only because it lives outside src/)
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'conformance/**/*.test.mjs'],
  },
});
