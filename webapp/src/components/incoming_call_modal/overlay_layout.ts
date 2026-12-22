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

export const GLOBAL_HEADER_HEIGHT = 44;
export const CHANNEL_HEADER_MAX_HEIGHT = 56;
export const MOBILE_BREAKPOINT = 768;
export const MOBILE_TOP_INSET = GLOBAL_HEADER_HEIGHT + 8;
export const GAP = 8;
const TOAST_HEIGHT = 32;
const TOAST_MARGIN = 10;
export const TOAST_BAND = TOAST_MARGIN + TOAST_HEIGHT;

// One single-line banner: a 20px line, 12px padding above and below, and a 1px border.
export const MIN_BANNER_HEIGHT = 46;

// A 200px message needs the stack's 16px padding, the banner's 24px padding and its 2px borders.
export const MIN_SIDE_WIDTH = 242;

// Drag handle 24px plus the widget info/status row 52px.
export const WIDGET_HEADER_HEIGHT = 76;

const NOTICE_VARS = ['--ot-notice-top', '--ot-notice-bottom', '--ot-notice-left', '--ot-notice-right'] as const;

export function noticeTopInset(viewportWidth: number, column: ChannelColumn | null, toastHosted: boolean): number {
    if (column?.host === 'rhs') {
        return CHANNEL_HEADER_MAX_HEIGHT + GAP;
    }
    const base = viewportWidth <= MOBILE_BREAKPOINT ? MOBILE_TOP_INSET : GLOBAL_HEADER_HEIGHT + CHANNEL_HEADER_MAX_HEIGHT + GAP;
    return base + (toastHosted ? TOAST_BAND : 0);
}

export function spansOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
    return aStart < bEnd && aEnd > bStart;
}

export function publishNoticeRect(root: CSSStyleDeclaration, rect: OverlayRect | null): void {
    if (!rect) {
        clearNoticeRectVars(root);
        return;
    }
    root.setProperty('--ot-notice-top', `${rect.top}px`);
    root.setProperty('--ot-notice-bottom', `${rect.bottom}px`);
    root.setProperty('--ot-notice-left', `${rect.left}px`);
    root.setProperty('--ot-notice-right', `${rect.right}px`);
}

export function clearNoticeRectVars(root: CSSStyleDeclaration): void {
    for (const name of NOTICE_VARS) {
        root.removeProperty(name);
    }
}

// The notice stack publishes only its visible content box, so an empty column reserves no space.
export function publishedNoticeRect(): OverlayRect | null {
    const style = document.documentElement.style;
    const read = (name: string): number | null => {
        const raw = style.getPropertyValue(name).trim();
        if (!raw.endsWith('px')) {
            return null;
        }
        const value = parseFloat(raw);
        return Number.isFinite(value) ? value : null;
    };
    const top = read('--ot-notice-top');
    const bottom = read('--ot-notice-bottom');
    const left = read('--ot-notice-left');
    const right = read('--ot-notice-right');
    if (top === null || bottom === null || left === null || right === null || right <= left || bottom <= top) {
        return null;
    }
    return {left, right, top, bottom};
}
