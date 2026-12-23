import { describe, it, expect } from 'vitest';
import { makeDemoSignaturePng } from '@/db/demo-png';
import { MAX_SIGNATURE_BYTES, validateSignature } from '@/server/signature';

describe('makeDemoSignaturePng', () => {
  it('is deterministic per seed and differs across seeds', () => {
    expect(makeDemoSignaturePng('Anchalee Rattana').equals(makeDemoSignaturePng('Anchalee Rattana'))).toBe(true);
    expect(makeDemoSignaturePng('Anchalee Rattana').equals(makeDemoSignaturePng('Preecha Sombat'))).toBe(false);
    expect(makeDemoSignaturePng().equals(makeDemoSignaturePng())).toBe(true);
  });

  it('produces several distinct styles', () => {
    const names = ['A B', 'C D', 'E F', 'G H', 'I J', 'K L', 'M N', 'O P'];
    expect(new Set(names.map((n) => makeDemoSignaturePng(n).toString('base64'))).size).toBe(names.length);
  });

  it('is a valid, small PNG that passes signature validation', () => {
    const png = makeDemoSignaturePng('Wirat Suksan');
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(480);
    expect(png.readUInt32BE(20)).toBe(160);
    expect(png.length).toBeLessThan(MAX_SIGNATURE_BYTES);
    const result = validateSignature({ kind: 'drawn', value: `data:image/png;base64,${png.toString('base64')}` });
    expect(result.kind).toBe('drawn');
  });
});
