import {useEffect, useState} from 'react';

const FLOATING_GAP = 8;

const FLOATING_MARGIN = 16;
const WIDGET_CORNER_BOTTOM = 120;
const WIDGET_DEFAULT_WIDTH = 360;
const WIDGET_DEFAULT_HEIGHT = 160;
const FLOATING_VIEWPORT_MARGIN = 16;
const FLOATING_HEADER_CLEARANCE = 88;
const RING_VIEWPORT_MARGIN = 8;

// Drag handle 24px plus the widget info/status row 52px.
export const WIDGET_HEADER_HEIGHT = 76;
const WAITING_PANEL_WIDTH = 320;
const WAITING_PANEL_MIN_SIDE_WIDTH = 180;

// Fits the count, one waiting row with its admit button and the wrapped admit-all footer.
const WAITING_PANEL_MIN_HEIGHT = 180;

const MOBILE_BREAKPOINT = 768;
const APP_BAR_WIDTH = 44;
const TEAM_SIDEBAR_WIDTH = 65;
const LHS_DEFAULT_WIDTH = 240;

function elementRect(selector: string): DOMRect | null {
    const el = document.querySelector(selector) as HTMLElement | null;
    if (!el) {
        return null;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0 ? rect : null;
}

// Same column span the call widget falls back to when #channel_view is not mounted.
function measureColumn(): {left: number; right: number} {
    const view = elementRect('#channel_view');
    if (view) {
        return {left: view.left, right: view.right};
    }
    const mobile = window.innerWidth <= MOBILE_BREAKPOINT;
    const left = mobile ? 0 : TEAM_SIDEBAR_WIDTH + LHS_DEFAULT_WIDTH;
    let right = window.innerWidth;
    if (!mobile) {
        const appBar = elementRect('.app-bar, #app-bar');
        right -= appBar ? appBar.width : APP_BAR_WIDTH;
        const rhs = elementRect('#sidebar-right');
        if (rhs && rhs.left >= left && rhs.left < right) {
            right = rhs.left;
        }
    }
    return {left, right: Math.max(left, right)};
}

export interface WidgetAnchor {
    left: number;
    bottom: number;
    width: number;
    height: number;
    gap: number;
}

// The call widget publishes its live box as --ot-widget-* custom properties on the root element.
function publishedAnchor(): WidgetAnchor | null {
    const style = document.documentElement.style;
    const read = (name: string): number | null => {
        const raw = style.getPropertyValue(name).trim();
        if (!raw.endsWith('px')) {
            return null;
        }
        const value = parseFloat(raw);
        return Number.isFinite(value) ? value : null;
    };
    const left = read('--ot-widget-left');
    const bottom = read('--ot-widget-bottom');
    const width = read('--ot-widget-width');
    const height = read('--ot-widget-height');
    if (left === null || bottom === null || width === null || height === null || width <= 0 || height <= 0) {
        return null;
    }
    return {
        left,
        bottom,
        width,
        height,
        gap: read('--ot-widget-gap') ?? FLOATING_GAP,
    };
}

function measureAnchor(column: {left: number; right: number}, usePublished: boolean): WidgetAnchor {
    const published = usePublished ? publishedAnchor() : null;
    if (published) {
        return published;
    }
    return {
        left: column.left + FLOATING_MARGIN,
        bottom: WIDGET_CORNER_BOTTOM,
        width: WIDGET_DEFAULT_WIDTH,
        height: WIDGET_DEFAULT_HEIGHT,
        gap: FLOATING_GAP,
    };
}

interface FloatingLayout {
    viewportWidth: number;
    viewportHeight: number;
    columnRight: number;
    anchor: WidgetAnchor;
}

function measureLayout(usePublished: boolean): FloatingLayout {
    const column = measureColumn();
    return {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        columnRight: column.right,
        anchor: measureAnchor(column, usePublished),
    };
}

function sameLayout(a: FloatingLayout, b: FloatingLayout): boolean {
    return a.viewportWidth === b.viewportWidth &&
        a.viewportHeight === b.viewportHeight &&
        a.columnRight === b.columnRight &&
        a.anchor.left === b.anchor.left &&
        a.anchor.bottom === b.anchor.bottom &&
        a.anchor.width === b.anchor.width &&
        a.anchor.height === b.anchor.height &&
        a.anchor.gap === b.anchor.gap;
}

function useFloatingLayout(usePublished: boolean): FloatingLayout {
    const [layout, setLayout] = useState(() => measureLayout(usePublished));
    useEffect(() => {
        const update = () => {
            const next = measureLayout(usePublished);
            setLayout((prev) => (sameLayout(prev, next) ? prev : next));
        };
        update();
        const column = document.getElementById('channel_view');
        let observer: ResizeObserver | null = null;
        if (column) {
            observer = new ResizeObserver(update);
            observer.observe(column);
        }
        const styleMutations = new MutationObserver(update);
        styleMutations.observe(document.documentElement, {attributes: true, attributeFilter: ['style']});
        window.addEventListener('resize', update);
        return () => {
            observer?.disconnect();
            styleMutations.disconnect();
            window.removeEventListener('resize', update);
        };
    }, [usePublished]);
    return layout;
}

export function useWidgetAnchor(usePublished: boolean): WidgetAnchor {
    return useFloatingLayout(usePublished).anchor;
}

interface WaitingRoomPlacement {
    left: number;
    bottom: number;
    width: number;
    maxHeight: number;
}

export function waitingRoomPlacement(viewportWidth: number, viewportHeight: number, columnRight: number, anchor: WidgetAnchor): WaitingRoomPlacement {
    const rightEdge = Math.min(columnRight, viewportWidth) - FLOATING_VIEWPORT_MARGIN;
    const width = Math.max(0, Math.min(WAITING_PANEL_WIDTH, rightEdge - anchor.left));
    const sideLeft = anchor.left + anchor.width + anchor.gap;
    const sideWidth = Math.min(WAITING_PANEL_WIDTH, rightEdge - sideLeft);
    const sideMaxHeight = Math.max(0, viewportHeight - anchor.bottom - FLOATING_HEADER_CLEARANCE);
    if (sideWidth >= WAITING_PANEL_MIN_SIDE_WIDTH && sideMaxHeight >= WAITING_PANEL_MIN_HEIGHT) {
        return {
            left: sideLeft,
            bottom: anchor.bottom,
            width: sideWidth,
            maxHeight: sideMaxHeight,
        };
    }
    const bottom = anchor.bottom + anchor.height + anchor.gap;
    const maxHeight = viewportHeight - bottom - FLOATING_HEADER_CLEARANCE;
    if (maxHeight >= WAITING_PANEL_MIN_HEIGHT) {
        return {
            left: anchor.left,
            bottom,
            width,
            maxHeight,
        };
    }

    // Too little room above the widget: cover it from below the header rather than collapse the panel.
    return {
        left: anchor.left,
        bottom: FLOATING_VIEWPORT_MARGIN,
        width,
        maxHeight: Math.max(0, viewportHeight - FLOATING_HEADER_CLEARANCE - FLOATING_VIEWPORT_MARGIN),
    };
}

export function useWaitingRoomPlacement(): WaitingRoomPlacement {
    const {viewportWidth, viewportHeight, columnRight, anchor} = useFloatingLayout(true);
    return waitingRoomPlacement(viewportWidth, viewportHeight, columnRight, anchor);
}

interface RingStackPlacement {
    bottom: number;
    maxHeight: number;
}

export function ringStackPlacement(variant: 'ring' | 'switch', viewportHeight: number, contentHeight: number, anchor: WidgetAnchor): RingStackPlacement {
    const maxHeight = Math.max(0, viewportHeight - FLOATING_HEADER_CLEARANCE - RING_VIEWPORT_MARGIN);
    if (variant === 'ring') {
        const height = Math.min(contentHeight, maxHeight);
        const clearsHeader = viewportHeight - anchor.bottom - height >= FLOATING_HEADER_CLEARANCE;
        return {
            bottom: clearsHeader ? anchor.bottom : Math.max(RING_VIEWPORT_MARGIN, viewportHeight - height - FLOATING_HEADER_CLEARANCE),
            maxHeight,
        };
    }

    const aboveBottom = anchor.bottom + anchor.height + anchor.gap;
    const aboveSpace = Math.max(0, viewportHeight - aboveBottom - FLOATING_HEADER_CLEARANCE);
    if (contentHeight <= aboveSpace) {
        return {bottom: aboveBottom, maxHeight};
    }

    // No room above the widget: cover its body rather than the header, keeping the drag handle and status row visible.
    const widgetTop = viewportHeight - anchor.bottom - anchor.height;
    const bodyTop = Math.max(FLOATING_HEADER_CLEARANCE, widgetTop + WIDGET_HEADER_HEIGHT);
    const bodySpace = Math.max(0, viewportHeight - bodyTop - RING_VIEWPORT_MARGIN);
    if (aboveSpace >= bodySpace) {
        return {bottom: aboveBottom, maxHeight: aboveSpace};
    }
    const height = Math.min(contentHeight, bodySpace);
    return {
        bottom: Math.max(RING_VIEWPORT_MARGIN, viewportHeight - bodyTop - height),
        maxHeight: bodySpace,
    };
}
