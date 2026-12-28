/** The field the circuits compute in: BLS12-381's scalar field. */
const FIELD = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;

/** Whether a point is on Jubjub: -x² + y² = 1 + d·x²·y², with d = -10240/10241. */
export function onCurve({ x, y }: { x: bigint; y: bigint }): boolean {
  if (x >= FIELD || y >= FIELD) return false;
  const [xx, yy] = [(x * x) % FIELD, (y * y) % FIELD];
  return ((yy - xx - 1n) * 10241n + 10240n * ((xx * yy) % FIELD)) % FIELD === 0n;
}
