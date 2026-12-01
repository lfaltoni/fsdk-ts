// fsdk-ts — TypeScript Library for Foundation-SDK Applications
// Export all modules for easy consumption

export * from './types';
export * from './api';
export * from './hooks';
export * from './utils';
// The table module is NOT re-exported here: it needs @tanstack/react-table (an optional peer), so importing it
// from the main barrel broke every consumer without TanStack. Import it from 'fsdk-ts/table'.
// Guard: src/__tests__/barrel/noTanstack.test.ts.
export * from './toast';
export * from './dev';
