// JPEG export: redraws the comp on a canvas at the chosen resolution.

import { getOuterSides } from './comp.js';
import { setMessage } from './dom.js';
import { reportError } from './errors.js';
import { drawInnerShadow, drawOuterShadow } from './shadows.js';
import { RESOLUTIONS, defaultAdjustment, state } from './state.js';

// Same maths as CSS brightness(), contrast() then saturate(), on the export's pixels
// (canvas filters aren't available in every browser). Like CSS, each step is clipped to 0–255.
function applyColorAdjustments(ctx, w, h, { brightness, contrast, saturation }) {
    const b = brightness / 100, c = contrast / 100, s = saturation / 100;
    // saturate() colour matrix from the Filter Effects spec
    const rr = 0.213 + 0.787 * s, rg = 0.715 - 0.715 * s, rb = 0.072 - 0.072 * s;
    const gr = 0.213 - 0.213 * s, gg = 0.715 + 0.285 * s, gb = 0.072 - 0.072 * s;
    const br = 0.213 - 0.213 * s, bg = 0.715 - 0.715 * s, bb = 0.072 + 0.928 * s;
    const clip = v => v < 0 ? 0 : v > 255 ? 255 : v;
    const adjust = v => clip((clip(v * b) - 127.5) * c + 127.5);
    const image = ctx.getImageData(0, 0, w, h);
    const d = image.data;
    for (let p = 0; p < d.length; p += 4) {
        const r = adjust(d[p]), g = adjust(d[p + 1]), bl = adjust(d[p + 2]);
        d[p]     = rr * r + rg * g + rb * bl;
        d[p + 1] = gr * r + gg * g + gb * bl;
        d[p + 2] = br * r + bg * g + bb * bl;
    }
    ctx.putImageData(image, 0, 0);
}

function generateFilename() {
    const now = new Date();
    const date = now.toLocaleDateString('en-CA'); // YYYY-MM-DD
    const time = now.toTimeString().slice(0, 8).replace(/:/g, '-'); // HH-MM-SS
    const res = RESOLUTIONS.find(r => r.value === state.exportResolution)?.label ?? `${state.exportResolution}px`;
    return `PhotoComp_${date}_${time}_${res}.jpeg`;
}

