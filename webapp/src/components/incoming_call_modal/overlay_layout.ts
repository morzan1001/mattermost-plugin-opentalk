import type {ChannelColumn} from '../../hooks/use_channel_column';

export interface WidgetAnchor {
    left: number;
    bottom: number;
    width: number;
    height: number;
    gap: number;
}

export interface OverlayRect {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

const GLOBAL_HEADER_HEIGHT = 44;
const CHANNEL_HEADER_MAX_HEIGHT = 56;
const MOBILE_BREAKPOINT = 768;
const MOBILE_TOP_INSET = GLOBAL_HEADER_HEIGHT + 8;
export const GAP = 8;
const TOAST_HEIGHT = 32;
const TOAST_MARGIN = 10;
const TOAST_BAND = TOAST_MARGIN + TOAST_HEIGHT;

// One single-line banner: a 20px line, 12px padding above and below, and a 1px border.
export const MIN_BANNER_HEIGHT = 46;

// A 200px message needs the stack's 16px padding, the banner's 24px padding and its 2px borders.
export const MIN_SIDE_WIDTH = 242;

// Drag handle 24px plus the widget info/status row 52px.
export const WIDGET_HEADER_HEIGHT = 76;

export function noticeTopInset(viewportWidth: number, column: ChannelColumn | null, toastVisible: boolean): number {
    if (column?.host === 'rhs') {
        return CHANNEL_HEADER_MAX_HEIGHT + GAP;
    }
    const base = viewportWidth <= MOBILE_BREAKPOINT ? MOBILE_TOP_INSET : GLOBAL_HEADER_HEIGHT + CHANNEL_HEADER_MAX_HEIGHT + GAP;
    return base + (toastVisible ? TOAST_BAND : 0);
}

export function spansOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
    return aStart < bEnd && aEnd > bStart;
}

function publishRectVars(root: CSSStyleDeclaration, prefix: string, rect: OverlayRect | null): void {
    if (!rect) {
        clearRectVars(root, prefix);
        return;
    }
    root.setProperty(`${prefix}-top`, `${rect.top}px`);
    root.setProperty(`${prefix}-bottom`, `${rect.bottom}px`);
    root.setProperty(`${prefix}-left`, `${rect.left}px`);
    root.setProperty(`${prefix}-right`, `${rect.right}px`);
}

function clearRectVars(root: CSSStyleDeclaration, prefix: string): void {
    for (const name of [prefix + '-top', prefix + '-bottom', prefix + '-left', prefix + '-right']) {
        root.removeProperty(name);
    }
}

function publishedRect(prefix: string): OverlayRect | null {
    const style = document.documentElement.style;
    const read = (suffix: string): number | null => {
        const raw = style.getPropertyValue(`${prefix}-${suffix}`).trim();
        if (!raw.endsWith('px')) {
            return null;
        }
        const value = parseFloat(raw);
        return Number.isFinite(value) ? value : null;
    };
    const top = read('top');
    const bottom = read('bottom');
    const left = read('left');
    const right = read('right');
    if (top === null || bottom === null || left === null || right === null || right <= left || bottom <= top) {
        return null;
    }
    return {left, right, top, bottom};
}

export function publishNoticeRect(root: CSSStyleDeclaration, rect: OverlayRect | null): void {
    publishRectVars(root, '--ot-notice', rect);
}

export function clearNoticeRectVars(root: CSSStyleDeclaration): void {
    clearRectVars(root, '--ot-notice');
}

// The visible content boxes let ring and waiting-room placement reserve only what is actually shown.
export function publishedNoticeRect(): OverlayRect | null {
    return publishedRect('--ot-notice');
}

export function publishWaitingRect(root: CSSStyleDeclaration, rect: OverlayRect | null): void {
    publishRectVars(root, '--ot-waiting', rect);
}

export function clearWaitingRectVars(root: CSSStyleDeclaration): void {
    clearRectVars(root, '--ot-waiting');
}

export function publishedWaitingRect(): OverlayRect | null {
    return publishedRect('--ot-waiting');
}

export function publishToastRect(root: CSSStyleDeclaration, rect: OverlayRect | null): void {
    publishRectVars(root, '--ot-toast', rect);
}

export function clearToastRectVars(root: CSSStyleDeclaration): void {
    clearRectVars(root, '--ot-toast');
}

export function publishedToastRect(): OverlayRect | null {
    return publishedRect('--ot-toast');
}
