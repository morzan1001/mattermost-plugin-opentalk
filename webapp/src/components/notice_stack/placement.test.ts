import {noticeStackPlacement, type NoticeStackInput} from './placement';

import {WIDGET_HEADER_HEIGHT, type WidgetAnchor} from '../incoming_call_modal/overlay_layout';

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
        toastVisible: false,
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
            toastVisible: true,
        }));

        expect(placement.mode).toBe('above');
        expect(placement.top).toBe(94);
        expect(messageWidth(placement.width)).toBeGreaterThanOrEqual(200);
    });

    it('moves below the widget at 600x460 when neither side fits a readable message', () => {
        const placement = noticeStackPlacement(input({
            viewportWidth: 600,
            viewportHeight: 460,
            column: MOBILE_COLUMN,
            widget: MOBILE_WIDGET,
            toastVisible: true,
        }));

        const widgetBottomEdge = 460 - MOBILE_WIDGET.bottom;
        const stackBottom = 460 - placement.bottom;
        expect(placement.mode).toBe('below');
        expect(placement.left).toBe(0);
        expect(placement.width).toBe(600);
        expect(messageWidth(placement.width)).toBeGreaterThanOrEqual(200);
        expect(placement.top).toBe(widgetBottomEdge + MOBILE_WIDGET.gap);
        expect(placement.top).toBeLessThanOrEqual(stackBottom);
        expect(stackBottom).toBeLessThanOrEqual(460);
    });

    it.each([
        {
            case: 'dragged to the top at 1024x700 with the RHS open',
            viewportWidth: 1024,
            viewportHeight: 700,
            column: DESKTOP_COLUMN,
            toastVisible: false,
            widget: {left: 345, bottom: 372, width: 219, height: 220, gap: 8},
        },
        {
            case: 'widened to 500px at 600x460',
            viewportWidth: 600,
            viewportHeight: 460,
            column: MOBILE_COLUMN,
            toastVisible: true,
            widget: {left: 16, bottom: 127, width: 500, height: 209, gap: 8},
        },
        {
            case: 'widened to 568px at 600x460',
            viewportWidth: 600,
            viewportHeight: 460,
            column: MOBILE_COLUMN,
            toastVisible: true,
            widget: {left: 16, bottom: 127, width: 568, height: 209, gap: 8},
        },
    ])('places the full column below the widget when $case', ({viewportWidth, viewportHeight, column, toastVisible, widget}) => {
        const placement = noticeStackPlacement(input({
            viewportWidth,
            viewportHeight,
            column,
            widget,
            toastVisible,
        }));

        const widgetBottomEdge = viewportHeight - widget.bottom;
        const stackBottom = viewportHeight - placement.bottom;
        expect(placement.mode).toBe('below');
        expect(placement.left).toBe(column.left);
        expect(placement.width).toBe(column.width);
        expect(messageWidth(placement.width)).toBeGreaterThanOrEqual(200);
        expect(placement.top).toBeGreaterThanOrEqual(widgetBottomEdge + widget.gap);
        expect(placement.top).toBeLessThanOrEqual(stackBottom);
        expect(stackBottom).toBeLessThanOrEqual(viewportHeight);
    });

    it('uses a side of the widget only when it leaves a readable message width', () => {
        const widget: WidgetAnchor = {left: 17, bottom: 127, width: 330, height: 209, gap: 8};
        const placement = noticeStackPlacement(input({
            viewportWidth: 600,
            viewportHeight: 460,
            column: MOBILE_COLUMN,
            widget,
            toastVisible: true,
        }));

        expect(placement.mode).toBe('side');
        expect(placement.top).toBe(94);
        expect(placement.bottom).toBe(8);
        expect(placement.left).toBe(widget.left + widget.width + widget.gap);
        expect(placement.left + placement.width).toBeLessThanOrEqual(600);
        expect(messageWidth(placement.width)).toBeGreaterThanOrEqual(200);
    });

    it('uses the left side of the widget when it leaves more room than the right', () => {
        const widget: WidgetAnchor = {left: 340, bottom: 127, width: 300, height: 209, gap: 8};
        const placement = noticeStackPlacement(input({
            viewportWidth: 800,
            viewportHeight: 460,
            column: {left: 0, width: 800, host: 'channel'},
            widget,
            toastVisible: true,
        }));

        expect(placement.mode).toBe('side');
        expect(placement.left).toBe(0);
        expect(placement.width).toBe(widget.left - widget.gap);
        expect(messageWidth(placement.width)).toBeGreaterThanOrEqual(200);
    });

    it('falls back to the column below the widget when no side has room', () => {
        const widget: WidgetAnchor = {left: 0, bottom: 70, width: 600, height: 300, gap: 8};
        const placement = noticeStackPlacement(input({
            viewportWidth: 600,
            viewportHeight: 460,
            column: MOBILE_COLUMN,
            widget,
            toastVisible: true,
        }));

        expect(placement.mode).toBe('below');
        expect(placement.left).toBe(0);
        expect(placement.width).toBe(600);
        expect(placement.top).toBe((460 - widget.bottom) + widget.gap);
        expect(placement.top).toBeLessThanOrEqual(460 - placement.bottom);
    });

    it('overlays the widget body below its header row when no free band fits', () => {
        const widget: WidgetAnchor = {left: 0, bottom: 30, width: 600, height: 350, gap: 8};
        const placement = noticeStackPlacement(input({
            viewportWidth: 600,
            viewportHeight: 460,
            column: MOBILE_COLUMN,
            widget,
            toastVisible: true,
        }));

        const widgetTop = 460 - widget.bottom - widget.height;
        expect(placement.mode).toBe('over');
        expect(placement.left).toBe(0);
        expect(placement.width).toBe(600);
        expect(placement.top).toBe(widgetTop + WIDGET_HEADER_HEIGHT);
        expect(placement.top).toBeGreaterThanOrEqual(94);
        expect(placement.top).toBeLessThanOrEqual(460 - placement.bottom);
    });

    it('never returns an inverted box when the viewport is shorter than the header', () => {
        const widget: WidgetAnchor = {left: 0, bottom: 16, width: 600, height: 60, gap: 8};
        const placement = noticeStackPlacement(input({
            viewportWidth: 600,
            viewportHeight: 130,
            column: MOBILE_COLUMN,
            widget,
            toastVisible: true,
        }));

        expect(placement.top).toBeLessThanOrEqual(130 - placement.bottom);
    });

    it.each([
        {viewportWidth: 1024, viewportHeight: 700, column: DESKTOP_COLUMN, toastVisible: false, top: 108},
        {viewportWidth: 1024, viewportHeight: 700, column: DESKTOP_COLUMN, toastVisible: true, top: 150},
        {viewportWidth: 600, viewportHeight: 460, column: MOBILE_COLUMN, toastVisible: false, top: 52},
        {viewportWidth: 600, viewportHeight: 460, column: MOBILE_COLUMN, toastVisible: true, top: 94},
        {viewportWidth: 600, viewportHeight: 460, column: {left: 0, width: 600, host: 'rhs' as const}, toastVisible: true, top: 64},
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
