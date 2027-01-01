/**
 * Formats a signed INR amount cleanly:
 *   994.86  -> "₹994.86"
 *  -994.86  -> "-₹994.86"
 */
export function formatSignedInr(value: number, decimals = 2): string {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return `₹${(0).toFixed(decimals)}`;
  }
  const abs = Math.abs(num).toFixed(decimals);
  return num < 0 ? `-₹${abs}` : `₹${abs}`;
}
