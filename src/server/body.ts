import 'server-only';

export const MAX_BODY_BYTES = 400 * 1024; // 400 KB

export type BoundedJsonResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: 413; reason: 'payload_too_large'; message: string }
  | { ok: false; status: 400; reason: 'invalid_json'; message: string };

export interface ReadBoundedJsonOptions {
  maxBytes?: number;
  allowEmpty?: boolean;
}

/**
 * Reads and parses JSON from a Request while strictly enforcing a size cap.
 * Rejects requests larger than `maxBytes` BEFORE or DURING reading, without
 * buffering oversized payloads in memory.
 */
export async function readBoundedJson<T = unknown>(
  req: Request,
  maxBytesOrOptions: number | ReadBoundedJsonOptions = MAX_BODY_BYTES
): Promise<BoundedJsonResult<T>> {
  const options =
    typeof maxBytesOrOptions === 'number'
      ? { maxBytes: maxBytesOrOptions, allowEmpty: false }
      : {
          maxBytes: maxBytesOrOptions.maxBytes ?? MAX_BODY_BYTES,
          allowEmpty: maxBytesOrOptions.allowEmpty ?? false,
        };

  const maxBytes = options.maxBytes;
  const allowEmpty = options.allowEmpty;

  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = parseInt(contentLengthHeader, 10);
    if (!Number.isNaN(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        reason: 'payload_too_large',
        message: `Request body exceeds maximum allowed size of ${Math.round(maxBytes / 1024)} KB`,
      };
    }
  }

  if (!req.body) {
    if (allowEmpty) {
      return { ok: true, data: {} as T };
    }
    return {
      ok: false,
      status: 400,
      reason: 'invalid_json',
      message: 'Invalid JSON request body',
    };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // Ignore cancel error
          }
          return {
            ok: false,
            status: 413,
            reason: 'payload_too_large',
            message: `Request body exceeds maximum allowed size of ${Math.round(maxBytes / 1024)} KB`,
          };
        }
        chunks.push(value);
      }
    }
  } catch {
    return {
      ok: false,
      status: 400,
      reason: 'invalid_json',
      message: 'Failed to read request body',
    };
  }

  if (chunks.length === 0) {
    if (allowEmpty) {
      return { ok: true, data: {} as T };
    }
    return {
      ok: false,
      status: 400,
      reason: 'invalid_json',
      message: 'Invalid JSON request body',
    };
  }

  const concatenated = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    concatenated.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder('utf-8').decode(concatenated);
  if (!text.trim()) {
    if (allowEmpty) {
      return { ok: true, data: {} as T };
    }
    return {
      ok: false,
      status: 400,
      reason: 'invalid_json',
      message: 'Invalid JSON request body',
    };
  }

  try {
    const data = JSON.parse(text) as T;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      status: 400,
      reason: 'invalid_json',
      message: 'Invalid JSON request body',
    };
  }
}
