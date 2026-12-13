import { describe, it, expect } from 'vitest';
import { useDrive, DRIVE_IDLE } from './store';
describe('drive store', () => {
  it('registers', () => {
    expect(useDrive).toBeTruthy();
    expect(DRIVE_IDLE).toBeTruthy();
  });
});
