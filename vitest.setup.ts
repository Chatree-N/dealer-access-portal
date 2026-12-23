import '@testing-library/jest-dom';
import { vi } from 'vitest';

vi.mock('server-only', () => ({}));

if (!process.env.STORAGE_DIR) {
  process.env.STORAGE_DIR = '.data-test';
}
