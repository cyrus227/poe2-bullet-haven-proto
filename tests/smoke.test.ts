import { describe, expect, it } from 'vitest';
import { PROTOTYPE_VERSION } from '../src/main';

describe('bootstrap smoke check', () => {
  it('exports prototype bootstrap marker', () => {
    expect(PROTOTYPE_VERSION).toBe('0.1.0-bootstrap');
  });
});
