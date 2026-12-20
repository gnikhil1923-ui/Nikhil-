export interface Point2D {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

// Ordered: [Top-Left, Top-Right, Bottom-Right, Bottom-Left]
export type QuadPoints = [Point2D, Point2D, Point2D, Point2D];

export type ScanFilterMode = 'auto-scan' | 'original' | 'bw-crisp';

export interface PaperDetectionResult {
  quad: QuadPoints;
  confident: boolean;
}

export interface CroppedDocumentResult {
  base64: string;
  mimeType: 'image/jpeg';
  previewUrl: string;
  width: number;
  height: number;
}

export const FULL_IMAGE_QUAD: QuadPoints = [
  { x: 0.02, y: 0.02 },
  { x: 0.98, y: 0.02 },
  { x: 0.98, y: 0.98 },
  { x: 0.02, y: 0.98 },
];

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = url;
  });
}

/**
 * Normalizes a camera/gallery file into an EXIF-baked JPEG data URL (max 1800px)
 * so crop coordinates and perspective warping stay fast and consistent across mobile & desktop.
 */
export async function prepareRawImageForCropper(
  file: File,
  maxDim = 1400,
  quality = 0.85
): Promise<{
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageFromUrl(objectUrl);
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.max(1, Math.round((height * maxDim) / width));
        width = maxDim;
      } else {
        width = Math.max(1, Math.round((width * maxDim) / height));
        height = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const commaIdx = dataUrl.indexOf(',');
    return {
      dataUrl,
      base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
      mimeType: 'image/jpeg',
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function polygonAreaNormalized(quad: QuadPoints): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

export function padQuadOutward(quad: QuadPoints, pad = 0.022): QuadPoints {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;
  return orderQuadPoints([
    {
      x: clamp01(quad[0].x + (quad[0].x >= cx ? pad : -pad)),
      y: clamp01(quad[0].y + (quad[0].y >= cy ? pad : -pad)),
    },
    {
      x: clamp01(quad[1].x + (quad[1].x >= cx ? pad : -pad)),
      y: clamp01(quad[1].y + (quad[1].y >= cy ? pad : -pad)),
    },
    {
      x: clamp01(quad[2].x + (quad[2].x >= cx ? pad : -pad)),
      y: clamp01(quad[2].y + (quad[2].y >= cy ? pad : -pad)),
    },
    {
      x: clamp01(quad[3].x + (quad[3].x >= cx ? pad : -pad)),
      y: clamp01(quad[3].y + (quad[3].y >= cy ? pad : -pad)),
    },
  ]);
}

function isConvexQuad(quad: QuadPoints): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const p0 = quad[i];
    const p1 = quad[(i + 1) % 4];
    const p2 = quad[(i + 2) % 4];
    const cross = (p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x);
    if (Math.abs(cross) < 1e-6) return false;
    const curSign = cross > 0 ? 1 : -1;
    if (sign === 0) sign = curSign;
    else if (sign !== curSign) return false;
  }
  return true;
}

function validateDetectedQuad(quad: QuadPoints): boolean {
  if (!isConvexQuad(quad)) return false;
  const area = polygonAreaNormalized(quad);
  if (area < 0.10 || area > 0.98) return false;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    if (dist < 0.14) return false;
  }
  return true;
}

function orderQuadPoints(pts: QuadPoints): QuadPoints {
  // Order TL, TR, BR, BL using sum (x+y) and diff (x-y)
  const sortedBySum = [...pts].sort((a, b) => a.x + a.y - (b.x + b.y));
  const tl = sortedBySum[0];
  const br = sortedBySum[3];
  const remaining = [sortedBySum[1], sortedBySum[2]];
  remaining.sort((a, b) => b.x - b.y - (a.x - a.y));
  const tr = remaining[0];
  const bl = remaining[1];
  return [tl, tr, br, bl];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const copy = [...values].sort((a, b) => a - b);
  return copy[Math.floor(copy.length / 2)];
}

/**
 * Computes 2D convex hull (Andrew's monotone chain) in O(N log N).
 */
