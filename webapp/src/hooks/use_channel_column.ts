import {useEffect, useState} from 'react';

interface ChannelColumn {
    left: number;
    width: number;

    // 'rhs' when a full-width RHS covers the channel view instead of sitting beside it.
    host: 'channel' | 'rhs';
}

// An overlay RHS can leave only a sliver of the channel; the column stays readable by growing leftwards.
const MIN_COLUMN_WIDTH = 240;

// The column portals to the body, so it measures the channel column to stay below its header and clear of the RHS.
export function measureChannelColumn(): ChannelColumn | null {
    const view = document.getElementById('channel_view')?.getBoundingClientRect();
    if (!view || view.width <= 0) {
        return null;
    }
    const rhs = document.getElementById('sidebar-right')?.getBoundingClientRect();
    if (!rhs || rhs.width <= 0) {
        return {left: view.left, width: view.width, host: 'channel'};
    }

    // The mobile RHS covers the channel column from its left edge; the column moves into the RHS below its header.
    if (rhs.left <= view.left) {
        return {left: rhs.left, width: rhs.width, host: 'rhs'};
    }
    const right = rhs.left < view.right ? rhs.left : view.right;
    const width = right - view.left;
    if (width < MIN_COLUMN_WIDTH) {
        const left = Math.max(0, right - MIN_COLUMN_WIDTH);
        return {left, width: right - left, host: 'channel'};
    }
    return {left: view.left, width, host: 'channel'};
}

function sameColumn(a: ChannelColumn | null, b: ChannelColumn | null): boolean {
    if (a === null || b === null) {
        return a === b;
    }
    return a.left === b.left && a.width === b.width && a.host === b.host;
}

const COLUMN_SELECTOR = '#channel_view, #sidebar-right';

function isColumnNode(node: Node): boolean {
    if (node.nodeType !== Node.ELEMENT_NODE) {
        return false;
    }
    const el = node as Element;
    return el.matches(COLUMN_SELECTOR) || el.querySelector(COLUMN_SELECTOR) !== null;
}

export function useChannelColumn(): ChannelColumn | null {
    const [column, setColumn] = useState<ChannelColumn | null>(() => measureChannelColumn());

    useEffect(() => {
        let resizeObserver: ResizeObserver | undefined;
        let observedView: Element | null = null;
        let observedRhs: Element | null = null;
        const update = () => {
            const next = measureChannelColumn();
            setColumn((cur) => (sameColumn(cur, next) ? cur : next));
            const view = document.getElementById('channel_view');
            if (!view) {
                return;
            }
            const rhs = document.getElementById('sidebar-right');
            if (view !== observedView || rhs !== observedRhs) {
                resizeObserver?.disconnect();
                resizeObserver = new ResizeObserver(update);
                resizeObserver.observe(view);
                if (rhs) {
                    resizeObserver.observe(rhs);
                }
                observedView = view;
                observedRhs = rhs;
            }
        };

        // The column mounts after the body-level root, is absent on admin routes, gets replaced on team switches
        // and gains the RHS as a sibling or overlay.
        const mutationObserver = new MutationObserver((records) => {
            const columnChanged = records.some((record) =>
                Array.from(record.addedNodes).some(isColumnNode) ||
                Array.from(record.removedNodes).some(isColumnNode),
            );
            if (columnChanged) {
                update();
            }
        });
        mutationObserver.observe(document.body, {childList: true, subtree: true});
        update();
        window.addEventListener('resize', update);
        return () => {
            mutationObserver.disconnect();
            resizeObserver?.disconnect();
            window.removeEventListener('resize', update);
        };
    }, []);

    return column;
}
