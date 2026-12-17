type ColorSample = { red: number; green: number; blue: number; weight: number };

export function starterImageColor(image: HTMLImageElement): string | undefined {
  if (!image.naturalWidth || !image.naturalHeight) return;
  const canvas = document.createElement('canvas');
  const scale = 32 / Math.max(image.naturalWidth, image.naturalHeight);
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) return;

  let pixels: Uint8ClampedArray;
  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  } catch {
    return;
  }

  const shades = new Map<number, ColorSample>();
  const average = { red: 0, green: 0, blue: 0, weight: 0 };
  for (let index = 0; index < pixels.length; index += 4) {
    const red = pixels[index]!;
    const green = pixels[index + 1]!;
    const blue = pixels[index + 2]!;
    const weight = pixels[index + 3]!;
    if (weight < 32) continue;

    average.red += red * weight;
    average.green += green * weight;
    average.blue += blue * weight;
    average.weight += weight;

    // Group by hue so highlights and shadows count toward the same color. Skip neutral backgrounds.
    const max = Math.max(red, green, blue);
    const chroma = max - Math.min(red, green, blue);
    if (chroma < 22 || max < 36) continue;
    const hue =
      max === red
        ? (green - blue) / chroma
        : max === green
          ? (blue - red) / chroma + 2
          : (red - green) / chroma + 4;
    const bin = (Math.round(hue * 2) + 12) % 12;
    const shade = shades.get(bin) ?? { red: 0, green: 0, blue: 0, weight: 0 };
    shade.red += red * weight;
    shade.green += green * weight;
    shade.blue += blue * weight;
    shade.weight += weight;
    shades.set(bin, shade);
  }

  const dominant = [...shades.values()].sort((a, b) => b.weight - a.weight)[0] ?? average;
  if (!dominant.weight) return;
  const channels = [dominant.red, dominant.green, dominant.blue].map((channel) =>
    Math.round(channel / dominant.weight),
  );
  return `rgb(${channels.join(' ')})`;
}
