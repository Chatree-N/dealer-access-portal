import { describe, it, expect } from 'vitest';
import { readBoundedJson, MAX_BODY_BYTES } from '@/server/body';

describe('readBoundedJson', () => {
  it('rejects requests with Content-Length exceeding 400 KB before reading body', async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    });

    const req = new Request('http://localhost/test', {
      method: 'POST',
      body: stream,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(MAX_BODY_BYTES + 1),
      },
      // @ts-expect-error duplex required for streaming in Node
      duplex: 'half',
    });

    const result = await readBoundedJson(req);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(413);
      expect(result.reason).toBe('payload_too_large');
    }
  });

  it('rejects requests exceeding 400 KB during stream reading when Content-Length is missing or small', async () => {
    const chunk = new Uint8Array(100 * 1024); // 100 KB
    let chunksSent = 0;

    const stream = new ReadableStream({
      pull(controller) {
        if (chunksSent < 5) {
          controller.enqueue(chunk);
          chunksSent++;
        } else {
          controller.close();
        }
      },
    });

    const req = new Request('http://localhost/test', {
      method: 'POST',
      body: stream,
      headers: {
        'Content-Type': 'application/json',
      },
      // @ts-expect-error duplex required for streaming in Node
      duplex: 'half',
    });

    const result = await readBoundedJson(req);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(413);
      expect(result.reason).toBe('payload_too_large');
    }
  });

  it('rejects empty or invalid JSON with 400 and invalid_json reason', async () => {
    const req = new Request('http://localhost/test', {
      method: 'POST',
      body: '{"invalid: json',
      headers: { 'Content-Type': 'application/json' },
    });

    const result = await readBoundedJson(req);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(400);
      expect(result.reason).toBe('invalid_json');
    }
  });

  it('successfully parses valid JSON within 400 KB', async () => {
    const payload = { branchCode: '0001', hello: 'world' };
    const req = new Request('http://localhost/test', {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
    });

    const result = await readBoundedJson<{ branchCode: string; hello: string }>(req);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toEqual(payload);
    }
  });

  describe('allowEmpty option', () => {
    it('returns empty object when allowEmpty is true and body is empty', async () => {
      const req = new Request('http://localhost/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      const result = await readBoundedJson(req, { allowEmpty: true });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.data).toEqual({});
      }
    });

    it('rejects invalid JSON even when allowEmpty is true if body is non-empty', async () => {
      const req = new Request('http://localhost/test', {
        method: 'POST',
        body: 'not a valid json',
        headers: { 'Content-Type': 'application/json' },
      });

      const result = await readBoundedJson(req, { allowEmpty: true });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.status).toBe(400);
        expect(result.reason).toBe('invalid_json');
      }
    });

    it('parses valid JSON when allowEmpty is true', async () => {
      const payload = { roomId: 'r-custom-123' };
      const req = new Request('http://localhost/test', {
        method: 'POST',
        body: JSON.stringify(payload),
        headers: { 'Content-Type': 'application/json' },
      });

      const result = await readBoundedJson<{ roomId: string }>(req, { allowEmpty: true });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.data).toEqual(payload);
      }
    });
  });
});
