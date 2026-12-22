import {noticeStackPlacement, type NoticeStackInput} from './placement';

import type {WidgetAnchor} from '../incoming_call_modal/floating';

const DESKTOP_COLUMN = {left: 329, width: 251, host: 'channel' as const};
const MOBILE_COLUMN = {left: 0, width: 600, host: 'channel' as const};

// 600x460 live widget box from the mobile capture: one notice plus the audio prompt does not fit above it.
const MOBILE_WIDGET: WidgetAnchor = {left: 17, bottom: 127, width: 362, height: 209, gap: 8};

// Mirrors the stack's 8px horizontal padding, the banner's 12px padding and 1px border.
function messageWidth(stackWidth: number): number {
    return stackWidth - (2 * 8) - (2 * 12) - 2;
}

function input(overrides: Partial<NoticeStackInput>): NoticeStackInput {
    return {
        viewportWidth: 1024,
        viewportHeight: 700,
        column: DESKTOP_COLUMN,
        widget: null,
        toastHosted: false,
        ...overrides,
    };
}

describe('noticeStackPlacement', () => {
    it('stays inside the visible channel column and above the widget at 1024x700 with the RHS open', () => {
        const widget: WidgetAnchor = {left: 345, bottom: 112, width: 219, height: 220, gap: 8};
        const placement = noticeStackPlacement(input({widget}));

        const stackBottom = 700 - placement.bottom;
        const widgetTop = 700 - widget.bottom - widget.height;
        expect(placement.mode).toBe('above');
        expect(placement.left).toBeGreaterThanOrEqual(DESKTOP_COLUMN.left);
        expect(placement.left + placement.width).toBeLessThanOrEqual(DESKTOP_COLUMN.left + DESKTOP_COLUMN.width);
        expect(stackBottom).toBeLessThanOrEqual(widgetTop - 8);
        expect(messageWidth(placement.width)).toBeGreaterThanOrEqual(200);
    });

    it('keeps the full message width above the widget at 600x460 when the vertical gap fits a banner', () => {
        const widget: WidgetAnchor = {left: 17, bottom: 127, width: 362, height: 150, gap: 8};
        const placement = noticeStackPlacement(input({
            viewportWidth: 600,
            viewportHeight: 460,
            column: MOBILE_COLUMN,
            widget,
            toastHosted: true,
        }));

        expect(placement.mode).toBe('above');
        expect(placement.top).toBe(94);
        expect(messageWidth(placement.width)).toBeGreaterThanOrEqual(200);
    });

    it('moves beside the widget at 600x460 when the hosted toast leaves less than one banner above it', () => {
        const placement = noticeStackPlacement(input({
            viewportWidth: 600,
            viewportHeight: 460,
            column: MOBILE_COLUMN,
            widget: MOBILE_WIDGET,
            toastHosted: true,
        }));

        expect(placement.mode).toBe('side');
        expect(placement.top).toBe(94);
        expect(placement.bottom).toBe(8);
        expect(placement.left).toBeGreaterThanOrEqual(MOBILE_WIDGET.left + MOBILE_WIDGET.width + MOBILE_WIDGET.gap);
        expect(placement.left + placement.width).toBeLessThanOrEqual(600);
        expect(placement.width).toBeGreaterThan(0);
    });

    it('uses the left side of the widget when it leaves more room than the right', () => {
        const widget: WidgetAnchor = {left: 223, bottom: 127, width: 360, height: 209, gap: 8};
        const placement = noticeStackPlacement(input({
            viewportWidth: 600,
            viewportHeight: 460,
            column: MOBILE_COLUMN,
            widget,
            toastHosted: true,
        }));

        expect(placement.mode).toBe('side');
        expect(placement.left).toBe(0);
        expect(placement.width).toBe(widget.left - widget.gap);
    });

    it('falls back to the column when the widget leaves no side room either', () => {
        const widget: WidgetAnchor = {left: 0, bottom: 70, width: 600, height: 300, gap: 8};
        const placement = noticeStackPlacement(input({
            viewportWidth: 600,
            viewportHeight: 460,
            column: MOBILE_COLUMN,
            widget,
            toastHosted: true,
        }));

        expect(placement.left).toBe(0);
        expect(placement.width).toBe(600);
        expect(placement.top).toBe(94);
    });

    it.each([
        {viewportWidth: 1024, viewportHeight: 700, column: DESKTOP_COLUMN, toastHosted: false, top: 108},
        {viewportWidth: 1024, viewportHeight: 700, column: DESKTOP_COLUMN, toastHosted: true, top: 150},
        {viewportWidth: 600, viewportHeight: 460, column: MOBILE_COLUMN, toastHosted: false, top: 52},
        {viewportWidth: 600, viewportHeight: 460, column: MOBILE_COLUMN, toastHosted: true, top: 94},
        {viewportWidth: 600, viewportHeight: 460, column: {left: 0, width: 600, host: 'rhs' as const}, toastHosted: true, top: 64},
    ])('places the stack top at $top below the headers for the $viewportWidth px layout', (scenario) => {
        const placement = noticeStackPlacement(input(scenario));
        expect(placement.top).toBe(scenario.top);
    });

    it('centres across the window with no channel column mounted', () => {
        const placement = noticeStackPlacement(input({
            viewportWidth: 1024,
            viewportHeight: 700,
            column: null,
            widget: {left: 321, bottom: 120, width: 360, height: 160, gap: 8},
        }));

        expect(placement.mode).toBe('above');
        expect(placement.left).toBe(0);
        expect(placement.width).toBe(1024);
    });
});
