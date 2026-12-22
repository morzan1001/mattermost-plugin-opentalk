import type {CSSProperties} from 'react';
import {useEffect, useState} from 'react';
import ReactDOM from 'react-dom';

import './component.css';

import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {EnableAudioPrompt} from '../audio_renderer/enable_audio_prompt';
import ChannelCallToast from '../channel_call_toast/component';
import {isChannelToastHosted} from '../channel_call_toast/slot';
import NoticeBanner from '../notice_banner/component';

interface ColumnSpan {
    left: number;
    width: number;
}

// The column portals to the body, so it measures the channel column to stay below its header and clear of the RHS.
function measureChannelColumn(): ColumnSpan | null {
    const view = document.getElementById('channel_view')?.getBoundingClientRect();
    if (!view || view.width <= 0) {
        return null;
    }
    let right = view.right;
    const rhs = document.getElementById('sidebar-right')?.getBoundingClientRect();

    // An open RHS either takes its own grid column or lays over the right edge of the channel view.
    if (rhs && rhs.width > 0 && rhs.left > view.left && rhs.left < right) {
        right = rhs.left;
    }
    return {left: view.left, width: right - view.left};
}

const COLUMN_SELECTOR = '#channel_view, #sidebar-right';

function isColumnNode(node: Node): boolean {
    if (node.nodeType !== Node.ELEMENT_NODE) {
        return false;
    }
    const el = node as Element;
    return el.matches(COLUMN_SELECTOR) || el.querySelector(COLUMN_SELECTOR) !== null;
}

function useChannelColumn(): ColumnSpan | null {
    const [span, setSpan] = useState<ColumnSpan | null>(null);

    useEffect(() => {
        let resizeObserver: ResizeObserver | undefined;
        let observedView: Element | null = null;
        let observedRhs: Element | null = null;
        const update = () => {
            const next = measureChannelColumn();
            setSpan((cur) => (cur?.left === next?.left && cur?.width === next?.width ? cur : next));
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

    return span;
}

// Notices and the audio prompt share one compact column below the channel header; the channel toast
// only falls back into it when Mattermost lacks the post-list toast slot.
const NoticeStack: React.FC = () => {
    const root = useOverlayRoot();
    const column = useChannelColumn();
    const positionStyle: CSSProperties = column ? {left: column.left, width: column.width} : {left: 0, right: 0};

    return ReactDOM.createPortal(
        <div
            data-testid='opentalk-notice-stack'
            className='ot-notice-stack ot-surface ot-z-widget'
            style={positionStyle}
        >
            <NoticeBanner/>
            <EnableAudioPrompt/>
            {!isChannelToastHosted() && <ChannelCallToast inline={true}/>}
        </div>,
        root,
    );
};

export default NoticeStack;
