// Saving the current layout as a JSON template file, and loading one back.
//
// File format (cells in pixels on a square canvas, listed in the order photos fill them):
// {
//   "name": "My template",
//   "version": 1,
//   "width": 4096,
//   "height": 4096,
//   "slots": [{ "id": "01", "x": 0, "y": 0, "width": 2048, "height": 4096 }, ...]
// }
// Cells touch each other: borders and lines come from the Grid settings, not the template.
// Files with gaps between cells (like { "template": { ..., "photo_slots": [...] } } with a
// gutter baked in) are accepted too: the gaps are closed on import.

import { applyPattern } from './comp.js';
import { detectCells } from './detect.js';
import { setMessage, setPressed } from './dom.js';
import { AppError, reportError } from './errors.js';
import { describeFile } from './photos.js';
import { GRID_PATTERNS } from './patterns.js';
import { createPatternThumb, selectCount } from './picker.js';
import { state } from './state.js';

const CANVAS = 4096;
const MAX_CELLS = 30;
const MERGE_DISTANCE = 2; // % of the comp: cell sides closer than this are taken as the same line
const GRID_FRACTIONS = [12, 8, 5]; // lines from an image snap to twelfths, eighths and fifths...
const GRID_SNAP = 0.5;             // ...when within this many % of one

const round = v => Math.round(v * 100) / 100;

// Templates imported during this session, shown as thumbnails under the Template buttons
const imported = [];
let nextId = 1;

export function exportTemplate() {
    if (!state.currentPattern) return;
    const name = prompt('Template name', state.currentPattern.name);
    if (name === null) return;

    const px = v => Math.round(v / 100 * CANVAS);
    const template = {
        name: name.trim() || 'Template',
        version: 1,
        width: CANVAS,
        height: CANVAS,
        slots: state.currentPattern.frames.map((f, i) => ({
            id: String(i + 1).padStart(2, '0'),
            x: px(f.left),
            y: px(f.top),
            // From rounded edges, so neighbouring cells still meet exactly
            width: px(f.left + f.width) - px(f.left),
            height: px(f.top + f.height) - px(f.top),
        })),
    };

    const blob = new Blob([JSON.stringify(template, null, 2) + '\n'], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${template.name.replace(/[^\w\- ]+/g, '').trim() || 'template'}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function importTemplate() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.addEventListener('change', () => {
        const file = input.files[0];
        if (!file) return;
        let content = null;
        file.text()
            .then(text => {
                content = text;
                loadTemplate(JSON.parse(text));
                setMessage('template-message', []);
            })
            .catch(err => {
                const notJson = err instanceof SyntaxError;
                reportError('template-message', {
                    code: notJson ? 'TPL-01' : 'TPL-02',
                    message: notJson
                        ? `${file.name} is not a JSON file.`
                        : `${file.name} is not a valid template: ${err.message}`,
                    error: err,
                    details: { file: describeFile(file), content: content && content.slice(0, 5000) },
                });
            });
    });
    input.click();
}

function loadTemplate(json) {
    const t = json.template || json;
    const width = Number(t.width), height = Number(t.height);
    const slots = t.slots || t.photo_slots;
    if (!(width > 0 && height > 0)) throw new Error('missing width or height.');
    if (!Array.isArray(slots) || !slots.length) throw new Error('no cells found.');
    if (slots.length > MAX_CELLS) throw new Error(`more than ${MAX_CELLS} cells.`);

    // Cell sides as [start, end] pairs in % of the comp, per axis
    const xs = [], ys = [];
    slots.forEach((s, i) => {
        const x = Number(s.x), y = Number(s.y), w = Number(s.width ?? s.w), h = Number(s.height ?? s.h);
        if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) {
            throw new Error(`cell ${i + 1} needs a number x, y, width and height.`);
        }
        xs.push([x / width * 100, (x + w) / width * 100]);
        ys.push([y / height * 100, (y + h) / height * 100]);
    });
    closeGaps(xs);
    closeGaps(ys);
    addTemplate(String(t.name || 'Imported template'), toFrames(xs, ys));
}

