import type {ChannelColumn} from '../../hooks/use_channel_column';
import type {WidgetAnchor} from '../incoming_call_modal/floating';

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

export type NoticeStackMode = 'above' | 'side';

export interface NoticeStackPlacement {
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
    const top = topInset(input);
    const boundsLeft = column ? column.left : 0;
    const boundsWidth = column ? column.width : input.viewportWidth;
    const boundsRight = boundsLeft + boundsWidth;
    const bottom = GAP;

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
    if (rightWidth >= leftWidth && rightWidth > 0) {
        return {mode: 'side', top, bottom, left: widgetRight + widget.gap, width: rightWidth};
    }
    if (leftWidth > 0) {
        return {mode: 'side', top, bottom, left: boundsLeft, width: leftWidth};
    }

    return {
        mode: 'above',
        top,
        bottom: widget.bottom + widget.height + widget.gap,
        left: boundsLeft,
        width: boundsWidth,
    };
}
