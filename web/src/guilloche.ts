// A banknote rosette drawn from a document's SHA-256. The same document always gives the same
// pattern; change one digit and the fingerprint, and so the pattern, is a different one.
const drawn = new Map<string, string>();

export function rosette(hex: string, size = 200): string {
  const known = drawn.get(hex);
  if (known) return known;
  const fingerprint = Uint8Array.from(hex.match(/../g) ?? ['00'], (x) => parseInt(x, 16));
  const b = (i: number) => fingerprint[i % fingerprint.length];
  const c = size / 2, lobes = 5 + (b(0) % 8), fine = lobes * 2 + 1 + (b(1) % 7), strands = 14;
  const base = 0.5 + (b(2) / 255) * 0.14, wave = 0.2 + (b(3) / 255) * 0.14, ripple = 0.05 + (b(4) / 255) * 0.09;
  const turn = (b(5) / 255) * Math.PI * 2, twist = 1 + (b(6) % 3);
  let d = '';
  for (let k = 0; k < strands; k++) {
    const shift = (k / strands) * Math.PI * 2;
    for (let s = 0; s <= 600; s++) {
      const t = (s / 600) * Math.PI * 2;
      const r = c * 0.98 * (base + wave * Math.cos(lobes * t + shift) + ripple * Math.cos(fine * t - twist * shift + turn));
      d += `${s ? 'L' : 'M'}${(c + r * Math.cos(t)).toFixed(1)} ${(c + r * Math.sin(t)).toFixed(1)}`;
    }
    d += 'Z';
  }
  drawn.set(hex, d);
  return d;
}
