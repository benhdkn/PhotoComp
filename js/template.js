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
import { setPressed, showMessage } from './dom.js';
import { createPatternThumb, selectCount } from './picker.js';
import { state } from './state.js';

const CANVAS = 4096;
const MAX_CELLS = 16;
const MERGE_DISTANCE = 2; // % of the comp: cell sides closer than this are taken as the same line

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
        file.text()
            .then(text => loadTemplate(JSON.parse(text)))
            .catch(err => {
                console.error('Failed to import template:', err);
                showMessage('template-message', `${file.name} is not a valid template: ${err.message}`);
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

    const frames = slots.map((s, i) => ({
        left: xs[i][0],
        top: ys[i][0],
        width: round(xs[i][1] - xs[i][0]),
        height: round(ys[i][1] - ys[i][0]),
    }));
    if (frames.some(f => f.width <= 0 || f.height <= 0)) throw new Error('some cells are too small.');

    // Importing a file again with the same name replaces its thumbnail
    const name = String(t.name || 'Imported template');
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
    if (count >= 2) selectCount(count); // shows that count's presets, none of them chosen
    // Work on a copy so dragging cell edges never alters the imported template
    state.currentPattern = { ...template, frames: template.frames.map(f => ({ ...f })) };
    document.querySelectorAll('#template-list .pattern-thumb').forEach(thumb => {
        setPressed(thumb, thumb.dataset.patternId === template.id);
    });
    applyPattern(state.currentPattern);
}

// Snaps sides that are nearly on the same line (gutters, rounding) onto one line,
// and sides near the outside onto the comp's edge
function closeGaps(pairs) {
    const values = pairs.flat().sort((a, b) => a - b);
    const lines = [];
    values.forEach(v => {
        const line = lines[lines.length - 1];
        if (line && v - line.last < MERGE_DISTANCE) {
            line.sum += v;
            line.n++;
            line.last = v;
        } else {
            lines.push({ sum: v, n: 1, last: v, first: v });
        }
    });
    const snapped = lines.map(l => {
        if (l.first < MERGE_DISTANCE) return 0;
        if (l.last > 100 - MERGE_DISTANCE) return 100;
        return round(l.sum / l.n);
    });
    pairs.forEach(pair => {
        for (let k = 0; k < 2; k++) {
            const idx = lines.findIndex(l => pair[k] >= l.first && pair[k] <= l.last);
            pair[k] = snapped[idx];
        }
    });
}
