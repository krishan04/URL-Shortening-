/**
 * Base62 encoding for non-negative BigInt identifiers.
 *
 * Alphabet: 0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ
 *
 * This is a reversible encoding, NOT encryption. It is used only to turn a
 * database-generated numeric identifier into a URL-safe short code; it
 * provides no confidentiality and must not be relied upon for security.
 *
 * All arithmetic is performed on BigInt so arbitrarily large identifiers are
 * handled without any conversion to JavaScript Number.
 */

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function encodeBase62(value: bigint): string {
  if (value < 0n) {
    throw new RangeError("Cannot encode a negative BigInt");
  }

  if (value === 0n) {
    return ALPHABET[0]!;
  }

  let remaining = value;
  let out = "";
  while (remaining > 0n) {
    out = ALPHABET[Number(remaining % 62n)]! + out;
    remaining = remaining / 62n;
  }

  return out;
}

export function decodeBase62(input: string): bigint {
  if (typeof input !== "string" || input.length === 0) {
    throw new TypeError("Input must be a non-empty string");
  }

  let result = 0n;
  for (const char of input) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) {
      throw new RangeError(`Invalid Base62 character: ${char}`);
    }
    result = result * 62n + BigInt(index);
  }

  return result;
}

export function isBase62(input: string): boolean {
  if (typeof input !== "string" || input.length === 0) {
    return false;
  }
  for (const char of input) {
    if (ALPHABET.indexOf(char) === -1) {
      return false;
    }
  }
  return true;
}