// Makes a template from a finished composition image: finds its photos and the lines between them
export function importImage() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.addEventListener('change', () => {
        const file = input.files[0];
        if (!file) return;
        let found = null;
        detectCells(file)
            .then(result => {
                found = result;
                const { cells, lineWidth, ratio } = result;
                if (cells.length < 2) throw new AppError('IMG-03', 'only one photo found: the lines between photos need to be the border colour.');
                if (cells.length > MAX_CELLS) throw new AppError('IMG-03', `more than ${MAX_CELLS} photos found.`);

                const xs = cells.map(c => [c.left, c.right]);
                const ys = cells.map(c => [c.top, c.bottom]);
                const merge = Math.max(1, lineWidth * 1.5 + 0.5);
                closeGaps(xs, merge, true);
                closeGaps(ys, merge, true);

                // Photos fill the cells in reading order
                const frames = toFrames(xs, ys).sort((a, b) => a.top - b.top || a.left - b.left);
                addTemplate(file.name.replace(/\.[^.]+$/, ''), frames);

                const warnings = [];
                if (!tilesSquare(frames)) warnings.push(['IMG-04', 'Some cells overlap or leave gaps: check the result.']);
                if (Math.abs(ratio - 1) > 0.03) warnings.push(['IMG-05', 'The image is not square, so its layout was stretched to fit.']);
                if (warnings.length) {
                    reportError('template-message', {
                        code: warnings.map(w => w[0]).join(', '),
                        message: warnings.map(w => w[1]).join(' '),
                        details: { file: describeFile(file), detected: found, frames },
                    });
                } else {
                    setMessage('template-message', []);
                }
            })
            .catch(err => {
                reportError('template-message', {
                    code: err.code || 'IMG-06',
                    message: `No template could be made from ${file.name}: ${err.message}`,
                    error: err,
                    details: { file: describeFile(file), detected: found },
                });
            });
    });
    input.click();
}

function toFrames(xs, ys) {
    const frames = xs.map((x, i) => ({
        left: x[0],
        top: ys[i][0],
        width: round(x[1] - x[0]),
        height: round(ys[i][1] - ys[i][0]),
    }));
    if (frames.some(f => f.width <= 0 || f.height <= 0)) throw new Error('some cells are too small.');
    return frames;
}

// True when the cells cover the whole comp exactly once
function tilesSquare(frames) {
    const total = frames.reduce((sum, f) => sum + f.width * f.height, 0);
    const overlaps = frames.some((a, i) => frames.some((b, j) => j > i
        && Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left) > 0.05
        && Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top) > 0.05));
    return !overlaps && Math.abs(total - 10000) < 10;
}

// Adds a template to the list and shows it; one with the same name replaces its thumbnail
function addTemplate(name, frames) {
    const template = { id: `template-${nextId++}`, name, frames };
    const same = imported.findIndex(p => p.name === name);
    if (same >= 0) imported[same] = template;
    else imported.push(template);

    renderTemplateList();
    selectTemplate(template);
}

function renderTemplateList() {
    const list = document.getElementById('template-list');
    list.innerHTML = '';
    imported.forEach(template => {
        list.appendChild(createPatternThumb(template, () => selectTemplate(template)));
    });
}

function selectTemplate(template) {
    const count = template.frames.length;
    // Shows that count's presets, none of them chosen (there are none above 16 photos)
    if (GRID_PATTERNS[count]) {
        selectCount(count);
    } else {
        document.querySelectorAll('.count-btn').forEach(btn => setPressed(btn, false));
        document.getElementById('pattern-section').classList.remove('visible');
    }
    // Work on a copy so dragging cell edges never alters the imported template
    state.currentPattern = { ...template, frames: template.frames.map(f => ({ ...f })) };
    document.querySelectorAll('#template-list .pattern-thumb').forEach(thumb => {
        setPressed(thumb, thumb.dataset.patternId === template.id);
    });
    applyPattern(state.currentPattern);
}

// Snaps sides that are nearly on the same line (gutters, rounding) onto one line,
// and sides near the outside onto the comp's edge. With toGrid, lines close to a simple
// fraction of the comp (a half, a third, a quarter...) land exactly on it.
function closeGaps(pairs, mergeDistance = MERGE_DISTANCE, toGrid = false) {
    const values = pairs.flat().sort((a, b) => a - b);
    const lines = [];
    values.forEach(v => {
        const line = lines[lines.length - 1];
        if (line && v - line.last < mergeDistance) {
            line.sum += v;
            line.n++;
            line.last = v;
        } else {
            lines.push({ sum: v, n: 1, last: v, first: v });
        }
    });
    const snapped = lines.map(l => {
        if (l.first < mergeDistance) return 0;
        if (l.last > 100 - mergeDistance) return 100;
        const v = l.sum / l.n;
        if (toGrid) {
            const nearest = GRID_FRACTIONS
                .map(n => Math.round(v / 100 * n) * 100 / n)
                .reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a);
            if (Math.abs(nearest - v) < GRID_SNAP) return round(nearest);
        }
        return round(v);
    });
    pairs.forEach(pair => {
        for (let k = 0; k < 2; k++) {
            const idx = lines.findIndex(l => pair[k] >= l.first && pair[k] <= l.last);
            pair[k] = snapped[idx];
        }
    });
}