function convexHull(points: Point2D[]): Point2D[] {
  if (points.length <= 3) return points;
  const pts = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point2D[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point2D[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/**
 * Given a convex hull of paper perimeter points, picks the best 4 quadrilateral corners
 * by rotating projection axes slightly to handle tilted/trapezoidal paper sheets.
 */
function fitQuadToConvexHull(hull: Point2D[]): QuadPoints | null {
  if (hull.length < 4) return null;

  let bestArea = Infinity;
  let bestQuad: QuadPoints | null = null;

  for (let deg = -28; deg <= 28; deg += 4) {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    let pMinU = hull[0];
    let pMaxU = hull[0];
    let pMinV = hull[0];
    let pMaxV = hull[0];

    for (const p of hull) {
      const u = p.x * cos - p.y * sin;
      const v = p.x * sin + p.y * cos;
      if (u < minU) {
        minU = u;
        pMinU = p;
      }
      if (u > maxU) {
        maxU = u;
        pMaxU = p;
      }
      if (v < minV) {
        minV = v;
        pMinV = p;
      }
      if (v > maxV) {
        maxV = v;
        pMaxV = p;
      }
    }

    // Use rotated diagonal projections around this angle to extract true 4 corners
    let minSum = Infinity;
    let maxSum = -Infinity;
    let minDiff = Infinity;
    let maxDiff = -Infinity;
    let tl = pMinU;
    let br = pMaxU;
    let tr = pMinV;
    let bl = pMaxV;

    for (const p of hull) {
      const u = p.x * cos - p.y * sin;
      const v = p.x * sin + p.y * cos;
      const sum = u + v;
      const diff = u - v;
      if (sum < minSum) {
        minSum = sum;
        tl = p;
      }
      if (sum > maxSum) {
        maxSum = sum;
        br = p;
      }
      if (diff > maxDiff) {
        maxDiff = diff;
        tr = p;
      }
      if (diff < minDiff) {
        minDiff = diff;
        bl = p;
      }
    }

    const cand = orderQuadPoints([tl, tr, br, bl]);
    if (validateDetectedQuad(cand)) {
      const area = polygonAreaNormalized(cand);
      if (area < bestArea) {
        bestArea = area;
        bestQuad = cand;
      }
    }
  }

  return bestQuad;
}

/**
 * Separable morphological dilate then erode (closing) on a binary mask so printed
 * black text, horizontal rules, table headers, stamps, and folds inside a bill
 * never split the sheet into disconnected halves.
 */
function closeBinaryMask(src: Uint8Array, w: number, h: number, radius = 4): Uint8Array {
  const n = w * h;
  const dH = new Uint8Array(n);
  const dV = new Uint8Array(n);
  const eH = new Uint8Array(n);
  const out = new Uint8Array(n);

  // Horizontal dilate
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let hit = 0;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      for (let xx = x0; xx <= x1; xx++) {
        if (src[row + xx]) {
          hit = 1;
          break;
        }
      }
      dH[row + x] = hit;
    }
  }
  // Vertical dilate
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      let hit = 0;
      for (let yy = y0; yy <= y1; yy++) {
        if (dH[yy * w + x]) {
          hit = 1;
          break;
        }
      }
      dV[y * w + x] = hit;
    }
  }
  // Horizontal erode
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let all = 1;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      for (let xx = x0; xx <= x1; xx++) {
        if (!dV[row + xx]) {
          all = 0;
          break;
        }
      }
      eH[row + x] = all;
    }
  }
  // Vertical erode
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      let all = 1;
      for (let yy = y0; yy <= y1; yy++) {
        if (!eH[yy * w + x]) {
          all = 0;
          break;
        }
      }
      out[y * w + x] = all;
    }
  }
  return out;
}

/**
 * Synchronous paper-boundary detector directly on a pre-drawn canvas (fast enough
 * for live full-screen camera auto-detection at 5-6 fps). Merges split paper halves
 * caused by dark table headers/stamps/creases and applies generous outward padding
 * so no part of a pharmacy invoice is ever cut off.
 */
