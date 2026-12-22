import type {CSSProperties} from 'react';
import {useEffect, useState} from 'react';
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
import {useWidgetAnchor} from '../incoming_call_modal/floating';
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
    const widget = useWidgetAnchor(withWidget);
    const placement = noticeStackPlacement({
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        column,
        widget: withWidget ? widget : null,
        toastHosted,
    });
    const positionStyle: CSSProperties = {top: placement.top, bottom: placement.bottom};
    if (placement.mode === 'above' && !column) {
        positionStyle.left = 0;
        positionStyle.right = 0;
    } else {
        positionStyle.left = placement.left;
        positionStyle.width = placement.width;
    }

    return ReactDOM.createPortal(
        <div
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
