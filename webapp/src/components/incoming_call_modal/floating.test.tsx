import {act, renderHook} from '@testing-library/react';

import {ringStackPlacement, useOverlayLayout, useWaitingRoomPlacement, useWidgetAnchor, waitingRoomPlacement} from './floating';
import {
    publishNoticeRect,
    publishToastRect,
    publishWaitingRect,
    type OverlayRect,
    type WidgetAnchor,
} from './overlay_layout';

const WIDGET_VARS: Record<keyof WidgetAnchor, string> = {
    left: '--ot-widget-left',
    bottom: '--ot-widget-bottom',
    width: '--ot-widget-width',
    height: '--ot-widget-height',
    gap: '--ot-widget-gap',
};

function setWidgetVars(vars: Partial<WidgetAnchor>) {
    const style = document.documentElement.style;
    for (const key of Object.keys(WIDGET_VARS) as Array<keyof WidgetAnchor>) {
        if (vars[key] === undefined) {
            style.removeProperty(WIDGET_VARS[key]);
        } else {
            style.setProperty(WIDGET_VARS[key], `${vars[key]}px`);
        }
    }
}

function addElement(idOrClass: string, rect: {left: number; right: number; width: number}) {
    const el = document.createElement('div');
    if (idOrClass.startsWith('.')) {
        el.className = idOrClass.slice(1);
    } else {
        el.id = idOrClass;
    }
    el.getBoundingClientRect = () => ({
        ...rect,
        top: 0,
        bottom: 600,
        height: 600,
        x: rect.left,
        y: 0,
        toJSON: () => ({}),
    });
    document.body.appendChild(el);
    return el;
}

const DEFAULT_ANCHOR: WidgetAnchor = {left: 16, bottom: 120, width: 360, height: 160, gap: 8};

afterEach(() => {
    setWidgetVars({});
    publishNoticeRect(document.documentElement.style, null);
    publishWaitingRect(document.documentElement.style, null);
    publishToastRect(document.documentElement.style, null);
    document.getElementById('channel_view')?.remove();
    document.getElementById('sidebar-right')?.remove();
    document.querySelector('.app-bar')?.remove();
});

describe('waitingRoomPlacement', () => {
    it('places the panel to the right of the default widget corner', () => {
        expect(waitingRoomPlacement(1440, 900, 1440, {left: 321, bottom: 120, width: 360, height: 160, gap: 8})).
            toEqual({left: 689, bottom: 120, width: 320, maxHeight: 692});
    });

    it('follows a dragged and widened widget', () => {
        expect(waitingRoomPlacement(1440, 900, 1440, {left: 100, bottom: 200, width: 420, height: 240, gap: 10})).
            toEqual({left: 530, bottom: 200, width: 320, maxHeight: 612});
    });

    it('keeps the side panel below the global header when many guests wait', () => {
        const placement = waitingRoomPlacement(600, 460, 600, DEFAULT_ANCHOR);
        expect(placement).toEqual({left: 384, bottom: 120, width: 200, maxHeight: 252});
        expect(460 - placement.bottom - placement.maxHeight).toBe(88);
    });

    it('stacks above the widget by its actual height when the column is too narrow and there is room', () => {
        expect(waitingRoomPlacement(500, 700, 500, DEFAULT_ANCHOR)).
            toEqual({left: 16, bottom: 288, width: 320, maxHeight: 324});
    });

    it('covers the widget from below the header when the space above it is too short', () => {
        const widenedTallWidget = {left: 16, bottom: 112, width: 420, height: 240, gap: 8};
        expect(waitingRoomPlacement(600, 460, 600, widenedTallWidget)).
            toEqual({left: 16, bottom: 16, width: 320, maxHeight: 356});
        expect(waitingRoomPlacement(500, 460, 500, DEFAULT_ANCHOR)).
            toEqual({left: 16, bottom: 16, width: 320, maxHeight: 356});
    });

    it('stays inside an open right sidebar', () => {
        expect(waitingRoomPlacement(1024, 700, 580, {left: 321, bottom: 120, width: 360, height: 160, gap: 8})).
            toEqual({left: 321, bottom: 288, width: 243, maxHeight: 324});
    });

    it('falls back below the header when the side panel would be too short', () => {
        expect(waitingRoomPlacement(600, 460, 600, {left: 16, bottom: 300, width: 360, height: 100, gap: 8})).
            toEqual({left: 16, bottom: 16, width: 320, maxHeight: 356});
    });
});