export function detectPaperBoundaryFromCanvas(
  canvas: HTMLCanvasElement
): PaperDetectionResult {
  try {
    const w = canvas.width;
    const h = canvas.height;
    if (w < 32 || h < 32) {
      return { quad: FULL_IMAGE_QUAD, confident: false };
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { quad: FULL_IMAGE_QUAD, confident: false };

    const { data } = ctx.getImageData(0, 0, w, h);

    const n = w * h;
    const luma = new Float32Array(n);
    const paperScore = new Float32Array(n);
    const rArr = new Float32Array(n);
    const gArr = new Float32Array(n);
    const bArr = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const idx = i * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      rArr[i] = r;
      gArr[i] = g;
      bArr[i] = b;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      luma[i] = l;
      paperScore[i] = l - 0.55 * sat;
    }

    // 3x3 box blur for noise-resistant edge & mask detection
    const smoothScore = new Float32Array(n);
    const smoothLuma = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sSum = 0;
        let lSum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const p = yy * w + xx;
            sSum += paperScore[p];
            lSum += luma[p];
            cnt++;
          }
        }
        const i = y * w + x;
        smoothScore[i] = sSum / cnt;
        smoothLuma[i] = lSum / cnt;
      }
    }

    // Sample outer border ring vs center rectangle
    const borderSamples: number[] = [];
    const borderR: number[] = [];
    const borderG: number[] = [];
    const borderB: number[] = [];
    const centerSamples: number[] = [];
    const padX = Math.max(2, Math.floor(w * 0.04));
    const padY = Math.max(2, Math.floor(h * 0.04));
    const cX0 = Math.floor(w * 0.24);
    const cX1 = Math.ceil(w * 0.76);
    const cY0 = Math.floor(h * 0.24);
    const cY1 = Math.ceil(h * 0.76);

    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const i = y * w + x;
        const val = smoothScore[i];
        if (x < padX || x >= w - padX || y < padY || y >= h - padY) {
          borderSamples.push(val);
          borderR.push(rArr[i]);
          borderG.push(gArr[i]);
          borderB.push(bArr[i]);
        } else if (x >= cX0 && x <= cX1 && y >= cY0 && y <= cY1) {
          centerSamples.push(val);
        }
      }
    }

    const borderMed = median(borderSamples);
    const centerMed = median(centerSamples);
    const contrastDiff = centerMed - borderMed;

    // Also compute RGB distance from median border color (catches colored wooden/green/blue mats)
    const bgR = median(borderR);
    const bgG = median(borderG);
    const bgB = median(borderB);
    const borderCenterChromaDist = (() => {
      const centerColorDists: number[] = [];
      for (let y = cY0; y <= cY1; y += 4) {
        for (let x = cX0; x <= cX1; x += 4) {
          const i = y * w + x;
          centerColorDists.push(
            Math.hypot(rArr[i] - bgR, gArr[i] - bgG, bArr[i] - bgB)
          );
        }
      }
      return median(centerColorDists);
    })();

    // Strategy 1: Strong morphological closing + merged foreground paper components
    if (contrastDiff >= 8 || borderCenterChromaDist >= 22) {
      const rawMask = new Uint8Array(n);
      if (contrastDiff >= 8) {
        // More inclusive threshold keeps slightly shadowed bill edges & totals inside the quad
        const thresh = borderMed + contrastDiff * 0.24;
        for (let i = 0; i < n; i++) {
          if (smoothScore[i] >= thresh) rawMask[i] = 1;
        }
      } else {
        const colorThresh = borderCenterChromaDist * 0.38;
        for (let i = 0; i < n; i++) {
          const dist = Math.hypot(rArr[i] - bgR, gArr[i] - bgG, bArr[i] - bgB);
          if (dist >= colorThresh && luma[i] >= 80) rawMask[i] = 1;
        }
      }

      const closedMask = closeBinaryMask(rawMask, w, h, 4);
      const visited = new Uint8Array(n);
      const queue = new Int32Array(n);

      // Merge ALL significant paper regions near the frame interior so dark headers/folds never drop half the bill
      const mergedPerimeterPts: Point2D[] = [];
      let totalMergedPixels = 0;
      const seedStepY = Math.max(6, Math.floor(h * 0.06));
      const seedStepX = Math.max(6, Math.floor(w * 0.06));

      for (let sy = Math.floor(h * 0.14); sy <= Math.floor(h * 0.86); sy += seedStepY) {
        for (let sx = Math.floor(w * 0.14); sx <= Math.floor(w * 0.86); sx += seedStepX) {
          const startIdx = sy * w + sx;
          if (!closedMask[startIdx] || visited[startIdx]) continue;

          let head = 0;
          let tail = 0;
          visited[startIdx] = 1;
          queue[tail++] = startIdx;
          const compPerimeter: Point2D[] = [];
          let touchesCenterBand = false;

          while (head < tail) {
            const cur = queue[head++];
            const cx = cur % w;
            const cy = (cur - cx) / w;
            if (cx >= w * 0.2 && cx <= w * 0.8 && cy >= h * 0.2 && cy <= h * 0.8) {
              touchesCenterBand = true;
            }
            let isEdge = cx === 0 || cx === w - 1 || cy === 0 || cy === h - 1;

            if (cx > 0) {
              const ni = cur - 1;
              if (!closedMask[ni]) isEdge = true;
              else if (!visited[ni]) {
                visited[ni] = 1;
                queue[tail++] = ni;
              }
            }
            if (cx + 1 < w) {
              const ni = cur + 1;
              if (!closedMask[ni]) isEdge = true;
              else if (!visited[ni]) {
                visited[ni] = 1;
                queue[tail++] = ni;
              }
            }
            if (cy > 0) {
              const ni = cur - w;
              if (!closedMask[ni]) isEdge = true;
              else if (!visited[ni]) {
                visited[ni] = 1;
                queue[tail++] = ni;
              }
            }
            if (cy + 1 < h) {
              const ni = cur + w;
              if (!closedMask[ni]) isEdge = true;
              else if (!visited[ni]) {
                visited[ni] = 1;
                queue[tail++] = ni;
              }
            }

            if (isEdge) {
              compPerimeter.push({ x: cx / (w - 1), y: cy / (h - 1) });
            }
          }

          if (touchesCenterBand && tail >= n * 0.04) {
            totalMergedPixels += tail;
            for (let k = 0; k < compPerimeter.length; k++) {
              mergedPerimeterPts.push(compPerimeter[k]);
            }
          }
        }
      }

      if (mergedPerimeterPts.length >= 16 && totalMergedPixels >= n * 0.14) {
        const hull = convexHull(mergedPerimeterPts);
        const fitted = fitQuadToConvexHull(hull);
        if (fitted) {
          const padded = padQuadOutward(fitted, 0.024);
          if (validateDetectedQuad(padded) && polygonAreaNormalized(padded) >= 0.18) {
            return { quad: padded, confident: true };
          }
        }
      }
    }

    // Strategy 2: Multi-strip Sobel boundary detector for low-contrast / light desks
    const gradX = new Float32Array(n);
    const gradY = new Float32Array(n);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gx =
          -smoothLuma[(y - 1) * w + (x - 1)] +
          smoothLuma[(y - 1) * w + (x + 1)] -
          2 * smoothLuma[y * w + (x - 1)] +
          2 * smoothLuma[y * w + (x + 1)] -
          smoothLuma[(y + 1) * w + (x - 1)] +
          smoothLuma[(y + 1) * w + (x + 1)];
        const gy =
          -smoothLuma[(y - 1) * w + (x - 1)] -
          2 * smoothLuma[(y - 1) * w + x] -
          smoothLuma[(y - 1) * w + (x + 1)] +
          smoothLuma[(y + 1) * w + (x - 1)] +
          2 * smoothLuma[(y + 1) * w + x] +
          smoothLuma[(y + 1) * w + (x + 1)];
        gradX[i] = Math.abs(gx);
        gradY[i] = Math.abs(gy);
      }
    }

    // Measure median background gradient noise so threshold adapts to lighting
    const noiseSamples: number[] = [];
    for (let y = 4; y < h - 4; y += 5) {
      for (let x = 4; x < w - 4; x += 5) {
        const idx = y * w + x;
        noiseSamples.push(Math.max(gradX[idx], gradY[idx]));
      }
    }
    const noiseFloor = Math.max(12, median(noiseSamples) * 1.9);

    const findSideStripCoords = (
      axis: 'x' | 'y',
      startRatio: number,
      endRatio: number,
      fromStart: boolean
    ): number[] | null => {
      const limit = axis === 'x' ? w : h;
      const perpLimit = axis === 'x' ? h : w;
      const i0 = Math.max(2, Math.floor(limit * startRatio));
      const i1 = Math.min(limit - 3, Math.ceil(limit * endRatio));
      if (i1 - i0 < 4) return null;

      // Sample 4 parallel strips along 18%..82% of perpendicular axis so tilted edges still register crisp peaks
      const strips: Array<[number, number]> = [
        [0.18, 0.34],
        [0.34, 0.50],
        [0.50, 0.66],
        [0.66, 0.82],
      ];
      const stripHits: number[] = [];

      for (const [sr0, sr1] of strips) {
        const p0 = Math.floor(perpLimit * sr0);
        const p1 = Math.ceil(perpLimit * sr1);
        let bestPos = -1;
        let bestScore = 0;

        for (let k = 0; k <= i1 - i0; k++) {
          const pos = fromStart ? i0 + k : i1 - k;
          let sum = 0;
          for (let perp = p0; perp < p1; perp++) {
            const idx = axis === 'x' ? perp * w + pos : pos * w + perp;
            sum += axis === 'x' ? gradX[idx] : gradY[idx];
          }
          const avg = sum / Math.max(1, p1 - p0);
          // Favor first clean outer paper border before inner invoice lines
          const outerWeight = 1 - 0.30 * (k / Math.max(1, i1 - i0));
          const weighted = avg * outerWeight;
          if (weighted > bestScore) {
            bestScore = weighted;
            bestPos = pos;
          }
        }

        if (bestPos >= 0 && bestScore >= noiseFloor) {
          stripHits.push(bestPos / limit);
        }
      }

      return stripHits.length >= 2 ? stripHits : null;
    };

    const leftHits = findSideStripCoords('x', 0.015, 0.30, true);
    const rightHits = findSideStripCoords('x', 0.70, 0.985, false);
    const topHits = findSideStripCoords('y', 0.015, 0.30, true);
    const bottomHits = findSideStripCoords('y', 0.70, 0.985, false);

    const leftX = leftHits ? median(leftHits) : 0.03;
    const rightX = rightHits ? median(rightHits) : 0.97;
    const topY = topHits ? median(topHits) : 0.03;
    const bottomY = bottomHits ? median(bottomHits) : 0.97;

    const hitSides = [leftHits, rightHits, topHits, bottomHits].filter(Boolean).length;
    const edgeQuad: QuadPoints = [
      { x: leftX, y: topY },
      { x: rightX, y: topY },
      { x: rightX, y: bottomY },
      { x: leftX, y: bottomY },
    ];

    if (hitSides >= 2 && validateDetectedQuad(edgeQuad)) {
      const paddedEdge = padQuadOutward(edgeQuad, 0.018);
      if (validateDetectedQuad(paddedEdge) && polygonAreaNormalized(paddedEdge) >= 0.2) {
        return { quad: paddedEdge, confident: true };
      }
    }

    return { quad: FULL_IMAGE_QUAD, confident: false };
  } catch {
    return { quad: FULL_IMAGE_QUAD, confident: false };
  }
}

