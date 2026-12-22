import {useEffect, useState} from 'react';

import {
    GAP,
    WIDGET_HEADER_HEIGHT,
    publishedNoticeRect,
    publishedToastRect,
    publishedWaitingRect,
    spansOverlap,
    type OverlayRect,
    type WidgetAnchor,
} from './overlay_layout';

const FLOATING_MARGIN = 16;
const WIDGET_CORNER_BOTTOM = 120;
const WIDGET_DEFAULT_WIDTH = 360;
const WIDGET_DEFAULT_HEIGHT = 160;
const FLOATING_VIEWPORT_MARGIN = 16;
const FLOATING_HEADER_CLEARANCE = 88;
const RING_VIEWPORT_MARGIN = 8;
const RING_STACK_WIDTH = 306;
const RING_STACK_MARGIN = 32;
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
        gap: read('--ot-widget-gap') ?? GAP,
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
        gap: GAP,
    };
}

interface FloatingLayout {
    viewportWidth: number;
    viewportHeight: number;
    columnRight: number;
    anchor: WidgetAnchor;
    notice: OverlayRect | null;
    waiting: OverlayRect | null;
    toast: OverlayRect | null;
}

function measureLayout(usePublished: boolean): FloatingLayout {
    const column = measureColumn();
    return {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        columnRight: column.right,
        anchor: measureAnchor(column, usePublished),
        notice: publishedNoticeRect(),
        waiting: publishedWaitingRect(),
        toast: publishedToastRect(),
    };
}

function sameRect(a: OverlayRect | null, b: OverlayRect | null): boolean {
    if (a === null || b === null) {
        return a === b;
    }
    return a.left === b.left && a.right === b.right && a.top === b.top && a.bottom === b.bottom;
}

function sameLayout(a: FloatingLayout, b: FloatingLayout): boolean {
    return a.viewportWidth === b.viewportWidth &&
        a.viewportHeight === b.viewportHeight &&
        a.columnRight === b.columnRight &&
        a.anchor.left === b.anchor.left &&
        a.anchor.bottom === b.anchor.bottom &&
        a.anchor.width === b.anchor.width &&
        a.anchor.height === b.anchor.height &&
        a.anchor.gap === b.anchor.gap &&
        sameRect(a.notice, b.notice) &&
        sameRect(a.waiting, b.waiting) &&
        sameRect(a.toast, b.toast);
}

export function useOverlayLayout(usePublished: boolean): FloatingLayout {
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
    return useOverlayLayout(usePublished).anchor;
}

function clearOfBlockersTop(
    defaultTop: number,
    bottomEdge: number,
    xLeft: number,
    xRight: number,
    blockers: OverlayRect[],
): number {
    let top = defaultTop;
    for (const blocker of blockers) {
        if (!spansOverlap(xLeft, xRight, blocker.left, blocker.right)) {
            continue;
        }
        if (blocker.top >= bottomEdge) {
            continue;
        }
        top = Math.max(top, blocker.bottom + GAP);
    }
    return top;
}

interface FreeGap {
    top: number;
    bottom: number;
}

function largestFreeGap(
    top: number,
    bottom: number,
    xLeft: number,
    xRight: number,
    blockers: OverlayRect[],
): FreeGap {
    const intervals = blockers.
        filter((blocker) => spansOverlap(xLeft, xRight, blocker.left, blocker.right)).
        map((blocker) => ({
            start: Math.max(top, blocker.top - GAP),
            end: Math.min(bottom, blocker.bottom + GAP),
        })).
        filter((interval) => interval.end > interval.start).
        sort((a, b) => a.start - b.start);
    let gap: FreeGap = {top, bottom: top};
    let cursor = top;
    for (const interval of intervals) {
        if (interval.start > cursor && interval.start - cursor > gap.bottom - gap.top) {
            gap = {top: cursor, bottom: interval.start};
        }
        cursor = Math.max(cursor, interval.end);
    }
    if (bottom > cursor && bottom - cursor > gap.bottom - gap.top) {
        gap = {top: cursor, bottom};
    }
    return gap;
}

interface WaitingRoomPlacement {
    left: number;
    bottom: number;
    width: number;
    maxHeight: number;
}

export function waitingRoomPlacement(
    viewportWidth: number,
    viewportHeight: number,
    columnRight: number,
    anchor: WidgetAnchor,
    notice: OverlayRect | null = null,
    toast: OverlayRect | null = null,
): WaitingRoomPlacement {
    const rightEdge = Math.min(columnRight, viewportWidth) - FLOATING_VIEWPORT_MARGIN;
    const width = Math.max(0, Math.min(WAITING_PANEL_WIDTH, rightEdge - anchor.left));
    const sideLeft = anchor.left + anchor.width + anchor.gap;
    const sideWidth = Math.min(WAITING_PANEL_WIDTH, rightEdge - sideLeft);
    const sideBottomEdge = viewportHeight - anchor.bottom;
    const blockers = [notice, toast].filter((rect): rect is OverlayRect => rect !== null);
    const sideTop = clearOfBlockersTop(FLOATING_HEADER_CLEARANCE, sideBottomEdge, sideLeft, sideLeft + Math.max(0, sideWidth), blockers);
    const sideMaxHeight = Math.max(0, sideBottomEdge - sideTop);
    if (sideWidth >= WAITING_PANEL_MIN_SIDE_WIDTH && sideMaxHeight >= WAITING_PANEL_MIN_HEIGHT) {
        return {
            left: sideLeft,
            bottom: anchor.bottom,
            width: sideWidth,
            maxHeight: sideMaxHeight,
        };
    }
    const bottom = anchor.bottom + anchor.height + anchor.gap;
    const aboveBottomEdge = viewportHeight - bottom;
    const aboveTop = clearOfBlockersTop(FLOATING_HEADER_CLEARANCE, aboveBottomEdge, anchor.left, anchor.left + width, blockers);
    const aboveMaxHeight = Math.max(0, aboveBottomEdge - aboveTop);
    if (aboveMaxHeight >= WAITING_PANEL_MIN_HEIGHT) {
        return {
            left: anchor.left,
            bottom,
            width,
            maxHeight: aboveMaxHeight,
        };
    }

    // Too little room above the widget: cover it from the largest band left free between the header and the blockers.
    const coverBottomEdge = viewportHeight - FLOATING_VIEWPORT_MARGIN;
    const gap = largestFreeGap(FLOATING_HEADER_CLEARANCE, coverBottomEdge, anchor.left, anchor.left + width, blockers);
    return {
        left: anchor.left,
        bottom: viewportHeight - gap.bottom,
        width,
        maxHeight: Math.max(0, gap.bottom - gap.top),
    };
}

