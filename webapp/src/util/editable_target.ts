const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset']);

// Keys typed into a text field belong to it, including Mattermost's own inputs beneath our overlays.
export function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
        return false;
    }
    if (target instanceof HTMLInputElement) {
        return !NON_TEXT_INPUTS.has(target.type);
    }
    return target.closest('textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;
}
