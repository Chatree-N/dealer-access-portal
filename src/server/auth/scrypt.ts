import crypto from 'node:crypto';

export const SCRYPT_N = 16384;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
export const SCRYPT_KEYLEN = 64; // 64 bytes = 128 hex chars
export const SCRYPT_SALTLEN = 16; // 16 bytes = 32 hex chars

/**
 * Hashes a plaintext password using Node's built-in crypto.scrypt.
 * Output format: scrypt$<N>$<r>$<p>$<salt_hex>$<derived_key_hex>
 */
export async function hashPassword(password: string): Promise<string> {
  if (!password || typeof password !== 'string') {
    throw new Error('Password must be a non-empty string');
  }

  const salt = crypto.randomBytes(SCRYPT_SALTLEN);
  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      SCRYPT_KEYLEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 },
      (err, derived) => {
        if (err) reject(err);
        else resolve(derived);
      }
    );
  });

  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derivedKey.toString('hex')}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash in constant time.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }

  const costN = parseInt(parts[1], 10);
  const blockSizeR = parseInt(parts[2], 10);
  const parallelP = parseInt(parts[3], 10);
  const saltHex = parts[4];
  const expectedKeyHex = parts[5];

  if (isNaN(costN) || isNaN(blockSizeR) || isNaN(parallelP)) {
    return false;
  }

  // Salt and expected key validation
  if (!saltHex || !expectedKeyHex || saltHex.length % 2 !== 0 || expectedKeyHex.length % 2 !== 0) {
    return false;
  }

  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expectedKey = Buffer.from(expectedKeyHex, 'hex');

    const derivedKey = await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(
        password,
        salt,
        expectedKey.length,
        { N: costN, r: blockSizeR, p: parallelP, maxmem: 64 * 1024 * 1024 },
        (err, derived) => {
          if (err) reject(err);
          else resolve(derived);
        }
      );
    });

    if (derivedKey.length !== expectedKey.length) {
      return false;
    }

    return crypto.timingSafeEqual(derivedKey, expectedKey);
  } catch {
    return false;
  }
}