export function saveToJpg() {
    document.getElementById('export-overlay').classList.add('visible');
    setMessage('export-message', []);

    // The whole image, outer border included, is exactly the chosen size, scaled from
    // the on-screen comp (600px of cells plus the outer border on each side)
    const exportTotal = state.exportResolution;
    const scale = exportTotal / (600 + 2 * state.outerBorderWidth);
    const scaledBorder = Math.round(state.borderWidth * scale);
    const scaledOuterBorder = Math.round(state.outerBorderWidth * scale);
    const scaledCorner = state.cornerRadius * scale;
    const scaledMat = Math.round(state.matWidth * scale);
    const gridSize = exportTotal - 2 * scaledOuterBorder; // the cells, inside the outer border

    const imagePromises = state.loadedImages.map(src => {
        if (!src) return Promise.resolve(null);
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = src;
        });
    });

    Promise.all(imagePromises)
        .then(images => {
            const canvas = document.createElement('canvas');
            canvas.width = exportTotal;
            canvas.height = exportTotal;
            const ctx = canvas.getContext('2d');

            // White base — covers outer border + inner grid lines
            ctx.fillStyle = 'white';
            ctx.fillRect(0, 0, exportTotal, exportTotal);

            // Photo area of each cell, inside its share of the lines
            const areas = state.currentPattern.frames.map(f => {
                const outer = getOuterSides(f);

                const fx = scaledOuterBorder + f.left / 100 * gridSize;
                const fy = scaledOuterBorder + f.top / 100 * gridSize;
                const fw = f.width / 100 * gridSize;
                const fh = f.height / 100 * gridSize;

                const bT = outer.top    ? 0 : scaledBorder;
                const bL = outer.left   ? 0 : scaledBorder;
                const bR = outer.right  ? 0 : scaledBorder;
                const bB = outer.bottom ? 0 : scaledBorder;

                return { x: fx + bL, y: fy + bT, w: fw - bL - bR, h: fh - bT - bB };
            });

            // Outer shadows first, under every photo, like the preview
            areas.forEach(a => drawOuterShadow(ctx, a.x, a.y, a.w, a.h, scaledCorner, scale));

            areas.forEach(({ x: cellX, y: cellY, w: cellW, h: cellH }, i) => {
                const img = images[i];

                ctx.save();
                ctx.beginPath();
                ctx.roundRect(cellX, cellY, cellW, cellH, scaledCorner);
                ctx.clip();

                // Opaque cell, so neighbouring shadows never show through: the mat, then its window
                ctx.fillStyle = state.matColor;
                ctx.fillRect(cellX, cellY, cellW, cellH);

                const innerX = cellX + scaledMat, innerY = cellY + scaledMat;
                const innerW = cellW - 2 * scaledMat, innerH = cellH - 2 * scaledMat;
                const hasWindow = innerW >= 1 && innerH >= 1;
                if (hasWindow) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(innerX, innerY, innerW, innerH);
                    ctx.clip();
                    ctx.fillStyle = 'white';
                    ctx.fillRect(innerX, innerY, innerW, innerH);
                }

                if (img && hasWindow) {
                    const adj = state.frameAdjustments[i] || defaultAdjustment();

                    // Replicate background-size: contain
                    const containScale = Math.min(innerW / img.naturalWidth, innerH / img.naturalHeight);
                    const renderedW = img.naturalWidth * containScale;
                    const renderedH = img.naturalHeight * containScale;

                    // Replicate transform: scale(zoom) translate(x%, y%) rotate(r), around the cell centre
                    const drawPhoto = (c, left, top) => {
                        c.translate(left + innerW / 2, top + innerH / 2);
                        c.scale(adj.zoom, adj.zoom);
                        c.translate(innerW * adj.x / 100, innerH * adj.y / 100);
                        c.rotate(adj.rotation * Math.PI / 180);
                        c.drawImage(img, -renderedW / 2, -renderedH / 2, renderedW, renderedH);
                    };

                    if (adj.brightness === 100 && adj.contrast === 100 && adj.saturation === 100) {
                        ctx.save();
                        drawPhoto(ctx, innerX, innerY);
                        ctx.restore();
                    } else {
                        // Draw the cell on its own layer so only the photo's pixels are adjusted
                        const layer = document.createElement('canvas');
                        layer.width = Math.ceil(innerW);
                        layer.height = Math.ceil(innerH);
                        const lctx = layer.getContext('2d');
                        drawPhoto(lctx, 0, 0);
                        applyColorAdjustments(lctx, layer.width, layer.height, adj);
                        ctx.drawImage(layer, innerX, innerY);
                    }
                }
                if (hasWindow) ctx.restore();

                drawInnerShadow(ctx, cellX, cellY, cellW, cellH, scaledCorner, scale);
                ctx.restore();
            });

            // A Blob rather than a data URL: no huge base64 string, which large exports can't afford
            return new Promise((resolve, reject) => {
                canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('JPEG encoding failed')), 'image/jpeg', 1.0);
            });
        })
        .then(blob => {
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.download = generateFilename();
            link.href = url;
            link.click();
            // Give the download time to start before releasing the file
            setTimeout(() => URL.revokeObjectURL(url), 60000);
        })
        .catch(err => {
            reportError('export-message', {
                code: 'EXP-01',
                message: 'Export failed. Try a lower resolution.',
                error: err,
                details: { canvasSize: exportTotal, photos: state.loadedImages.map(src => !!src) },
            });
        })
        .finally(() => {
            document.getElementById('export-overlay').classList.remove('visible');
        });
}
