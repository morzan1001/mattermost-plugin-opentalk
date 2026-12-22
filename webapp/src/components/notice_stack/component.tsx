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

function useChannelColumn(): ColumnSpan | null {
    const [span, setSpan] = useState<ColumnSpan | null>(null);

    useEffect(() => {
        let observer: ResizeObserver | undefined;
        let retry: number | undefined;
        let observedView: Element | null = null;
        let observedRhs: Element | null = null;
        const update = () => {
            const next = measureChannelColumn();
            setSpan((cur) => (cur?.left === next?.left && cur?.width === next?.width ? cur : next));
            const view = document.getElementById('channel_view');
            if (!view) {
                // The channel view mounts after the plugin root and is absent on admin routes.
                retry = window.setTimeout(update, 1000);
                return;
            }
            const rhs = document.getElementById('sidebar-right');
            if (view !== observedView || rhs !== observedRhs) {
                observer?.disconnect();
                observer = new ResizeObserver(update);
                observer.observe(view);
                if (rhs) {
                    observer.observe(rhs);
                }
                observedView = view;
                observedRhs = rhs;
            }
        };
        update();
        window.addEventListener('resize', update);
        return () => {
            window.clearTimeout(retry);
            observer?.disconnect();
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