describe('ringStackPlacement', () => {
    const anchor = {left: 16, bottom: 120, width: 360, height: 160, gap: 8};

    it('keeps a ring stack above the widget corner when it fits below the header', () => {
        expect(ringStackPlacement('ring', 900, 150, anchor)).toEqual({bottom: 120, maxHeight: 804});
    });

    it('caps a tall ring stack and keeps it below the header clearance', () => {
        const placement = ringStackPlacement('ring', 460, 500, anchor);
        expect(placement).toEqual({bottom: 8, maxHeight: 364});
        expect(460 - placement.bottom - 364).toBe(88);
    });

    it('slides a medium ring stack down to the header clearance instead of off the screen', () => {
        expect(ringStackPlacement('ring', 460, 300, anchor)).toEqual({bottom: 72, maxHeight: 364});
    });

    it('keeps the switch prompt above the widget when it fits', () => {
        expect(ringStackPlacement('switch', 768, 150, {left: 321, bottom: 120, width: 360, height: 160, gap: 8})).
            toEqual({bottom: 288, maxHeight: 672});
    });

    it('moves the switch prompt over the widget body at 600x460 instead of over the header', () => {
        const widget = {left: 16, bottom: 130, width: 360, height: 212, gap: 8};
        expect(ringStackPlacement('switch', 460, 170, widget)).toEqual({bottom: 96, maxHeight: 258});
        expect(ringStackPlacement('switch', 460, 400, widget)).toEqual({bottom: 8, maxHeight: 258});
    });

    it('scrolls the switch stack above the widget on desktop when that leaves more room', () => {
        expect(ringStackPlacement('switch', 768, 400, {left: 321, bottom: 120, width: 360, height: 160, gap: 8})).
            toEqual({bottom: 288, maxHeight: 392});
    });

    it('never lifts the switch prompt into the header clearance', () => {
        const placement = ringStackPlacement('switch', 460, 500, {left: 16, bottom: 112, width: 360, height: 76, gap: 8});
        expect(460 - placement.bottom - Math.min(500, placement.maxHeight)).toBeGreaterThanOrEqual(88);
    });
});

