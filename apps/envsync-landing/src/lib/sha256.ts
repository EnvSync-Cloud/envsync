/**
 * SHA-256 that answers at once. `crypto.subtle` only answers later, and the
 * receipt chain has to be right in the same render as the edit that breaks it.
 */
const firstPrimes: number[] = [];
for (let n = 2; firstPrimes.length < 64; n++) {
  if (firstPrimes.every((prime) => n % prime)) firstPrimes.push(n);
}
const ROUNDS = firstPrimes.map((prime) => (Math.cbrt(prime) * 2 ** 32) | 0);
const START = firstPrimes.slice(0, 8).map((prime) => (Math.sqrt(prime) * 2 ** 32) | 0);

const turn = (value: number, by: number) => (value >>> by) | (value << (32 - by));

export function sha256(text: string): string {
  const message = new TextEncoder().encode(text);
  const size = ((message.length + 9 + 63) >> 6) << 6;
  const bytes = new Uint8Array(size);
  bytes.set(message);
  bytes[message.length] = 128;
  const view = new DataView(bytes.buffer);
  view.setUint32(size - 4, message.length * 8);

  const state = [...START];
  const words = new Int32Array(64);
  for (let block = 0; block < size; block += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) {
        words[i] = view.getInt32(block + i * 4);
        continue;
      }
      const near = words[i - 15];
      const far = words[i - 2];
      words[i] =
        words[i - 16] +
        (turn(near, 7) ^ turn(near, 18) ^ (near >>> 3)) +
        words[i - 7] +
        (turn(far, 17) ^ turn(far, 19) ^ (far >>> 10));
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 64; i++) {
      const one =
        (h +
          (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) +
          ((e & f) ^ (~e & g)) +
          ROUNDS[i] +
          words[i]) |
        0;
      const two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + one) | 0, c, b, a, (one + two) | 0];
    }
    [a, b, c, d, e, f, g, h].forEach((value, i) => (state[i] = (state[i] + value) | 0));
  }
  return state.map((word) => (word >>> 0).toString(16).padStart(8, "0")).join("");
}
