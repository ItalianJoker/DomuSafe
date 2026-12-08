import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GUEST_TOPICS,
  casaTabs,
  escapeWifiField,
  localDate,
  rruleToWeekdays,
  telHref,
  uuidv7,
  weekdaysToRrule,
  wifiJoinPayload,
} from '../../src/features/casa/model.js';

const root = resolve(import.meta.dirname, '../..');

describe('casa tabs', () => {
  it('keeps utilities on the free administrator and hides them from a guest', () => {
    expect(casaTabs('admin')).toEqual([
      'guest',
      'technical',
      'utilities',
      'deadline',
      'inventory',
      'automation',
      'houses',
    ]);
    expect(casaTabs('guest')).toEqual(['guest', 'houses']);
    expect(casaTabs('child')).toEqual([
      'guest',
      'technical',
      'deadline',
      'inventory',
      'automation',
      'houses',
    ]);
  });
});

describe('guest manual topics', () => {
  it('includes the gate topic aligned with the contracts catalogue', () => {
    expect(GUEST_TOPICS).toEqual(['wifi', 'intercom', 'gate', 'parcels', 'pets', 'plants']);
  });

  it('keeps the wireless code helper and guest panel out of the shell static graph', () => {
    const shell = readFileSync(resolve(root, 'src/components/shell/app-shell.tsx'), 'utf8');
    const router = readFileSync(resolve(root, 'src/router.tsx'), 'utf8');
    expect(shell).not.toContain('guest-panel');
    expect(shell).not.toContain('wifiJoinPayload');
    expect(router).toContain("import('@/features/casa/casa-page.js')");
  });
});

describe('wireless join payload', () => {
  it('builds an escaped WIFI payload from the network name and password', () => {
    expect(escapeWifiField('Casa;Nord\\A,B')).toBe('Casa\\;Nord\\\\A\\,B');
    expect(wifiJoinPayload(' DomuSafe ', 'p;ass')).toBe('WIFI:T:WPA;S:DomuSafe;P:p\\;ass;;');
    expect(wifiJoinPayload('   ', 'secret')).toBe('');
  });
});

describe('waste recurrence', () => {
  it('round-trips the selected weekdays', () => {
    expect(weekdaysToRrule(['FR', 'MO'])).toBe('FREQ=WEEKLY;BYDAY=MO,FR');
    expect(rruleToWeekdays('FREQ=WEEKLY;BYDAY=MO,FR')).toEqual(['MO', 'FR']);
    expect(weekdaysToRrule([])).toBeNull();
  });
});

describe('safety phone link', () => {
  it('accepts only an international number', () => {
    expect(telHref('+393331112233')).toBe('tel:+393331112233');
    expect(telHref('3331112233')).toBeNull();
    expect(telHref(null)).toBeNull();
  });
});

describe('browser identifiers', () => {
  it('builds a version-7 identifier and a calendar date', () => {
    expect(uuidv7(1_700_000_000_000)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(localDate(new Date(2026, 10, 4))).toBe('2026-11-04');
  });
});
