const MIN_LONG_EDGE = 1400;
const DARK_MEAN = 128;
const THRESHOLD = 160;

export function luminance(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function grayscaleAndMean(data) {
  let sum = 0;
  const pixels = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    const y = luminance(data[i], data[i + 1], data[i + 2]);
    data[i] = data[i + 1] = data[i + 2] = y;
    data[i + 3] = 255;
    sum += y;
  }
  return sum / Math.max(1, pixels);
}

function invert(data) {
  for (let i = 0; i < data.length; i += 4) {
    const y = 255 - data[i];
    data[i] = data[i + 1] = data[i + 2] = y;
  }
}

function threshold(data, cut) {
  for (let i = 0; i < data.length; i += 4) {
    const y = data[i] < cut ? 0 : 255;
    data[i] = data[i + 1] = data[i + 2] = y;
  }
}

function scaleNearest(src, width, height, scale) {
  const tw = Math.max(1, Math.round(width * scale));
  const th = Math.max(1, Math.round(height * scale));
  if (tw === width && th === height) return { data: src, width, height };
  const dst = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < tw; x += 1) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) / scale));
      const si = (sy * width + sx) * 4;
      const di = (y * tw + x) * 4;
      dst[di] = src[si];
      dst[di + 1] = src[si + 1];
      dst[di + 2] = src[si + 2];
      dst[di + 3] = 255;
    }
  }
  return { data: dst, width: tw, height: th };
}

export function preprocessPixels(rgba, width, height) {
  const data = rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba);
  const mean = grayscaleAndMean(data);
  const inverted = mean < DARK_MEAN;
  if (inverted) invert(data);
  threshold(data, THRESHOLD);
  const longEdge = Math.max(width, height);
  const scale = longEdge < MIN_LONG_EDGE ? MIN_LONG_EDGE / longEdge : 1;
  const scaled = scaleNearest(data, width, height, scale);
  return {
    data: scaled.data,
    width: scaled.width,
    height: scaled.height,
    mean,
    inverted,
    scale,
  };
}
