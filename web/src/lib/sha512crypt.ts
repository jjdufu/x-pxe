// 纯 TypeScript 实现 glibc SHA-512 crypt（$6$，5000 轮），不依赖 crypto.subtle，在纯 HTTP 与 HTTPS 环境下均可本地生成口令哈希。
const MASK64 = 0xffffffffffffffffn;
const CRYPT_ALPHABET = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ROUNDS = 5000;

const SHA512_IV: readonly bigint[] = [
  0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
];

const SHA512_K: readonly bigint[] = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

function rotr64(x: bigint, shift: bigint): bigint {
  return (x >> shift) | ((x << (64n - shift)) & MASK64);
}

/** 计算给定字节块的 SHA-512 摘要（64 字节）。 */
export function sha512Bytes(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const paddedLen = Math.ceil((total + 17) / 128) * 128;
  const buf = new Uint8Array(paddedLen);
  let pos = 0;
  for (const chunk of chunks) {
    buf.set(chunk, pos);
    pos += chunk.length;
  }
  buf[pos] = 0x80;
  const bitLen = BigInt(total) * 8n;
  for (let i = 0; i < 8; i += 1) {
    buf[paddedLen - 1 - i] = Number((bitLen >> BigInt(i * 8)) & 0xffn);
  }

  let h0 = SHA512_IV[0] ?? 0n;
  let h1 = SHA512_IV[1] ?? 0n;
  let h2 = SHA512_IV[2] ?? 0n;
  let h3 = SHA512_IV[3] ?? 0n;
  let h4 = SHA512_IV[4] ?? 0n;
  let h5 = SHA512_IV[5] ?? 0n;
  let h6 = SHA512_IV[6] ?? 0n;
  let h7 = SHA512_IV[7] ?? 0n;

  const w = new BigUint64Array(80);
  for (let offset = 0; offset < paddedLen; offset += 128) {
    for (let i = 0; i < 16; i += 1) {
      const b = offset + i * 8;
      w[i] =
        (BigInt(buf[b] ?? 0) << 56n) |
        (BigInt(buf[b + 1] ?? 0) << 48n) |
        (BigInt(buf[b + 2] ?? 0) << 40n) |
        (BigInt(buf[b + 3] ?? 0) << 32n) |
        (BigInt(buf[b + 4] ?? 0) << 24n) |
        (BigInt(buf[b + 5] ?? 0) << 16n) |
        (BigInt(buf[b + 6] ?? 0) << 8n) |
        BigInt(buf[b + 7] ?? 0);
    }
    for (let i = 16; i < 80; i += 1) {
      const w15 = w[i - 15] ?? 0n;
      const w2 = w[i - 2] ?? 0n;
      const s0 = rotr64(w15, 1n) ^ rotr64(w15, 8n) ^ (w15 >> 7n);
      const s1 = rotr64(w2, 19n) ^ rotr64(w2, 61n) ^ (w2 >> 6n);
      w[i] = ((w[i - 16] ?? 0n) + s0 + (w[i - 7] ?? 0n) + s1) & MASK64;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 80; i += 1) {
      const s1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ ((~e & MASK64) & g);
      const temp1 = (h + s1 + ch + (SHA512_K[i] ?? 0n) + (w[i] ?? 0n)) & MASK64;
      const s0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) & MASK64;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) & MASK64;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & MASK64;
    }

    h0 = (h0 + a) & MASK64;
    h1 = (h1 + b) & MASK64;
    h2 = (h2 + c) & MASK64;
    h3 = (h3 + d) & MASK64;
    h4 = (h4 + e) & MASK64;
    h5 = (h5 + f) & MASK64;
    h6 = (h6 + g) & MASK64;
    h7 = (h7 + h) & MASK64;
  }

  const out = new Uint8Array(64);
  const words = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let i = 0; i < 8; i += 1) {
    const word = words[i] ?? 0n;
    for (let j = 0; j < 8; j += 1) {
      out[i * 8 + j] = Number((word >> BigInt((7 - j) * 8)) & 0xffn);
    }
  }
  return out;
}

