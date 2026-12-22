import type {ChannelColumn} from '../../hooks/use_channel_column';
import type {WidgetAnchor} from '../incoming_call_modal/overlay_layout';
import {GAP, MIN_BANNER_HEIGHT, MIN_SIDE_WIDTH, WIDGET_HEADER_HEIGHT, noticeTopInset} from '../incoming_call_modal/overlay_layout';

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
    toastVisible: boolean;
}

export function noticeStackPlacement(input: NoticeStackInput): NoticeStackPlacement {
    const {viewportHeight, column, widget} = input;
    const bottom = GAP;
    const top = Math.min(noticeTopInset(input.viewportWidth, column, input.toastVisible), viewportHeight - bottom);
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
