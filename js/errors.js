// Error messages a user can send back: a short explanation, an error code, and a
// "Copy details" button putting everything needed to look into it on the clipboard.
// They stay on screen until dismissed (or replaced), unlike short status messages.
//
// Codes:
//   APP-01  unexpected error anywhere in the app
//   PHO-01  photos could not be loaded
//   PHO-02  a replacement photo could not be loaded
//   EXP-01  JPEG export failed
//   TPL-01  template file is not valid JSON
//   TPL-02  template JSON has missing or wrong fields
//   IMG-01  image could not be read
//   IMG-02  image has no solid-colour outer border
//   IMG-03  wrong number of photos found in the image
//   IMG-04  template made, but its cells overlap or leave gaps (warning)
//   IMG-05  template made from an image that is not square (warning)
//   IMG-06  unexpected problem while making a template from an image

import { setMessage } from './dom.js';
import { state } from './state.js';

// An error with its code and facts about what was being done, for the details report
export class AppError extends Error {
    constructor(code, message, details = {}) {
        super(message);
        this.code = code;
        this.details = details;
    }
}

// Shows `message` with its code in the .message element `id`, with Copy details and Dismiss
export function reportError(id, { code, message, error = null, details = {} }) {
    if (error) console.error(`${code}:`, error);
    const report = buildReport(code, message, error, { ...details, ...(error?.details || {}) });

    const text = document.createElement('span');
    text.textContent = `${message} (error ${code}) `;

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'message-btn';
    copy.textContent = 'Copy details';
    copy.addEventListener('click', e => {
        e.stopPropagation();
        copyText(report)
            .then(() => { copy.textContent = 'Copied'; })
            .catch(() => {
                // No clipboard access: show the report so it can be selected by hand
                const pre = document.createElement('pre');
                pre.className = 'message-details';
                pre.textContent = report;
                copy.replaceWith(pre);
            });
    });

    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'message-btn';
    dismiss.textContent = 'Dismiss';
    dismiss.addEventListener('click', e => {
        e.stopPropagation();
        setMessage(id, []);
    });

    setMessage(id, [text, copy, dismiss]);
}

// Catches errors nothing else handled, so they get a code and details too
export function catchUnexpectedErrors(id) {
    const report = (error) => reportError(id, {
        code: 'APP-01',
        message: 'Something went wrong.',
        error: error instanceof Error ? error : new Error(String(error)),
    });
    window.addEventListener('error', e => report(e.error || e.message));
    window.addEventListener('unhandledrejection', e => report(e.reason));
}

function buildReport(code, message, error, details) {
    const pattern = state.currentPattern;
    const context = {
        layout: pattern ? {
            id: pattern.id,
            name: pattern.name,
            cells: pattern.frames.map(f => [f.left, f.top, f.width, f.height].map(v => Math.round(v * 100) / 100)),
        } : null,
        photos: state.loadedImages.filter(Boolean).length,
        settings: {
            outerBorder: state.outerBorderWidth,
            lineWidth: state.borderWidth,
            corners: state.cornerRadius,
            mat: state.matWidth,
            outerShadow: state.shadowSize,
            innerShadow: state.innerShadowSize,
            exportResolution: state.exportResolution,
        },
    };
    return [
        `PhotoComp error ${code}`,
        `Message: ${message}`,
        `Time: ${new Date().toISOString()}`,
        `Page: ${location.href}`,
        `Browser: ${navigator.userAgent}`,
        `Screen: ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}x`,
        error ? `Technical error: ${error.name}: ${error.message}` : null,
        error?.stack ? `Stack:\n${error.stack}` : null,
        `Details: ${JSON.stringify(details, null, 2)}`,
        `App: ${JSON.stringify(context, null, 2)}`,
    ].filter(Boolean).join('\n');
}

function copyText(text) {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).catch(() => copyWithSelection(text));
    return copyWithSelection(text);
}

// Older fallback for browsers or pages without the clipboard API
function copyWithSelection(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
}
