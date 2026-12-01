/**
 * Zero-dependency SHA-256 and DEFLATE/zlib utilities compatible with
 * Node 24, Deno Edge Functions, Web, and React Native (Hermes).
 */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256HexBytes(input: Uint8Array): string {
  const bitLen = input.length * 8;
  const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(input);
  padded[input.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLength - 8, highBits, false);
  view.setUint32(paddedLength - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

export function sha256HexString(text: string): string {
  return sha256HexBytes(new TextEncoder().encode(text));
}

const MAX_INFLATE_OUTPUT_BYTES = 32 * 1024 * 1024;

type HuffmanTree = {
  counts: Uint16Array;
  symbols: Uint16Array;
};

function buildHuffmanTree(lengths: Uint8Array, maxSymbol: number): HuffmanTree {
  const counts = new Uint16Array(16);
  for (let i = 0; i < maxSymbol; i += 1) {
    counts[lengths[i]] += 1;
  }
  counts[0] = 0;

  const offsets = new Uint16Array(16);
  let total = 0;
  for (let len = 1; len < 16; len += 1) {
    offsets[len] = total;
    total += counts[len];
  }

  const symbols = new Uint16Array(total);
  for (let sym = 0; sym < maxSymbol; sym += 1) {
    const len = lengths[sym];
    if (len !== 0) {
      symbols[offsets[len]] = sym;
      offsets[len] += 1;
    }
  }
  return { counts, symbols };
}

class BitReader {
  private bitPos = 0;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  readBits(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i += 1) {
      const byteIdx = this.bitPos >>> 3;
      if (byteIdx >= this.bytes.length) {
        throw new Error("Unexpected end of deflate stream.");
      }
      const bit = (this.bytes[byteIdx] >>> (this.bitPos & 7)) & 1;
      value |= bit << i;
      this.bitPos += 1;
    }
    return value;
  }

  alignToByte(): void {
    const rem = this.bitPos & 7;
    if (rem !== 0) this.bitPos += 8 - rem;
  }

  readByte(): number {
    const idx = this.bitPos >>> 3;
    if (idx >= this.bytes.length) {
      throw new Error("Unexpected end of deflate stream.");
    }
    this.bitPos += 8;
    return this.bytes[idx];
  }

  readUint16LE(): number {
    const b0 = this.readByte();
    const b1 = this.readByte();
    return b0 | (b1 << 8);
  }

  decodeSymbol(tree: HuffmanTree): number {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= 15; len += 1) {
      code |= this.readBits(1);
      const count = tree.counts[len];
      if (code - count < first) {
        return tree.symbols[index + (code - first)];
      }
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error("Invalid Huffman code in deflate stream.");
  }
}

const FIXED_LIT_TREE = (() => {
  const lengths = new Uint8Array(288);
  for (let i = 0; i <= 143; i += 1) lengths[i] = 8;
  for (let i = 144; i <= 255; i += 1) lengths[i] = 9;
  for (let i = 256; i <= 279; i += 1) lengths[i] = 7;
  for (let i = 280; i <= 287; i += 1) lengths[i] = 8;
  return buildHuffmanTree(lengths, 288);
})();

const FIXED_DIST_TREE = (() => {
  const lengths = new Uint8Array(32).fill(5);
  return buildHuffmanTree(lengths, 32);
})();

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
  83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
  5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769,
  1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
  11, 12, 12, 13, 13,
];
const CL_ORDER = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

