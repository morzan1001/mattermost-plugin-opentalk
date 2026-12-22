import {useEffect, useState} from 'react';

// Default corner of the call widget (Q-03 B): the channel column's bottom-left, above the composer.
export const FLOATING_MARGIN = 16;
export const WIDGET_CORNER_BOTTOM = 120;
export const WIDGET_DEFAULT_WIDTH = 360;
export const WIDGET_DEFAULT_HEIGHT = 160;
export const FLOATING_GAP = 8;

const FLOATING_VIEWPORT_MARGIN = 16;
const FLOATING_HEADER_CLEARANCE = 88;
const WAITING_PANEL_WIDTH = 320;
const WAITING_PANEL_MIN_SIDE_WIDTH = 180;

function measureColumn(): {left: number; right: number} {
    const column = document.getElementById('channel_view');
    const rect = column?.getBoundingClientRect();
    if (rect && rect.width > 0) {
        return {left: rect.left, right: rect.right};
    }
    return {left: 0, right: window.innerWidth};
}

function measureColumnLeft(): number {
    return measureColumn().left;
}

// Floating surfaces stack above the widget's default corner; outside a channel they keep the viewport margin.
export function useFloatingLeft(): number {
    const [left, setLeft] = useState(() => measureColumnLeft() + FLOATING_MARGIN);
    useEffect(() => {
        const update = () => setLeft(measureColumnLeft() + FLOATING_MARGIN);
        update();
        const column = document.getElementById('channel_view');
        let observer: ResizeObserver | null = null;
        if (column) {
            observer = new ResizeObserver(update);
            observer.observe(column);
        }
        window.addEventListener('resize', update);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', update);
        };
    }, []);
    return left;
}

export interface WaitingRoomPlacement {
    left: number;
    bottom: number;
    width: number;
    maxHeight: number;
}

// Sits to the right of the widget's default width, or above it when the channel column is too narrow for that.
export function waitingRoomPlacement(viewportWidth: number, viewportHeight: number, columnLeft: number, columnRight = viewportWidth): WaitingRoomPlacement {
    const cornerLeft = columnLeft + FLOATING_MARGIN;
    const rightEdge = Math.min(columnRight, viewportWidth) - FLOATING_VIEWPORT_MARGIN;
    const sideLeft = cornerLeft + WIDGET_DEFAULT_WIDTH + FLOATING_GAP;
    const sideWidth = Math.min(WAITING_PANEL_WIDTH, rightEdge - sideLeft);
    if (sideWidth >= WAITING_PANEL_MIN_SIDE_WIDTH) {
        return {
            left: sideLeft,
            bottom: WIDGET_CORNER_BOTTOM,
            width: sideWidth,
            maxHeight: viewportHeight - WIDGET_CORNER_BOTTOM - FLOATING_VIEWPORT_MARGIN,
        };
    }
    const bottom = WIDGET_CORNER_BOTTOM + WIDGET_DEFAULT_HEIGHT + FLOATING_GAP;
    return {
        left: cornerLeft,
        bottom,
        width: Math.max(0, Math.min(WAITING_PANEL_WIDTH, rightEdge - cornerLeft)),
        maxHeight: Math.max(0, viewportHeight - bottom - FLOATING_HEADER_CLEARANCE),
    };
}

export function useWaitingRoomPlacement(): WaitingRoomPlacement {
    const compute = () => {
        const column = measureColumn();
        return waitingRoomPlacement(window.innerWidth, window.innerHeight, column.left, column.right);
    };
    const [placement, setPlacement] = useState(compute);
    useEffect(() => {
        const update = () => setPlacement(compute());
        update();
        const column = document.getElementById('channel_view');
        let observer: ResizeObserver | null = null;
        if (column) {
            observer = new ResizeObserver(update);
            observer.observe(column);
        }
        window.addEventListener('resize', update);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', update);
        };

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return placement;
}