/**
 * Finds the best-fitting 4-corner quadrilateral boundary of a paper document
 * inside the provided image URL.
 */
export async function detectPaperBoundary(imageUrl: string): Promise<PaperDetectionResult> {
  try {
    const img = await loadImageFromUrl(imageUrl);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (srcW < 20 || srcH < 20) {
      return { quad: FULL_IMAGE_QUAD, confident: false };
    }

    const analysisMax = 240;
    const scale = Math.min(1, analysisMax / Math.max(srcW, srcH));
    const w = Math.max(48, Math.round(srcW * scale));
    const h = Math.max(48, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { quad: FULL_IMAGE_QUAD, confident: false };

    ctx.drawImage(img, 0, 0, w, h);
    return detectPaperBoundaryFromCanvas(canvas);
  } catch {
    return { quad: FULL_IMAGE_QUAD, confident: false };
  }
}

/**
 * Solves 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
 */
function solve8x8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, idx) => [...row, b[idx]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let c = col; c <= n; c++) {
      M[col][c] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Computes inverse homography mapping destination rectangle (0..dstW, 0..dstH)
 * to source quad coordinates (sx, sy) for exact perspective correction.
 */
function computeInverseHomography(
  srcPts: Array<{ x: number; y: number }>,
  dstW: number,
  dstH: number
): number[] | null {
  const dstPts = [
    { x: 0, y: 0 },
    { x: dstW, y: 0 },
    { x: dstW, y: dstH },
    { x: 0, y: dstH },
  ];

  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    const x = srcPts[i].x;
    const y = srcPts[i].y;
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }

  return solve8x8(A, b);
}

