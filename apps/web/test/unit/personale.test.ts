import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TAX_ITEM_KEYS } from '@domusafe/contracts';
import {
  isPersonaleTab,
  personaleTabs,
  resolveResidentId,
  taxLabel,
} from '../../src/features/personale/model.js';

describe('personale tabs', () => {
  it('keeps the rescue card for members and hides it from a guest', () => {
    expect(personaleTabs('admin')).toEqual([
      'card',
      'about',
      'vitals',
      'relationships',
      'services',
      'pets',
      'taxes',
      'accounts',
    ]);
    expect(personaleTabs('child')).toEqual([
      'card',
      'about',
      'vitals',
      'relationships',
      'services',
      'pets',
      'taxes',
      'accounts',
    ]);
    expect(personaleTabs('guest')).toEqual([]);
  });

  it('recognises deep-link tab ids', () => {
    expect(isPersonaleTab('taxes')).toBe(true);
    expect(isPersonaleTab('accounts')).toBe(true);
    expect(isPersonaleTab('unknown')).toBe(false);
  });
});

describe('resolveResidentId', () => {
  it('keeps an explicit pick when the person is still in the house', () => {
    const people = [{ id: 'a' }, { id: 'b' }];
    expect(resolveResidentId(people, 'b')).toBe('b');
    expect(resolveResidentId(people, null)).toBe('a');
  });

  it('falls back when the deep-link id is missing or the house is empty', () => {
    const people = [{ id: 'a' }, { id: 'b' }];
    expect(resolveResidentId(people, 'missing')).toBe('a');
    expect(resolveResidentId([], 'a')).toBeNull();
    expect(resolveResidentId([], null)).toBeNull();
  });
});

describe('multi-resident panels', () => {
  it('lets taxes, accounts and services pick any resident', () => {
    const root = resolve(import.meta.dirname, '../..');
    const premium = readFileSync(resolve(root, 'src/features/personale/premium-panels.tsx'), 'utf8');
    const services = readFileSync(resolve(root, 'src/features/personale/services-panel.tsx'), 'utf8');
    const page = readFileSync(resolve(root, 'src/features/personale/personale-page.tsx'), 'utf8');
    const router = readFileSync(resolve(root, 'src/router.tsx'), 'utf8');
    expect(premium).toContain('ResidentPicker');
    expect(premium).toContain('resolveResidentId');
    expect(premium).toContain('personale-queries');
    expect(premium).not.toMatch(/const resident = people\.data\?\.\[0\]/);
    expect(services).toContain('ResidentPicker');
    expect(services).toContain('resolveResidentId');
    expect(services).not.toMatch(/const resident = people\.data\?\.\[0\]/);
    expect(page).toContain('initialResidentId');
    expect(page).toContain('initialTab');
    expect(router).toMatch(/path:\s*'\/personale'/);
    expect(router).toContain("stringSearchParams(search, ['tab', 'resident'])");
  });
});

describe('tax labels', () => {
  it('writes every Italian tax item in full words', () => {
    const text = readFileSync(resolve(import.meta.dirname, '../../messages/it.json'), 'utf8');
    const messages = JSON.parse(text) as Record<string, string>;
    expect(messages.taxIsee).toBe('Indicatore della situazione economica equivalente');
    for (const key of TAX_ITEM_KEYS) {
      expect(taxLabel(key).length).toBeGreaterThan(8);
    }
    const banned = /\b(?:ISEE|IMU|TARI|IRPEF|CU)\b/u;
    for (const key of [
      'taxDeclaration',
      'taxPrecompiled',
      'taxIsee',
      'taxProperty',
      'taxWaste',
      'taxIncomeFirst',
      'taxIncomeSecond',
    ]) {
      expect(messages[key], key).not.toMatch(banned);
    }
  });
});
