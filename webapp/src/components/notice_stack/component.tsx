import type {CSSProperties} from 'react';
import {useCallback, useEffect, useLayoutEffect, useState} from 'react';
import ReactDOM from 'react-dom';
import {useSelector} from 'react-redux';

import './component.css';

import {noticeStackPlacement} from './placement';

import {useChannelColumn} from '../../hooks/use_channel_column';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {selectIsExpanded, selectSessionStatus} from '../../util/selectors';
import {EnableAudioPrompt} from '../audio_renderer/enable_audio_prompt';
import ChannelCallToast from '../channel_call_toast/component';
import {isChannelToastHosted} from '../channel_call_toast/slot';
import {useOverlayLayout} from '../incoming_call_modal/floating';
import {clearNoticeRectVars, publishNoticeRect} from '../incoming_call_modal/overlay_layout';
import NoticeBanner from '../notice_banner/component';
import ReconnectingBanner from '../reconnecting_banner/component';

function useViewportSize() {
    const [size, setSize] = useState(() => ({width: window.innerWidth, height: window.innerHeight}));
    useEffect(() => {
        const update = () => {
            const next = {width: window.innerWidth, height: window.innerHeight};
            setSize((current) => (current.width === next.width && current.height === next.height ? current : next));
        };
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, []);
    return size;
}

// Notices, the reconnect banner and the audio prompt share one compact column below the channel header;
// the channel toast only falls back into it when Mattermost lacks the post-list toast slot.
const NoticeStack: React.FC = () => {
    const root = useOverlayRoot();
    const column = useChannelColumn();
    const viewport = useViewportSize();
    const status = useSelector(selectSessionStatus);
    const expanded = useSelector(selectIsExpanded);
    const toastHosted = isChannelToastHosted();
    const withWidget = status !== 'idle' && !expanded;
    const {anchor: widget, toast} = useOverlayLayout(withWidget);
    const placement = noticeStackPlacement({
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        column,
        widget: withWidget ? widget : null,
        toastVisible: toast !== null,
    });
    const positionStyle: CSSProperties = {top: placement.top, bottom: placement.bottom};
    if (placement.mode === 'above' && !column) {
        positionStyle.left = 0;
        positionStyle.right = 0;
    } else {
        positionStyle.left = placement.left;
        positionStyle.width = placement.width;
    }

    const [contentHeight, setContentHeight] = useState(0);
    const stackRef = useCallback((stack: HTMLDivElement | null) => {
        if (!stack) {
            return undefined;
        }
        let observer: ResizeObserver | undefined;
        const children = new Set<Element>();
        const observeChildren = () => {
            if (!observer) {
                return;
            }
            const next = new Set(Array.from(stack.children));
            for (const child of next) {
                if (!children.has(child)) {
                    observer.observe(child);
                    children.add(child);
                }
            }
            for (const child of Array.from(children)) {
                if (!next.has(child)) {
                    observer.unobserve(child);
                    children.delete(child);
                }
            }
        };
        const measure = () => {
            const top = stack.getBoundingClientRect().top;
            let bottom = top;
            for (const child of Array.from(stack.children)) {
                const rect = child.getBoundingClientRect();
                if (rect.height > 0) {
                    bottom = Math.max(bottom, rect.bottom + stack.scrollTop);
                }
            }
            const height = Math.max(0, bottom - top);
            setContentHeight((prev) => (prev === height ? prev : height));
        };
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(measure);
        }
        observeChildren();
        measure();
        const mutations = new MutationObserver(() => {
            observeChildren();
            measure();
        });
        mutations.observe(stack, {childList: true, subtree: true});
        window.addEventListener('resize', measure);
        return () => {
            observer?.disconnect();
            mutations.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, []);

    useLayoutEffect(() => {
        const root = document.documentElement.style;
        const bandHeight = Math.max(0, viewport.height - placement.top - placement.bottom);
        const height = Math.min(contentHeight, bandHeight);
        if (height <= 0) {
            clearNoticeRectVars(root);
            return;
        }
        publishNoticeRect(root, {
            left: placement.left,
            right: placement.left + placement.width,
            top: placement.top,
            bottom: placement.top + height,
        });
    }, [viewport.height, placement.top, placement.bottom, placement.left, placement.width, contentHeight]);

    useEffect(() => () => clearNoticeRectVars(document.documentElement.style), []);

    return ReactDOM.createPortal(
        <div
            ref={stackRef}
            data-testid='opentalk-notice-stack'
            data-host={column?.host ?? 'window'}
            className='ot-notice-stack ot-surface ot-z-widget'
            style={positionStyle}
        >
            <ReconnectingBanner/>
            {/* Action first: a height-capped column clips the bottom of the stack. */}
            <EnableAudioPrompt/>
            <NoticeBanner/>
            {!toastHosted && <ChannelCallToast inline={true}/>}
        </div>,
        root,
    );
};

export default NoticeStack;