export async function rotateImageUrl90(
  imageUrl: string,
  clockwise = true
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImageFromUrl(imageUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = h;
  canvas.height = w;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((clockwise ? 90 : -90) * (Math.PI / 180));
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.92),
    width: canvas.width,
    height: canvas.height,
  };
}

/**
 * Performs CamScanner-style perspective warp + document enhancement
 * on the selected 4-corner paper boundary.
 */
export async function warpAndEnhanceDocument(
  imageUrl: string,
  quad: QuadPoints,
  filterMode: ScanFilterMode = 'auto-scan'
): Promise<CroppedDocumentResult> {
  const img = await loadImageFromUrl(imageUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const ordered = orderQuadPoints(quad);
  const pxPts = ordered.map((p) => ({
    x: clamp01(p.x) * (srcW - 1),
    y: clamp01(p.y) * (srcH - 1),
  }));

  const topWidth = Math.hypot(pxPts[1].x - pxPts[0].x, pxPts[1].y - pxPts[0].y);
  const bottomWidth = Math.hypot(pxPts[2].x - pxPts[3].x, pxPts[2].y - pxPts[3].y);
  const leftHeight = Math.hypot(pxPts[3].x - pxPts[0].x, pxPts[3].y - pxPts[0].y);
  const rightHeight = Math.hypot(pxPts[2].x - pxPts[1].x, pxPts[2].y - pxPts[1].y);

  let outW = Math.max(80, Math.round(Math.max(topWidth, bottomWidth)));
  let outH = Math.max(80, Math.round(Math.max(leftHeight, rightHeight)));

  const maxDim = 2200;
  if (outW > maxDim || outH > maxDim) {
    if (outW >= outH) {
      outH = Math.max(80, Math.round((outH * maxDim) / outW));
      outW = maxDim;
    } else {
      outW = Math.max(80, Math.round((outW * maxDim) / outH));
      outH = maxDim;
    }
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: filterMode !== 'original' });
  if (!outCtx) throw new Error('Canvas unavailable.');

  const alignTolX = Math.max(8, srcW * 0.008);
  const alignTolY = Math.max(8, srcH * 0.008);
  const isAxisAligned =
    Math.abs(pxPts[0].y - pxPts[1].y) <= alignTolY &&
    Math.abs(pxPts[3].y - pxPts[2].y) <= alignTolY &&
    Math.abs(pxPts[0].x - pxPts[3].x) <= alignTolX &&
    Math.abs(pxPts[1].x - pxPts[2].x) <= alignTolX;

  let hasImageData = false;
  let outImageData: ImageData | null = null;

  if (isAxisAligned) {
    const sx = Math.max(0, Math.min(pxPts[0].x, pxPts[3].x));
    const sy = Math.max(0, Math.min(pxPts[0].y, pxPts[1].y));
    const ex = Math.min(srcW, Math.max(pxPts[1].x, pxPts[2].x));
    const ey = Math.min(srcH, Math.max(pxPts[2].y, pxPts[3].y));
    outCtx.drawImage(img, sx, sy, Math.max(10, ex - sx), Math.max(10, ey - sy), 0, 0, outW, outH);
    if (filterMode !== 'original') {
      outImageData = outCtx.getImageData(0, 0, outW, outH);
      hasImageData = true;
    }
  } else {
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = srcW;
    srcCanvas.height = srcH;
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    if (!srcCtx) throw new Error('Canvas unavailable.');
    srcCtx.drawImage(img, 0, 0, srcW, srcH);
    const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;

    const hMat = computeInverseHomography(pxPts, outW, outH);
    if (hMat) {
      outImageData = outCtx.createImageData(outW, outH);
      const outData = outImageData.data;
      const [h0, h1, h2, h3, h4, h5, h6, h7] = hMat;
      for (let v = 0; v < outH; v++) {
        const h1v = h1 * v + h2;
        const h4v = h4 * v + h5;
        const h7v = h7 * v + 1;
        const rowBase = v * outW;
        for (let u = 0; u < outW; u++) {
          const invDenom = 1 / (h6 * u + h7v);
          const sx = (h0 * u + h1v) * invDenom;
          const sy = (h3 * u + h4v) * invDenom;

          const x0 = Math.max(0, Math.min(srcW - 1, sx | 0));
          const y0 = Math.max(0, Math.min(srcH - 1, sy | 0));
          const x1 = x0 + 1 < srcW ? x0 + 1 : x0;
          const y1 = y0 + 1 < srcH ? y0 + 1 : y0;
          const fx = sx - x0;
          const fy = sy - y0;
          const ifx = 1 - fx;
          const ify = 1 - fy;

          const i00 = (y0 * srcW + x0) * 4;
          const i10 = (y0 * srcW + x1) * 4;
          const i01 = (y1 * srcW + x0) * 4;
          const i11 = (y1 * srcW + x1) * 4;

          const w00 = ifx * ify;
          const w10 = fx * ify;
          const w01 = ifx * fy;
          const w11 = fx * fy;

          const o = (rowBase + u) * 4;
          outData[o] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
          outData[o + 1] = srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11;
          outData[o + 2] = srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11;
          outData[o + 3] = 255;
        }
      }
      hasImageData = true;
    } else {
      const minX = Math.min(...pxPts.map((p) => p.x));
      const minY = Math.min(...pxPts.map((p) => p.y));
      const maxX = Math.max(...pxPts.map((p) => p.x));
      const maxY = Math.max(...pxPts.map((p) => p.y));
      outCtx.drawImage(
        srcCanvas,
        minX,
        minY,
        Math.max(10, maxX - minX),
        Math.max(10, maxY - minY),
        0,
        0,
        outW,
        outH
      );
      if (filterMode !== 'original') {
        outImageData = outCtx.getImageData(0, 0, outW, outH);
        hasImageData = true;
      }
    }
  }

  if (hasImageData && outImageData) {
    const outData = outImageData.data;
    const totalPixels = outW * outH;

    if (filterMode === 'auto-scan') {
      // Gentle illumination-normalized shadow lifting (preserves thin decimals & faint dot-matrix print)
      const bgScale = 18;
      const gw = Math.max(4, Math.ceil(outW / bgScale));
      const gh = Math.max(4, Math.ceil(outH / bgScale));
      const bgGrid = new Float32Array(gw * gh);

      for (let gy = 0; gy < gh; gy++) {
        const y0 = Math.min(outH - 1, gy * bgScale);
        const y1 = Math.min(outH, (gy + 1) * bgScale);
        for (let gx = 0; gx < gw; gx++) {
          const x0 = Math.min(outW - 1, gx * bgScale);
          const x1 = Math.min(outW, (gx + 1) * bgScale);
          const cellSamples: number[] = [];
          const stepY = Math.max(1, Math.floor((y1 - y0) / 4));
          const stepX = Math.max(1, Math.floor((x1 - x0) / 4));
          for (let y = y0; y < y1; y += stepY) {
            const row = y * outW;
            for (let x = x0; x < x1; x += stepX) {
              const p = (row + x) * 4;
              cellSamples.push((77 * outData[p] + 150 * outData[p + 1] + 29 * outData[p + 2]) >> 8);
            }
          }
          cellSamples.sort((a, b) => a - b);
          bgGrid[gy * gw + gx] =
            cellSamples.length > 0
              ? Math.max(115, cellSamples[Math.floor(cellSamples.length * 0.85)] ?? 220)
              : 220;
        }
      }

      // 3x3 box blur on coarse illumination map so shadow edges transition smoothly
      const bgSmooth = new Float32Array(gw * gh);
      for (let gy = 0; gy < gh; gy++) {
        for (let gx = 0; gx < gw; gx++) {
          let sum = 0;
          let cnt = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = gy + dy;
            if (yy < 0 || yy >= gh) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = gx + dx;
              if (xx < 0 || xx >= gw) continue;
              sum += bgGrid[yy * gw + xx];
              cnt += 1;
            }
          }
          bgSmooth[gy * gw + gx] = sum / Math.max(1, cnt);
        }
      }

      for (let y = 0; y < outH; y++) {
        const fy = Math.min(gh - 1, y / bgScale);
        const y0 = Math.floor(fy);
        const y1 = Math.min(gh - 1, y0 + 1);
        const wy = fy - y0;
        const rowOffset = y * outW;
        for (let x = 0; x < outW; x++) {
          const fx = Math.min(gw - 1, x / bgScale);
          const x0 = Math.floor(fx);
          const x1 = Math.min(gw - 1, x0 + 1);
          const wx = fx - x0;

          const topBg = bgSmooth[y0 * gw + x0] * (1 - wx) + bgSmooth[y0 * gw + x1] * wx;
          const botBg = bgSmooth[y1 * gw + x0] * (1 - wx) + bgSmooth[y1 * gw + x1] * wx;
          const localBg = Math.max(115, topBg * (1 - wy) + botBg * wy);
          const gain = Math.min(1.65, 244 / localBg);

          const idx = (rowOffset + x) * 4;
          const nr = Math.min(255, outData[idx] * gain);
          const ng = Math.min(255, outData[idx + 1] * gain);
          const nb = Math.min(255, outData[idx + 2] * gain);

          // Soft contrast lift keeping faint decimal dots crisp
          outData[idx] = Math.max(0, Math.min(255, Math.round((nr - 18) * 1.08)));
          outData[idx + 1] = Math.max(0, Math.min(255, Math.round((ng - 18) * 1.08)));
          outData[idx + 2] = Math.max(0, Math.min(255, Math.round((nb - 18) * 1.08)));
        }
      }
    } else if (filterMode === 'bw-crisp') {
      const samples: number[] = [];
      for (let i = 0; i < totalPixels; i += 29) {
        const idx = i * 4;
        samples.push((77 * outData[idx] + 150 * outData[idx + 1] + 29 * outData[idx + 2]) >> 8);
      }
      samples.sort((a, b) => a - b);
      const whitePoint = Math.max(145, samples[Math.floor(samples.length * 0.82)] ?? 220);
      const blackPoint = Math.min(85, samples[Math.floor(samples.length * 0.06)] ?? 30);
      const span = Math.max(30, whitePoint - blackPoint);

      const bwLut = new Uint8Array(256);
      for (let g = 0; g < 256; g++) {
        const norm = Math.max(0, Math.min(1, (g - blackPoint) / span));
        bwLut[g] =
          norm > 0.72
            ? 255
            : norm < 0.25
            ? Math.round(norm * 110)
            : Math.min(255, Math.max(0, Math.round(((norm - 0.18) / 0.62) * 255)));
      }

      for (let i = 0; i < totalPixels; i++) {
        const idx = i * 4;
        const gray = (77 * outData[idx] + 150 * outData[idx + 1] + 29 * outData[idx + 2]) >> 8;
        const crisp = bwLut[gray];
        outData[idx] = crisp;
        outData[idx + 1] = crisp;
        outData[idx + 2] = crisp;
      }
    }
    outCtx.putImageData(outImageData, 0, 0);
  }

  const dataUrl = outCanvas.toDataURL('image/jpeg', 0.90);
  const commaIdx = dataUrl.indexOf(',');
  return {
    base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
    mimeType: 'image/jpeg',
    previewUrl: dataUrl,
    width: outW,
    height: outH,
  };
}