describe('overlay placement with a visible notice column', () => {
    const MOBILE_NOTICE: OverlayRect = {left: 0, right: 600, top: 94, bottom: 140};
    const MOBILE_WIDGET: WidgetAnchor = {left: 17, bottom: 112, width: 362, height: 116, gap: 8};

    function overlaps(a: {left: number; right: number; top: number; bottom: number}, b: OverlayRect): boolean {
        return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    }

    it('moves the switch prompt clear of the notice column at 600x460', () => {
        const placement = ringStackPlacement('switch', 460, 130, MOBILE_WIDGET, {viewportWidth: 600, notice: MOBILE_NOTICE});
        const card = {
            left: MOBILE_WIDGET.left,
            right: MOBILE_WIDGET.left + 306,
            top: 460 - placement.bottom - Math.min(130, placement.maxHeight),
            bottom: 460 - placement.bottom,
        };
        expect(placement).toEqual({bottom: 22, maxHeight: 144});
        expect(card.top).toBeGreaterThanOrEqual(MOBILE_NOTICE.bottom + 8);
        expect(overlaps(card, MOBILE_NOTICE)).toBe(false);
    });

    it('keeps the switch prompt clear of a tall notice column with the RHS open', () => {
        const columnNotice: OverlayRect = {left: 329, right: 580, top: 108, bottom: 280};
        const widget: WidgetAnchor = {left: 345, bottom: 112, width: 219, height: 220, gap: 8};
        const placement = ringStackPlacement('switch', 700, 130, widget, {viewportWidth: 1024, notice: columnNotice});
        const card = {
            left: widget.left,
            right: widget.left + 306,
            top: 700 - placement.bottom - Math.min(130, placement.maxHeight),
            bottom: 700 - placement.bottom,
        };
        expect(placement).toEqual({bottom: 126, maxHeight: 248});
        expect(card.top).toBeGreaterThanOrEqual(columnNotice.bottom + 8);
        expect(overlaps(card, columnNotice)).toBe(false);
    });

    it('slides the idle ring stack below a tall notice column', () => {
        const anchor: WidgetAnchor = {left: 16, bottom: 120, width: 360, height: 160, gap: 8};
        const notice: OverlayRect = {left: 0, right: 600, top: 94, bottom: 300};
        expect(ringStackPlacement('ring', 460, 130, anchor, {viewportWidth: 600, notice})).
            toEqual({bottom: 22, maxHeight: 144});
    });

    it('keeps the waiting panel clear of the notice column at 600x460', () => {
        const anchor: WidgetAnchor = {left: 16, bottom: 112, width: 360, height: 116, gap: 8};
        const placement = waitingRoomPlacement(600, 460, 600, anchor, MOBILE_NOTICE);
        expect(placement).toEqual({left: 384, bottom: 112, width: 200, maxHeight: 200});
        expect(460 - placement.bottom - placement.maxHeight).toBeGreaterThanOrEqual(MOBILE_NOTICE.bottom + 8);
    });

    it('keeps the waiting panel clear of a tall notice column with the RHS open', () => {
        const anchor: WidgetAnchor = {left: 345, bottom: 112, width: 219, height: 220, gap: 8};
        const notice: OverlayRect = {left: 329, right: 580, top: 108, bottom: 200};
        const placement = waitingRoomPlacement(1024, 700, 580, anchor, notice);
        expect(placement).toEqual({left: 345, bottom: 16, width: 219, maxHeight: 476});
        expect(700 - placement.bottom - placement.maxHeight).toBeGreaterThanOrEqual(notice.bottom + 8);
    });

    it('uses the free band above a below-widget notice when the waiting panel cannot fit beside or above the widget', () => {
        const widget: WidgetAnchor = {left: 16, bottom: 127, width: 500, height: 209, gap: 8};
        const notice: OverlayRect = {left: 0, right: 600, top: 341, bottom: 387};
        const placement = waitingRoomPlacement(600, 460, 600, widget, notice);
        expect(placement).toEqual({left: 16, bottom: 127, width: 320, maxHeight: 245});
        expect(460 - placement.bottom).toBeLessThanOrEqual(notice.top - 8);
    });

    it('keeps the waiting panel below a visible hosted toast', () => {
        const anchor: WidgetAnchor = {left: 16, bottom: 112, width: 360, height: 116, gap: 8};
        const toast: OverlayRect = {left: 0, right: 600, top: 62, bottom: 94};
        const placement = waitingRoomPlacement(600, 460, 600, anchor, null, toast);
        expect(placement).toEqual({left: 384, bottom: 112, width: 200, maxHeight: 246});
        expect(460 - placement.bottom - placement.maxHeight).toBeGreaterThanOrEqual(toast.bottom + 8);
    });

    it('reads the published notice box through the overlay layout', async () => {
        setWidgetVars({left: 16, bottom: 112, width: 360, height: 116, gap: 8});
        const {result} = renderHook(() => useWaitingRoomPlacement());
        expect(result.current).toEqual({left: 384, bottom: 112, width: 320, maxHeight: 568});

        await act(async () => {
            publishNoticeRect(document.documentElement.style, {left: 0, right: 600, top: 94, bottom: 140});
            await Promise.resolve();
        });
        expect(result.current).toEqual({left: 384, bottom: 112, width: 320, maxHeight: 508});
    });

    it('moves the switch prompt over the widget body when a waiting panel fills the band above it', () => {
        const widget: WidgetAnchor = {left: 345, bottom: 112, width: 219, height: 220, gap: 8};
        const waiting: OverlayRect = {left: 345, right: 564, top: 161, bottom: 360};
        const placement = ringStackPlacement('switch', 700, 130, widget, {viewportWidth: 1024, waiting});
        expect(placement).toEqual({bottom: 126, maxHeight: 248});
        expect(700 - placement.bottom - Math.min(130, placement.maxHeight)).toBeGreaterThanOrEqual(waiting.bottom + 8);
    });

    it('shrinks the switch stack below a waiting panel covering the widget body', () => {
        const widget: WidgetAnchor = {left: 16, bottom: 112, width: 420, height: 240, gap: 8};
        const waiting: OverlayRect = {left: 16, right: 336, top: 245, bottom: 444};
        const placement = ringStackPlacement('switch', 460, 130, widget, {viewportWidth: 600, waiting});
        expect(placement).toEqual({bottom: 223, maxHeight: 53});
        expect(460 - placement.bottom - placement.maxHeight).toBeGreaterThanOrEqual(184);
        expect(460 - placement.bottom).toBeLessThanOrEqual(waiting.top - 8);
    });

    it('keeps the switch prompt clear of a visible hosted toast at 600x460', () => {
        const widget: WidgetAnchor = {left: 16, bottom: 112, width: 360, height: 116, gap: 8};
        const toast: OverlayRect = {left: 0, right: 600, top: 62, bottom: 94};
        const placement = ringStackPlacement('switch', 460, 135, widget, {viewportWidth: 600, toast});
        const card = {
            left: widget.left,
            right: widget.left + 306,
            top: 460 - placement.bottom - Math.min(135, placement.maxHeight),
            bottom: 460 - placement.bottom,
        };
        expect(placement).toEqual({bottom: 17, maxHeight: 144});
        expect(overlaps(card, toast)).toBe(false);
    });

    it('keeps the switch prompt out of the desktop toast band when the widget is dragged up', () => {
        const widget: WidgetAnchor = {left: 345, bottom: 372, width: 219, height: 220, gap: 8};
        const toast: OverlayRect = {left: 344, right: 565, top: 118, bottom: 150};
        const placement = ringStackPlacement('switch', 700, 135, widget, {viewportWidth: 1024, toast});
        const card = {
            left: widget.left,
            right: widget.left + 306,
            top: 700 - placement.bottom - Math.min(135, placement.maxHeight),
            bottom: 700 - placement.bottom,
        };
        expect(placement).toEqual({bottom: 381, maxHeight: 508});
        expect(overlaps(card, toast)).toBe(false);
    });

    it('reads the published waiting box through the overlay layout', async () => {
        const waiting: OverlayRect = {left: 345, right: 564, top: 161, bottom: 360};
        publishWaitingRect(document.documentElement.style, waiting);
        const {result} = renderHook(() => useOverlayLayout(true));
        expect(result.current.waiting).toEqual(waiting);

        await act(async () => {
            publishWaitingRect(document.documentElement.style, null);
            await Promise.resolve();
        });
        expect(result.current.waiting).toBeNull();
    });

    it('reads the published hosted toast box through the overlay layout', async () => {
        const toast: OverlayRect = {left: 0, right: 600, top: 62, bottom: 94};
        publishToastRect(document.documentElement.style, toast);
        const {result} = renderHook(() => useOverlayLayout(true));
        expect(result.current.toast).toEqual(toast);

        await act(async () => {
            publishToastRect(document.documentElement.style, null);
            await Promise.resolve();
        });
        expect(result.current.toast).toBeNull();
    });
});

