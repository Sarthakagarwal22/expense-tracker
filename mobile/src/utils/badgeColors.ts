function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [99, 102, 241]; // default indigo
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Produces a rich, medium-toned category badge fill for dark mode (never stark white),
 * blending 50% category hue with 50% neutral slate (#64748b) so both dark emojis
 * (e.g. 🛒 Groceries) and light emojis (e.g. 📈 Investment) stay crisp and readable.
 */
export function getCategoryBadgeColors(categoryColor?: string | null): {
  backgroundColor: string;
  borderColor: string;
} {
  const base = categoryColor?.trim() || '#6366f1';
  const [r, g, b] = hexToRgb(base);
  // Blend with soft cool slate so dark emojis (e.g. 🛒 Groceries) read crisply without stark white
  const bgR = r * 0.48 + 158 * 0.52;
  const bgG = g * 0.48 + 170 * 0.52;
  const bgB = b * 0.48 + 185 * 0.52;

  return {
    backgroundColor: rgbToHex(bgR, bgG, bgB),
    borderColor: base,
  };
}