/**
 * Produces a shadow-removed, high-contrast ink-sharpened grayscale copy of a prescription photo
 * so faded blue/black ballpoint pen handwriting stands out clearly alongside the original color photo.
 */
export async function enhancePrescriptionImageForOcr(
  imageUrl: string,
  maxDim = 2200
): Promise<{
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
}> {
  const img = await loadImageFromUrl(imageUrl);
  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;

  if (width > maxDim || height > maxDim) {
    if (width >= height) {
      height = Math.max(1, Math.round((height * maxDim) / width));
      width = maxDim;
    } else {
      width = Math.max(1, Math.round((width * maxDim) / height));
      height = maxDim;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.drawImage(img, 0, 0, width, height);

  // Build smooth local illumination map on a small downsampled canvas
  const bgScale = Math.min(1, 180 / Math.max(width, height));
  const bgW = Math.max(24, Math.round(width * bgScale));
  const bgH = Math.max(24, Math.round(height * bgScale));
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = bgW;
  smallCanvas.height = bgH;
  const smallCtx = smallCanvas.getContext('2d', { willReadFrequently: true });

  if (smallCtx) {
    smallCtx.drawImage(canvas, 0, 0, bgW, bgH);
    const smallImg = smallCtx.getImageData(0, 0, bgW, bgH);
    const sData = smallImg.data;
    const sGray = new Float32Array(bgW * bgH);
    for (let i = 0; i < bgW * bgH; i++) {
      const idx = i * 4;
      // Weight green + blue slightly to keep faint blue ballpoint strokes darker
      sGray[i] = 0.25 * sData[idx] + 0.55 * sData[idx + 1] + 0.20 * sData[idx + 2];
    }

    // Morphological max (dilation) estimates local paper background even across thick ink lines
    const radius = 3;
    const dilatedH = new Float32Array(bgW * bgH);
    const dilated = new Float32Array(bgW * bgH);
    for (let y = 0; y < bgH; y++) {
      const row = y * bgW;
      for (let x = 0; x < bgW; x++) {
        let maxV = 0;
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(bgW - 1, x + radius);
        for (let xx = x0; xx <= x1; xx++) {
          const v = sGray[row + xx];
          if (v > maxV) maxV = v;
        }
        dilatedH[row + x] = maxV;
      }
    }
    for (let y = 0; y < bgH; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(bgH - 1, y + radius);
      for (let x = 0; x < bgW; x++) {
        let maxV = 0;
        for (let yy = y0; yy <= y1; yy++) {
          const v = dilatedH[yy * bgW + x];
          if (v > maxV) maxV = v;
        }
        dilated[y * bgW + x] = maxV;
      }
    }

    // Smooth background estimate with 3x3 box pass
    for (let y = 0; y < bgH; y++) {
      for (let x = 0; x < bgW; x++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= bgH) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= bgW) continue;
            sum += dilated[yy * bgW + xx];
            cnt++;
          }
        }
        const bVal = Math.max(45, Math.min(255, Math.round(sum / Math.max(1, cnt))));
        const idx = (y * bgW + x) * 4;
        sData[idx] = bVal;
        sData[idx + 1] = bVal;
        sData[idx + 2] = bVal;
        sData[idx + 3] = 255;
      }
    }
    smallCtx.putImageData(smallImg, 0, 0);

    const bgFullCanvas = document.createElement('canvas');
    bgFullCanvas.width = width;
    bgFullCanvas.height = height;
    const bgFullCtx = bgFullCanvas.getContext('2d', { willReadFrequently: true });

    if (bgFullCtx) {
      bgFullCtx.imageSmoothingEnabled = true;
      bgFullCtx.imageSmoothingQuality = 'high';
      bgFullCtx.drawImage(smallCanvas, 0, 0, width, height);

      const srcImg = ctx.getImageData(0, 0, width, height);
      const srcData = srcImg.data;
      const bgData = bgFullCtx.getImageData(0, 0, width, height).data;
      const total = width * height;
      const norm = new Uint8Array(total);

      // Divide pixel brightness by local paper brightness to remove shadows/yellowing
      for (let i = 0; i < total; i++) {
        const idx = i * 4;
        const lum = 0.25 * srcData[idx] + 0.55 * srcData[idx + 1] + 0.20 * srcData[idx + 2];
        const bg = Math.max(45, bgData[idx]);
        const ratio = (lum / bg) * 255;
        // Contrast stretch: push bright paper to 255, deepen mid-gray pen ink
        let outVal: number;
        if (ratio >= 228) {
          outVal = 255;
        } else if (ratio <= 75) {
          outVal = Math.max(0, Math.round(ratio * 0.48));
        } else {
          const t = (ratio - 75) / (228 - 75);
          outVal = Math.round(Math.pow(t, 1.38) * 255);
        }
        norm[i] = outVal;
      }

      // Mild unsharp pass to crisp thin cursive strokes & decimal points/digits
      const sharpAmount = 0.55;
      for (let y = 0; y < height; y++) {
        const row = y * width;
        const yUp = y > 0 ? row - width : row;
        const yDn = y + 1 < height ? row + width : row;
        for (let x = 0; x < width; x++) {
          const c = norm[row + x];
          const xL = x > 0 ? x - 1 : x;
          const xR = x + 1 < width ? x + 1 : x;
          const avg = (norm[row + xL] + norm[row + xR] + norm[yUp + x] + norm[yDn + x]) * 0.25;
          const sharpened = Math.max(0, Math.min(255, Math.round(c + sharpAmount * (c - avg))));
          const idx = (row + x) * 4;
          srcData[idx] = sharpened;
          srcData[idx + 1] = sharpened;
          srcData[idx + 2] = sharpened;
          srcData[idx + 3] = 255;
        }
      }
      ctx.putImageData(srcImg, 0, 0);
    }
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.90);
  const commaIdx = dataUrl.indexOf(',');
  return {
    dataUrl,
    base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
    mimeType: 'image/jpeg',
    width,
    height,
  };
}