describe('useWidgetAnchor', () => {
    it('reads the published widget box and follows drag and resize', async () => {
        setWidgetVars({left: 40, bottom: 300, width: 500, height: 220, gap: 10});
        const {result} = renderHook(() => useWidgetAnchor(true));
        expect(result.current).toEqual({left: 40, bottom: 300, width: 500, height: 220, gap: 10});

        await act(async () => {
            setWidgetVars({left: 700, bottom: 300, width: 500, height: 220, gap: 10});
        });
        expect(result.current.left).toBe(700);
    });

    it('ignores a stale published box when the widget is not part of the surface', () => {
        setWidgetVars({left: 40, bottom: 300, width: 500, height: 220, gap: 10});
        const {result} = renderHook(() => useWidgetAnchor(false));
        expect(result.current).toEqual({left: 321, bottom: 120, width: 360, height: 160, gap: 8});
    });

    it('falls back to the widget default corner without published variables', () => {
        const column = addElement('channel_view', {left: 240, right: 1140, width: 900});
        const {result} = renderHook(() => useWidgetAnchor(true));
        expect(result.current).toEqual({left: 256, bottom: 120, width: 360, height: 160, gap: 8});
        column.remove();
    });

    it('mirrors the widget desktop column fallback when the channel view is not mounted', () => {
        const {result} = renderHook(() => useWidgetAnchor(false));
        expect(result.current.left).toBe(65 + 240 + 16);
    });
});

describe('useWaitingRoomPlacement', () => {
    it('anchors the panel to the published widget box', () => {
        setWidgetVars({left: 40, bottom: 300, width: 500, height: 220, gap: 10});
        const {result} = renderHook(() => useWaitingRoomPlacement());
        expect(result.current).toEqual({left: 550, bottom: 300, width: 320, maxHeight: 380});
    });
});
