// Draggable lines between cells to resize the layout.

import { positionFrame } from './comp.js';
import { state } from './state.js';

const MIN_CELL_SIZE = 5; // % of the comp

const EDGE_AXES = [
    { orientation: 'vertical',   pos: 'left', size: 'width',  cross: 'top',  crossSize: 'height' },
    { orientation: 'horizontal', pos: 'top',  size: 'height', cross: 'left', crossSize: 'width'  },
];

const SNAP_DISTANCE = 0.75; // % of the comp: a dragged edge snaps onto nearby parallel lines

const near = (a, b) => Math.abs(a - b) < 0.05;

// A start side and an end side facing each other across the line, over some length
const facing = (a, b) => a.isStart !== b.isStart && Math.min(a.to, b.to) - Math.max(a.from, b.from) > 0.05;

// Splits each straight interior line into the smallest pieces that can move on their own:
// a cell's side plus the sides of the cells facing it across the line (and, when one of
// those sticks out further, the sides facing that one, and so on). In a plain grid each
// piece is just the side shared by two neighbouring cells.
function findEdges(frames) {
    const edges = [];

    EDGE_AXES.forEach(axis => {
        const coords = [];
        frames.forEach(f => {
            [f[axis.pos], f[axis.pos] + f[axis.size]].forEach(c => {
                if (c > 0.1 && c < 99.9 && !coords.some(x => near(x, c))) coords.push(c);
            });
        });

        coords.forEach(coord => {
            const sides = [];
            frames.forEach((f, i) => {
                const from = f[axis.cross], to = f[axis.cross] + f[axis.crossSize];
                if (near(f[axis.pos] + f[axis.size], coord)) sides.push({ i, isStart: false, from, to });
                if (near(f[axis.pos], coord)) sides.push({ i, isStart: true, from, to });
            });
            const grouped = new Set();
            sides.forEach(first => {
                if (grouped.has(first)) return;
                const group = [first];
                grouped.add(first);
                for (let g = 0; g < group.length; g++) {
                    sides.forEach(s => {
                        if (!grouped.has(s) && facing(group[g], s)) {
                            grouped.add(s);
                            group.push(s);
                        }
                    });
                }
                edges.push({
                    axis,
                    coord,
                    from: Math.min(...group.map(s => s.from)),
                    to: Math.max(...group.map(s => s.to)),
                    sides: group,
                });
            });
        });
    });

    return edges;
}

export function renderEdgeHandles() {
    const composition = document.getElementById('composition');
    composition.querySelectorAll('.edge-handle').forEach(h => h.remove());
    highlightCells(null);

    findEdges(state.currentPattern.frames).forEach(edge => {
        const handle = document.createElement('div');
        handle.className = `edge-handle ${edge.axis.orientation}`;
        handle.style[edge.axis.pos] = `${edge.coord}%`;
        handle.style[edge.axis.cross] = `${edge.from}%`;
        handle.style[edge.axis.crossSize] = `${edge.to - edge.from}%`;
        // Show which cells will move before dragging: pieces of a line can be linked
        handle.addEventListener('pointerenter', () => highlightCells(edge));
        handle.addEventListener('pointerleave', () => {
            if (!handle.classList.contains('active')) highlightCells(null);
        });
        handle.addEventListener('pointerdown', e => startEdgeDrag(e, edge, handle));
        handle.addEventListener('click', e => e.stopPropagation());
        composition.appendChild(handle);
    });
}

// Marks the cells an edge resizes (or none)
function highlightCells(edge) {
    const moving = new Set(edge ? edge.sides.map(s => s.i) : []);
    document.querySelectorAll('#composition .frame').forEach((frame, i) => {
        frame.classList.toggle('edge-linked', moving.has(i));
    });
}

function startEdgeDrag(e, edge, handle) {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('active');

    const { pos, size } = edge.axis;
    const frames = state.currentPattern.frames;
    // Keep every cell on both sides of the line at least MIN_CELL_SIZE
    let min = 0, max = 100;
    edge.sides.forEach(s => {
        const f = frames[s.i];
        if (s.isStart) max = Math.min(max, f[pos] + f[size] - MIN_CELL_SIZE);
        else min = Math.max(min, f[pos] + MIN_CELL_SIZE);
    });

    // Other parallel lines, so pieces of a line split apart can be lined up again exactly
    const moving = new Set(edge.sides.map(s => s.i));
    const snapTargets = frames
        .filter((f, i) => !moving.has(i))
        .flatMap(f => [f[pos], f[pos] + f[size]])
        .filter(c => c > 0.1 && c < 99.9);

    const rect = document.getElementById('composition').getBoundingClientRect();

    const onMove = ev => {
        let pct = edge.axis.orientation === 'vertical'
            ? (ev.clientX - rect.left) / rect.width * 100
            : (ev.clientY - rect.top) / rect.height * 100;
        const snap = snapTargets.reduce((best, c) =>
            Math.abs(c - pct) < Math.abs(best - pct) ? c : best, Infinity);
        if (Math.abs(snap - pct) < SNAP_DISTANCE) pct = snap;
        const coord = Math.round(Math.min(max, Math.max(min, pct)) * 100) / 100;

        edge.sides.forEach(s => {
            const f = frames[s.i];
            if (s.isStart) {
                f[size] = f[pos] + f[size] - coord;
                f[pos] = coord;
            } else {
                f[size] = coord - f[pos];
            }
            positionFrame(document.getElementById(`frame-${s.i}`), f);
        });
        handle.style[pos] = `${coord}%`;
    };

    const onUp = () => {
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
        // Rebuild after the click that follows pointerup, so it still lands on this handle
        setTimeout(renderEdgeHandles);
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
}
