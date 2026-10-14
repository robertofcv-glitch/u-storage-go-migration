import fs from "node:fs/promises";
import sharp from "sharp";
import jsQR from "jsqr";

// Composite supplied QR modules deterministically; never regenerate their data.
const qrSource = "attached_assets/U-Storage-Go-QR-Black-White_(1)_1792020329220.svg";
const folder = "generated-artifacts/flagship-truck";
const scale = 4;
const configurations = [
  { name: "realistic", corners: [[693, 307], [760, 314], [767, 456], [700, 457]], sampleX: 682 },
  { name: "cartoon", corners: [[690, 329], [772, 338], [778, 490], [696, 492]], sampleX: 680 },
];

function solve(matrix, values) {
  const a = matrix.map((row, i) => [...row, values[i]]);
  for (let col = 0; col < a.length; col++) {
    let pivot = col;
    for (let row = col + 1; row < a.length; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    [a[pivot], a[col]] = [a[col], a[pivot]];
    if (Math.abs(a[col][col]) < 1e-12) throw new Error("Degenerate QR panel");
    const divisor = a[col][col];
    a[col] = a[col].map(value => value / divisor);
    for (let row = 0; row < a.length; row++) {
      if (row === col) continue;
      const amount = a[row][col];
      a[row] = a[row].map((value, i) => value - amount * a[col][i]);
    }
  }
  return a.map(row => row.at(-1));
}

function homography(corners) {
  const matrix = [], values = [];
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => {
    const [x, y] = corners[i];
    matrix.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    values.push(x);
    matrix.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    values.push(y);
  });
  return [...solve(matrix, values), 1];
}

function inverse([a, b, c, d, e, f, g, h, i]) {
  const result = [e*i-f*h, c*h-b*i, b*f-c*e, f*g-d*i, a*i-c*g,
    c*d-a*f, d*h-e*g, b*g-a*h, a*e-b*d];
  const determinant = a * result[0] + b * result[3] + c * result[6];
  return result.map(value => value / determinant);
}

function project(h, x, y) {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w,
    (h[3] * x + h[4] * y + h[5]) / w];
}

function insideRoundedLabel(u, v) {
  if (u < 0 || v < 0 || u > 1 || v > 1) return false;
  // Radius fits entirely inside the supplied four-module white quiet zone.
  const radius = .045;
  const cx = Math.max(radius, Math.min(1 - radius, u));
  const cy = Math.max(radius, Math.min(1 - radius, v));
  return (u - cx) ** 2 + (v - cy) ** 2 <= radius ** 2;
}

async function decode(image) {
  const { data, info } = await sharp(image).flatten({ background: "#FFFFFF" })
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const result = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  return result?.data ?? null;
}

const sourcePng = await sharp(qrSource).resize(820, 820, { kernel: "nearest" }).png().toBuffer();
const destination = await decode(sourcePng);
if (!destination) throw new Error("Supplied QR is unreadable");
const source = await sharp(qrSource).resize(410, 410, { kernel: "nearest" })
  .ensureAlpha().raw().toBuffer();
const reports = [];
for (const config of configurations) {
  const corners = config.corners.map(([x, y]) => [x * scale, y * scale]);
  const transform = homography(corners), inv = inverse(transform);
  const minX = Math.floor(Math.min(...corners.map(p => p[0]))) - 1;
  const minY = Math.floor(Math.min(...corners.map(p => p[1]))) - 1;
  const maxX = Math.ceil(Math.max(...corners.map(p => p[0]))) + 1;
  const maxY = Math.ceil(Math.max(...corners.map(p => p[1]))) + 1;
  const width = maxX - minX, height = maxY - minY;
  const label = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    // Supersampling smooths the outer silhouette and transformed module edges.
    let color = 0, count = 0;
    for (const dy of [.25, .75]) for (const dx of [.25, .75]) {
      const [u, v] = project(inv, minX + x + dx, minY + y + dy);
      if (!insideRoundedLabel(u, v)) continue;
      const sx = Math.min(409, Math.floor(u * 410));
      const sy = Math.min(409, Math.floor(v * 410));
      color += source[(sy * 410 + sx) * 4];
      count++;
    }
    if (count) {
      const index = (y * width + x) * 4;
      label[index] = label[index + 1] = label[index + 2] = Math.round(color / count);
      label[index + 3] = Math.round(255 * count / 4);
    }
  }
  const labelPng = await sharp(label, { raw: { width, height, channels: 4 } }).png().toBuffer();
  for (const version of ["studio", "transparent"]) {
    const input = `${folder}/${config.name}-clean-${version === "studio" ? "qr-panel" : "transparent"}.png`;
    const { data: base, info } = await sharp(input).resize(4096, 4096)
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    // Remove the generated rectangular sticker's corner tips. Reconstruct the
    // orange shutter from the nearby same-row surface before applying our label.
    for (let y = minY - 2; y < maxY + 2; y++) for (let x = minX - 2; x < maxX + 2; x++) {
      const [u, v] = project(inv, x + .5, y + .5);
      if (u < -.015 || v < -.015 || u > 1.015 || v > 1.015) continue;
      if (insideRoundedLabel(u, v)) continue;
      const target = (y * info.width + x) * 4;
      const sample = (y * info.width + config.sampleX * scale) * 4;
      for (let channel = 0; channel < 4; channel++) base[target + channel] = base[sample + channel];
    }
    const output = `${folder}/usg-flagship-${config.name}-qr-verified-${version}.png`;
    await sharp(base, { raw: info }).composite([{ input: labelPng, left: minX, top: minY }])
      .png().toFile(output);
    const actual = await decode(output);
    reports.push({ file: output, expected: destination, decoded: actual, passed: actual === destination });
  }
}
await fs.writeFile(`${folder}/qr-verification.json`, JSON.stringify(reports, null, 2));
console.log(JSON.stringify(reports, null, 2));
if (reports.some(report => !report.passed)) process.exitCode = 1;
