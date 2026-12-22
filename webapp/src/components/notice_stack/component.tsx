import type React from 'react';
import ReactDOM from 'react-dom';

import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {EnableAudioPrompt} from '../audio_renderer/enable_audio_prompt';
import ChannelCallToast from '../channel_call_toast/component';
import NoticeBanner from '../notice_banner/component';

const stackStyle: React.CSSProperties = {
    position: 'fixed',
    top: 60,
    left: '50%',
    transform: 'translateX(-50%)',
    maxWidth: '90vw',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 8,

    // The column spans its widest item; only the items themselves take clicks.
    pointerEvents: 'none',
};

// Notices, the audio prompt and the channel toast share one slot below the
// global header, so they stack instead of covering each other.
const NoticeStack: React.FC = () => {
    const root = useOverlayRoot();

    return ReactDOM.createPortal(
        <div
            data-testid='opentalk-notice-stack'
            className='ot-z-widget'
            style={stackStyle}
        >
            <NoticeBanner/>
            <EnableAudioPrompt/>
            <ChannelCallToast/>
        </div>,
        root,
    );
};

export default NoticeStack;
