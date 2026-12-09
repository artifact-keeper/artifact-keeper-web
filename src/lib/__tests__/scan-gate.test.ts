import { describe, it, expect } from 'vitest';
import {
  describeBlockOnPolicyViolation,
  describeSeverityThreshold,
  severityThresholdState,
} from '@/lib/scan-gate';

// The proxy scan gate (artifact-keeper `ProxySeverityGate::from_config` and
// `proxy_severity_gate_for_row`, #1255): record_only never blocks; with the
// switch off any finding blocks and the threshold is ignored; with it on only
// findings at or above the threshold block.
describe('severityThresholdState', () => {
  it.each([
    [false, 'fail_open', 'switch_off'],
    [false, 'fail_closed', 'switch_off'],
    [true, 'fail_open', 'applied'],
    [true, 'fail_closed', 'applied'],
    [true, 'record_only', 'record_only'],
    [false, 'record_only', 'record_only'],
    // Not reported, or a value the backend reads as its default (fail open).
    [true, undefined, 'applied'],
    [false, undefined, 'switch_off'],
    [true, 'something_new', 'applied'],
  ] as const)('switch %s, action %s -> %s', (block, action, expected) => {
    expect(severityThresholdState(block, action)).toBe(expected);
  });
});

describe('describeBlockOnPolicyViolation', () => {
  it('off: any finding blocks and the threshold is not used', () => {
    const text = describeBlockOnPolicyViolation(false, 'fail_closed');
    expect(text).toMatch(/^Off: a proxied download with any Low, Medium, High or Critical finding is blocked/);
    expect(text).toMatch(/the severity threshold is not used/);
    expect(text).toMatch(/Record only/);
  });

  it('on: only findings at or above the threshold block', () => {
    expect(describeBlockOnPolicyViolation(true, 'fail_open')).toBe(
      'On: a proxied download is blocked only if a finding is at or above the severity threshold.',
    );
  });

  it('record only: not used, whatever the switch', () => {
    for (const block of [true, false]) {
      expect(describeBlockOnPolicyViolation(block, 'record_only')).toMatch(
        /^Not used: the proxy scan action is Record only/,
      );
    }
  });
});

describe('describeSeverityThreshold', () => {
  it('names the switch it waits on', () => {
    expect(describeSeverityThreshold('switch_off')).toMatch(/“Block on policy violation” is off/);
    expect(describeSeverityThreshold('switch_off', 'Block on Violation')).toMatch(
      /“Block on Violation” is off/,
    );
  });

  it('says a finding with no recorded severity still blocks when applied', () => {
    expect(describeSeverityThreshold('applied')).toMatch(/no recorded severity always blocks/);
  });

  it('says Record only never blocks', () => {
    expect(describeSeverityThreshold('record_only')).toMatch(/Record only, which never blocks/);
  });
});
