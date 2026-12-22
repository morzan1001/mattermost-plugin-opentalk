import {act, renderHook} from '@testing-library/react';

import {useWaitingRoomPlacement, useWidgetAnchor, waitingRoomPlacement, type WidgetAnchor} from './floating';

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
