import type {CSSProperties} from 'react';
import ReactDOM from 'react-dom';
import {useSelector} from 'react-redux';

import './component.css';

import {useChannelColumn} from '../../hooks/use_channel_column';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {selectIsExpanded, selectSessionStatus} from '../../util/selectors';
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
    const status = useSelector(selectSessionStatus);
    const expanded = useSelector(selectIsExpanded);
    const toastHosted = isChannelToastHosted();
    const withWidget = status !== 'idle' && !expanded;
    const positionStyle: CSSProperties = column ? {left: column.left, width: column.width} : {left: 0, right: 0};

    const classes = ['ot-notice-stack', 'ot-surface', 'ot-z-widget'];
    if (toastHosted) {
        classes.push('ot-notice-stack--toast-hosted');
    }
    if (withWidget) {
        classes.push('ot-notice-stack--with-widget');
    }

    return ReactDOM.createPortal(
        <div
            data-testid='opentalk-notice-stack'
            data-host={column?.host ?? 'window'}
            className={classes.join(' ')}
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