export function inflateRawPure(
  compressed: Uint8Array,
  maxBytes = MAX_INFLATE_OUTPUT_BYTES,
): Uint8Array {
  const reader = new BitReader(compressed);
  const output: number[] = [];
  let isFinal = 0;

  while (!isFinal) {
    isFinal = reader.readBits(1);
    const blockType = reader.readBits(2);

    if (blockType === 0) {
      reader.alignToByte();
      const len = reader.readUint16LE();
      const nlen = reader.readUint16LE();
      if ((len ^ 0xffff) !== nlen) {
        throw new Error("Corrupted stored deflate block.");
      }
      if (output.length + len > maxBytes) {
        throw new Error("Decompressed stream exceeds safety size limit.");
      }
      for (let i = 0; i < len; i += 1) {
        output.push(reader.readByte());
      }
      continue;
    }

    if (blockType === 3) {
      throw new Error("Invalid deflate block type.");
    }

    let litTree = FIXED_LIT_TREE;
    let distTree = FIXED_DIST_TREE;

    if (blockType === 2) {
      const hlit = reader.readBits(5) + 257;
      const hdist = reader.readBits(5) + 1;
      const hclen = reader.readBits(4) + 4;
      const clLengths = new Uint8Array(19);
      for (let i = 0; i < hclen; i += 1) {
        clLengths[CL_ORDER[i]] = reader.readBits(3);
      }
      const clTree = buildHuffmanTree(clLengths, 19);
      const lengths = new Uint8Array(hlit + hdist);
      let idx = 0;
      while (idx < hlit + hdist) {
        const sym = reader.decodeSymbol(clTree);
        if (sym < 16) {
          lengths[idx] = sym;
          idx += 1;
        } else {
          let repeat = 0;
          let value = 0;
          if (sym === 16) {
            if (idx === 0) throw new Error("Invalid repeat code in deflate.");
            value = lengths[idx - 1];
            repeat = 3 + reader.readBits(2);
          } else if (sym === 17) {
            repeat = 3 + reader.readBits(3);
          } else {
            repeat = 11 + reader.readBits(7);
          }
          for (let r = 0; r < repeat; r += 1) {
            lengths[idx] = value;
            idx += 1;
          }
        }
      }
      litTree = buildHuffmanTree(lengths.subarray(0, hlit), hlit);
      distTree = buildHuffmanTree(lengths.subarray(hlit), hdist);
    }

    while (true) {
      const sym = reader.decodeSymbol(litTree);
      if (sym < 256) {
        if (output.length + 1 > maxBytes) {
          throw new Error("Decompressed stream exceeds safety size limit.");
        }
        output.push(sym);
      } else if (sym === 256) {
        break;
      } else {
        const lenIdx = sym - 257;
        const length = LENGTH_BASE[lenIdx] + reader.readBits(LENGTH_EXTRA[lenIdx]);
        const distSym = reader.decodeSymbol(distTree);
        const distance = DIST_BASE[distSym] + reader.readBits(DIST_EXTRA[distSym]);
        if (distance > output.length) {
          throw new Error("Invalid back-reference in deflate stream.");
        }
        if (output.length + length > maxBytes) {
          throw new Error("Decompressed stream exceeds safety size limit.");
        }
        for (let i = 0; i < length; i += 1) {
          output.push(output[output.length - distance]);
        }
      }
    }
  }

  return new Uint8Array(output);
}

async function decompressWithStream(
  bytes: Uint8Array,
  format: "deflate" | "deflate-raw",
  maxBytes: number,
): Promise<Uint8Array | null> {
  if (typeof DecompressionStream !== "function" || typeof Response !== "function") {
    return null;
  }
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream(format));
  const buffer = await new Response(stream).arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    throw new Error("Decompressed stream exceeds safety size limit.");
  }
  return new Uint8Array(buffer);
}

export async function inflateRawBytes(
  compressed: Uint8Array,
  maxBytes = MAX_INFLATE_OUTPUT_BYTES,
): Promise<Uint8Array> {
  try {
    const viaWeb = await decompressWithStream(compressed, "deflate-raw", maxBytes);
    if (viaWeb) return viaWeb;
  } catch {
    // Fall back to pure TS inflate if stream runtime rejects a valid trailer/EOF.
  }
  return inflateRawPure(compressed, maxBytes);
}

export async function inflateZlibBytes(
  compressed: Uint8Array,
  maxBytes = MAX_INFLATE_OUTPUT_BYTES,
): Promise<Uint8Array> {
  try {
    const viaWeb = await decompressWithStream(compressed, "deflate", maxBytes);
    if (viaWeb) return viaWeb;
  } catch {
    // Fall back to pure TS zlib-stripped inflate.
  }
  if (compressed.length < 6) {
    throw new Error("Zlib stream is too short.");
  }
  const cmf = compressed[0];
  const flg = compressed[1];
  if ((cmf & 0x0f) !== 8 || ((cmf << 8) | flg) % 31 !== 0) {
    throw new Error("Invalid zlib header.");
  }
  const hasDict = (flg & 0x20) !== 0;
  const start = hasDict ? 6 : 2;
  return inflateRawPure(compressed.subarray(start, compressed.length - 4), maxBytes);
}
