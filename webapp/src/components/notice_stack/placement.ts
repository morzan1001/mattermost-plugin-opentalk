import type {ChannelColumn} from '../../hooks/use_channel_column';
import type {WidgetAnchor} from '../incoming_call_modal/floating';
import {WIDGET_HEADER_HEIGHT} from '../incoming_call_modal/floating';

const GLOBAL_HEADER_HEIGHT = 44;
const CHANNEL_HEADER_MAX_HEIGHT = 56;
const MOBILE_BREAKPOINT = 768;
const MOBILE_TOP_INSET = GLOBAL_HEADER_HEIGHT + 8;
const GAP = 8;
const TOAST_HEIGHT = 32;
const TOAST_MARGIN = 10;
const TOAST_BAND = TOAST_MARGIN + TOAST_HEIGHT;

// One single-line banner: a 20px line, 12px padding above and below, and a 1px border.
const MIN_BANNER_HEIGHT = 46;

// A 200px message needs the stack's 16px padding, the banner's 24px padding and its 2px borders.
const MIN_SIDE_WIDTH = 242;

type NoticeStackMode = 'above' | 'side' | 'below' | 'over';

interface NoticeStackPlacement {
    mode: NoticeStackMode;
    top: number;
    bottom: number;
    left: number;
    width: number;
}

export interface NoticeStackInput {
    viewportWidth: number;
    viewportHeight: number;
    column: ChannelColumn | null;
    widget: WidgetAnchor | null;
    toastHosted: boolean;
}

function topInset({viewportWidth, column, toastHosted}: NoticeStackInput): number {
    if (column?.host === 'rhs') {
        return CHANNEL_HEADER_MAX_HEIGHT + GAP;
    }
    const base = viewportWidth <= MOBILE_BREAKPOINT ? MOBILE_TOP_INSET : GLOBAL_HEADER_HEIGHT + CHANNEL_HEADER_MAX_HEIGHT + GAP;
    return base + (toastHosted ? TOAST_BAND : 0);
}

export function noticeStackPlacement(input: NoticeStackInput): NoticeStackPlacement {
    const {viewportHeight, column, widget} = input;
    const bottom = GAP;
    const top = Math.min(topInset(input), viewportHeight - bottom);
    const boundsLeft = column ? column.left : 0;
    const boundsWidth = column ? column.width : input.viewportWidth;
    const boundsRight = boundsLeft + boundsWidth;

    if (!widget) {
        return {mode: 'above', top, bottom, left: boundsLeft, width: boundsWidth};
    }

    const widgetTop = viewportHeight - widget.bottom - widget.height;
    const widgetRight = widget.left + widget.width;
    if (widgetTop - widget.gap - top >= MIN_BANNER_HEIGHT) {
        return {
            mode: 'above',
            top,
            bottom: widget.bottom + widget.height + widget.gap,
            left: boundsLeft,
            width: boundsWidth,
        };
    }

    // Too little room above the widget for one banner: move beside it, where the full height stays usable.
    const rightWidth = boundsRight - widgetRight - widget.gap;
    const leftWidth = widget.left - widget.gap - boundsLeft;
    const flatHeight = viewportHeight - bottom - top;
    if (Math.max(rightWidth, leftWidth) >= MIN_SIDE_WIDTH && flatHeight >= MIN_BANNER_HEIGHT) {
        const onRight = rightWidth >= leftWidth;
        return {
            mode: 'side',
            top,
            bottom,
            left: onRight ? widgetRight + widget.gap : boundsLeft,
            width: onRight ? rightWidth : leftWidth,
        };
    }

    const belowHeight = widget.bottom - widget.gap - bottom;
    if (belowHeight >= MIN_BANNER_HEIGHT) {
        return {
            mode: 'below',
            top: (viewportHeight - widget.bottom) + widget.gap,
            bottom,
            left: boundsLeft,
            width: boundsWidth,
        };
    }

    // No usable free band: overlay the widget body while keeping its drag and status row visible.
    const bodyTop = Math.max(top, widgetTop + WIDGET_HEADER_HEIGHT);
    return {
        mode: 'over',
        top: Math.min(bodyTop, viewportHeight - bottom),
        bottom,
        left: boundsLeft,
        width: boundsWidth,
    };
}
