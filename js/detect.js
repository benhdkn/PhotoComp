// Finds the photo cells in a finished composition image, to make a template from it.
//
// The outer border and the lines between photos must be one solid colour, which is read
// from the image's corners. Each photo is then a patch of pixels of other colours, cut off
// from its neighbours by the lines; the patch's bounding box is the cell.

const MAX_SIDE = 2000;       // px: larger images are scaled down first (lines stay several px wide)
const COLOR_TOLERANCE = 60;  // summed RGB difference still counted as the line colour (JPEG noise)
const MIN_CELL = 0.03;       // fraction of the image side: smaller patches are specks, not photos

import { AppError } from './errors.js';

// Returns the cells as { left, top, right, bottom } in % of the area the photos cover
// (outer border left out), the typical line width in %, and the image's width / height ratio
export async function detectCells(file) {
    const bitmap = await createImageBitmap(file).catch(err => {
        throw new AppError('IMG-01', 'the image could not be read.', { reason: String(err) });
    });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
    const image = { width: bitmap.width, height: bitmap.height, analysedAt: [w, h] };
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const data = ctx.getImageData(0, 0, w, h).data;

    const bg = borderColor(data, w, h, image);
    const isLine = new Uint8Array(w * h);
    for (let p = 0, i = 0; p < w * h; p++, i += 4) {
        const diff = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
        isLine[p] = diff < COLOR_TOLERANCE ? 1 : 0;
    }

    const patches = findPatches(isLine, w, h);
    let boxes = patches
        .filter(b => b.right - b.left >= MIN_CELL * w && b.bottom - b.top >= MIN_CELL * h);
    // A patch inside a photo (cut off by a line-coloured area of the photo) is part of that photo
    boxes = boxes.filter(b => !boxes.some(o => o !== b && area(o) > area(b) && overlapArea(o, b) > 0.9 * area(b)));
    if (!boxes.length) {
        throw new AppError('IMG-03', 'no photos found.', { image, borderColor: bg, patches: patches.length });
    }

    // Express everything relative to the area covered by photos
    const L = Math.min(...boxes.map(b => b.left)), T = Math.min(...boxes.map(b => b.top));
    const R = Math.max(...boxes.map(b => b.right)), B = Math.max(...boxes.map(b => b.bottom));
    const cells = boxes.map(b => ({
        left: (b.left - L) / (R - L) * 100,
        top: (b.top - T) / (B - T) * 100,
        right: (b.right - L) / (R - L) * 100,
        bottom: (b.bottom - T) / (B - T) * 100,
    }));

    return { cells, lineWidth: typicalGap(cells), ratio: (R - L) / (B - T), image, borderColor: bg, patches: patches.length };
}

// The line colour: all four corners must agree on it
function borderColor(data, w, h, image) {
    const at = (x, y) => {
        const i = (y * w + x) * 4;
        return [data[i], data[i + 1], data[i + 2]];
    };
    const corners = [at(1, 1), at(w - 2, 1), at(1, h - 2), at(w - 2, h - 2)];
    const same = corners.every(c => c.reduce((s, v, k) => s + Math.abs(v - corners[0][k]), 0) < COLOR_TOLERANCE);
    if (!same) {
        throw new AppError('IMG-02', 'it needs a solid-colour outer border (its corners differ).', { image, corners });
    }
    return corners[0];
}

// Bounding boxes (right and bottom exclusive) of the connected areas of non-line pixels
function findPatches(isLine, w, h) {
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const boxes = [];
    for (let start = 0; start < w * h; start++) {
        if (isLine[start] || seen[start]) continue;
        let left = w, top = h, right = 0, bottom = 0, n = 0;
        stack[n++] = start;
        seen[start] = 1;
        while (n) {
            const p = stack[--n];
            const x = p % w, y = (p - x) / w;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
            if (x > 0 && !isLine[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[n++] = p - 1; }
            if (x < w - 1 && !isLine[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[n++] = p + 1; }
            if (y > 0 && !isLine[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[n++] = p - w; }
            if (y < h - 1 && !isLine[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[n++] = p + w; }
        }
        boxes.push({ left, top, right: right + 1, bottom: bottom + 1 });
    }
    return boxes;
}

const area = b => (b.right - b.left) * (b.bottom - b.top);

function overlapArea(a, b) {
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return w > 0 && h > 0 ? w * h : 0;
}

// Median distance from each cell to its nearest neighbour across a line, to the right or below
function typicalGap(cells) {
    const gaps = [];
    cells.forEach(c => {
        const right = cells
            .filter(o => o.left >= c.right && Math.min(o.bottom, c.bottom) > Math.max(o.top, c.top))
            .map(o => o.left - c.right);
        const below = cells
            .filter(o => o.top >= c.bottom && Math.min(o.right, c.right) > Math.max(o.left, c.left))
            .map(o => o.top - c.bottom);
        if (right.length) gaps.push(Math.min(...right));
        if (below.length) gaps.push(Math.min(...below));
    });
    if (!gaps.length) return 0;
    gaps.sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length / 2)];
}