export function useWaitingRoomPlacement(): WaitingRoomPlacement {
    const {viewportWidth, viewportHeight, columnRight, anchor, notice, toast} = useOverlayLayout(true);
    return waitingRoomPlacement(viewportWidth, viewportHeight, columnRight, anchor, notice, toast);
}

interface RingStackPlacement {
    bottom: number;
    maxHeight: number;
}

interface RingStackOptions {
    viewportWidth?: number;
    notice?: OverlayRect | null;
    waiting?: OverlayRect | null;
    toast?: OverlayRect | null;
}

export function ringStackPlacement(
    variant: 'ring' | 'switch',
    viewportHeight: number,
    contentHeight: number,
    anchor: WidgetAnchor,
    options: RingStackOptions = {},
): RingStackPlacement {
    const {viewportWidth, notice = null, waiting = null, toast = null} = options;
    const blockers = [notice, waiting, toast].filter((rect): rect is OverlayRect => rect !== null);
    const maxHeight = Math.max(0, viewportHeight - FLOATING_HEADER_CLEARANCE - RING_VIEWPORT_MARGIN);
    let stackWidth = RING_STACK_WIDTH;
    if (viewportWidth !== undefined) {
        stackWidth = Math.min(RING_STACK_WIDTH, Math.max(0, viewportWidth - RING_STACK_MARGIN));
    }
    const xLeft = anchor.left;
    const xRight = anchor.left + stackWidth;
    if (variant === 'ring') {
        const height = Math.min(contentHeight, maxHeight);
        let bottom = anchor.bottom;
        if (viewportHeight - bottom - height < FLOATING_HEADER_CLEARANCE) {
            bottom = Math.max(RING_VIEWPORT_MARGIN, viewportHeight - height - FLOATING_HEADER_CLEARANCE);
        }
        let cap = maxHeight;
        let belowTop = 0;
        let blocked = false;
        const cardTop = viewportHeight - bottom - height;
        const cardBottom = viewportHeight - bottom;
        for (const blocker of blockers) {
            if (!spansOverlap(xLeft, xRight, blocker.left, blocker.right)) {
                continue;
            }
            if (!spansOverlap(cardTop, cardBottom, blocker.top, blocker.bottom)) {
                continue;
            }
            blocked = true;
            belowTop = Math.max(belowTop, blocker.bottom + GAP);
        }
        if (blocked) {
            const available = Math.max(0, viewportHeight - RING_VIEWPORT_MARGIN - belowTop);
            const cappedHeight = Math.min(height, available);
            cap = Math.min(maxHeight, available);
            bottom = Math.max(RING_VIEWPORT_MARGIN, Math.min(bottom, viewportHeight - cappedHeight - belowTop));
        }
        return {bottom, maxHeight: cap};
    }

    const aboveBottom = anchor.bottom + anchor.height + anchor.gap;
    const aboveBottomEdge = viewportHeight - aboveBottom;
    const aboveTop = clearOfBlockersTop(FLOATING_HEADER_CLEARANCE, aboveBottomEdge, xLeft, xRight, blockers);
    const aboveSpace = Math.max(0, aboveBottomEdge - aboveTop);
    if (contentHeight <= aboveSpace) {
        return {
            bottom: aboveBottom,
            maxHeight: aboveTop > FLOATING_HEADER_CLEARANCE ? Math.min(maxHeight, aboveSpace) : maxHeight,
        };
    }

    // No room above the widget: cover its body rather than the header, keeping the drag handle and status row visible.
    const widgetTop = viewportHeight - anchor.bottom - anchor.height;
    const bodyTop = Math.max(FLOATING_HEADER_CLEARANCE, widgetTop + WIDGET_HEADER_HEIGHT);
    const bodyBottomEdge = viewportHeight - RING_VIEWPORT_MARGIN;
    const bodyBlockers = blockers.filter((blocker) => spansOverlap(bodyTop, bodyBottomEdge, blocker.top, blocker.bottom));
    const gap = largestFreeGap(bodyTop, bodyBottomEdge, xLeft, xRight, bodyBlockers);
    const bodySpace = Math.max(0, gap.bottom - gap.top);
    if (aboveSpace >= bodySpace) {
        return {bottom: aboveBottom, maxHeight: aboveSpace};
    }
    const height = Math.min(contentHeight, bodySpace);
    return {
        bottom: Math.max(RING_VIEWPORT_MARGIN, viewportHeight - gap.top - height),
        maxHeight: bodySpace,
    };
}
