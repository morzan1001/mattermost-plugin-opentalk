import type {CSSProperties} from 'react';
import ReactDOM from 'react-dom';

import './component.css';

import {useChannelColumn} from '../../hooks/use_channel_column';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {EnableAudioPrompt} from '../audio_renderer/enable_audio_prompt';
import ChannelCallToast from '../channel_call_toast/component';
import {isChannelToastHosted} from '../channel_call_toast/slot';
import NoticeBanner from '../notice_banner/component';
import ReconnectingBanner from '../reconnecting_banner/component';

// Notices, the reconnect banner and the audio prompt share one compact column below the channel header;
// the channel toast only falls back into it when Mattermost lacks the post-list toast slot.
const NoticeStack: React.FC = () => {
    const root = useOverlayRoot();
    const column = useChannelColumn();
    const positionStyle: CSSProperties = column ? {left: column.left, width: column.width} : {left: 0, right: 0};
    const toastHosted = isChannelToastHosted();

    return ReactDOM.createPortal(
        <div
            data-testid='opentalk-notice-stack'
            data-host={column?.host ?? 'window'}
            className={toastHosted ? 'ot-notice-stack ot-notice-stack--toast-hosted ot-surface ot-z-widget' : 'ot-notice-stack ot-surface ot-z-widget'}
            style={positionStyle}
        >
            <ReconnectingBanner/>
            <NoticeBanner/>
            <EnableAudioPrompt/>
            {!toastHosted && <ChannelCallToast inline={true}/>}
        </div>,
        root,
    );
};

export default NoticeStack;
