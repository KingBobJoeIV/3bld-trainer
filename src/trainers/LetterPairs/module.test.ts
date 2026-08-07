/**
 * Registry-contract smoke test.
 *
 * Importing the default export pulls in the whole trainer: every screen, the
 * shared components, the storage barrel and the CSS. If any of that has a
 * circular import, a bad path or a module-level side effect that needs a DOM,
 * this test is where it surfaces — long before the orchestrator wires the
 * module into `trainers`.
 */

import { describe, expect, it } from 'vitest';
import letterPairs from './index';
import pairEncoding from '../PairEncoding/index';
import type { TrainerModule } from '../registry';

function expectValidModule(module: TrainerModule) {
  expect(typeof module.id).toBe('string');
  expect(module.id).toMatch(/^[a-z0-9-]+$/);
  expect(module.title.length).toBeGreaterThan(0);
  expect(module.description.length).toBeGreaterThan(0);
  expect(typeof module.component).toBe('function');
  expect(Number.isFinite(module.order)).toBe(true);
}

describe('trainer modules', () => {
  it('letter-pairs matches the registry contract', () => {
    expectValidModule(letterPairs);
    expect(letterPairs.id).toBe('letter-pairs');
    expect(letterPairs.group).toBe('pairs');
    expect(letterPairs.order).toBe(10);
  });

  it('pair-encoding matches the registry contract', () => {
    expectValidModule(pairEncoding);
    expect(pairEncoding.id).toBe('pair-encoding');
    expect(pairEncoding.group).toBe('pairs');
    expect(pairEncoding.order).toBe(11);
  });

  it('the two modules do not collide', () => {
    expect(letterPairs.id).not.toBe(pairEncoding.id);
    expect(letterPairs.order).not.toBe(pairEncoding.order);
  });
});