function repeatToLength(src: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let pos = 0;
  while (pos < length) {
    const take = Math.min(src.length, length - pos);
    out.set(src.subarray(0, take), pos);
    pos += take;
  }
  return out;
}

function b64From24Bit(b2: number, b1: number, b0: number, count: number): string {
  let w = ((b2 & 0xff) << 16) | ((b1 & 0xff) << 8) | (b0 & 0xff);
  let out = "";
  for (let i = 0; i < count; i += 1) {
    out += CRYPT_ALPHABET[w & 0x3f] ?? ".";
    w >>>= 6;
  }
  return out;
}

const CRYPT_ORDER: readonly [number, number, number][] = [
  [0, 21, 42], [22, 43, 1], [44, 2, 23], [3, 24, 45], [25, 46, 4], [47, 5, 26], [6, 27, 48],
  [28, 49, 7], [50, 8, 29], [9, 30, 51], [31, 52, 10], [53, 11, 32], [12, 33, 54], [34, 55, 13],
  [56, 14, 35], [15, 36, 57], [37, 58, 16], [59, 17, 38], [18, 39, 60], [40, 61, 19], [62, 20, 41],
];

/** 使用 CSPRNG 生成指定长度的 crypt 盐值（默认 16 字符）。 */
export function generateCryptSalt(length = 16): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) out += CRYPT_ALPHABET[byte % CRYPT_ALPHABET.length] ?? "a";
  return out;
}

/** 生成标准 glibc `$6$`（SHA-512 crypt，5000 轮）口令哈希。 */
export function sha512Crypt(password: string, rawSalt?: string): string {
  const cleanSalt = (rawSalt ?? generateCryptSalt(16)).replace(/[^./0-9A-Za-z]/gu, "").slice(0, 16) || generateCryptSalt(16);
  const encoder = new TextEncoder();
  const key = encoder.encode(password);
  const salt = encoder.encode(cleanSalt);

  // 1. 摘要 B = SHA-512(key + salt + key)
  const digestB = sha512Bytes([key, salt, key]);

  // 2. 摘要 A
  const chunksA: Uint8Array[] = [key, salt];
  for (let remaining = key.length; remaining > 0; remaining -= 64) {
    chunksA.push(remaining >= 64 ? digestB : digestB.subarray(0, remaining));
  }
  for (let cnt = key.length; cnt > 0; cnt >>>= 1) {
    chunksA.push((cnt & 1) !== 0 ? digestB : key);
  }
  let digestA = sha512Bytes(chunksA);

  // 3. 序列 P（基于 key 重复 key.length 次）
  const chunksP: Uint8Array[] = [];
  for (let i = 0; i < key.length; i += 1) chunksP.push(key);
  const seqP = repeatToLength(sha512Bytes(chunksP), key.length);

  // 4. 序列 S（基于 salt 重复 16 + A[0] 次）
  const chunksS: Uint8Array[] = [];
  const sCount = 16 + (digestA[0] ?? 0);
  for (let i = 0; i < sCount; i += 1) chunksS.push(salt);
  const seqS = repeatToLength(sha512Bytes(chunksS), salt.length);

  // 5. 5000 轮迭代
  for (let i = 0; i < ROUNDS; i += 1) {
    const chunksC: Uint8Array[] = [];
    const odd = (i & 1) !== 0;
    chunksC.push(odd ? seqP : digestA);
    if (i % 3 !== 0) chunksC.push(seqS);
    if (i % 7 !== 0) chunksC.push(seqP);
    chunksC.push(odd ? digestA : seqP);
    digestA = sha512Bytes(chunksC);
  }

  let encoded = "";
  for (const [b2, b1, b0] of CRYPT_ORDER) {
    encoded += b64From24Bit(digestA[b2] ?? 0, digestA[b1] ?? 0, digestA[b0] ?? 0, 4);
  }
  encoded += b64From24Bit(0, 0, digestA[63] ?? 0, 2);
  return `$6$${cleanSalt}$${encoded}`;
}
