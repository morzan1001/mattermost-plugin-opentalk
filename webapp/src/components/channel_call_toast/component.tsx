import type React from 'react';
import {useState} from 'react';
import {useDispatch, useSelector, useStore} from 'react-redux';

import {startConferenceConnection, switchConference} from '../../conference/controller';
import {activeMeetingDismissed, type ActiveMeeting} from '../../store/slice_active_meetings';
import {useT} from '../../util/i18n';
import {selectCurrentDisplayName, selectSessionStatus, selectCurrentChannelId, selectCurrentChannelType, selectActiveMeetingsByChannelID, selectChannelID, selectIsExpanded, selectReconnectAttempt, selectRingPromptShown} from '../../util/selectors';
import {Icon} from '../ui/icon';

const toastStyle: React.CSSProperties = {
    pointerEvents: 'auto',
    background: '#1c2230',
    color: 'white',
    padding: '8px 14px',
    borderRadius: 999,
    boxShadow: '0 8px 28px rgba(0,0,0,0.35)',
    fontFamily: 'Inter, system-ui, sans-serif',
    fontSize: 13,
    display: 'flex',
    alignItems: 'center',
    gap: 12,
};

const joinButtonStyle: React.CSSProperties = {
    background: '#00B59C',
    color: 'white',
    border: 'none',
    borderRadius: 999,
    padding: '6px 14px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
};

const dismissButtonStyle: React.CSSProperties = {
    background: 'transparent',
    color: 'rgba(255,255,255,0.6)',
    border: 'none',
    cursor: 'pointer',
    fontSize: 18,
    lineHeight: 1,
    padding: 0,
    width: 22,
    height: 22,
};

const ChannelCallToast: React.FC = () => {
    const dispatch = useDispatch();
    const store = useStore();
    const t = useT();

    const currentChannelID = useSelector(selectCurrentChannelId);
    const channelType = useSelector(selectCurrentChannelType);
    const activeMeetings = useSelector(selectActiveMeetingsByChannelID);
    const meeting: ActiveMeeting | null = currentChannelID ? (activeMeetings[currentChannelID] ?? null) : null;

    const sessionStatus = useSelector(selectSessionStatus);
    const sessionChannelID = useSelector(selectChannelID);
    const expanded = useSelector(selectIsExpanded);
    const reconnecting = useSelector(selectReconnectAttempt) > 0;
    const ringPromptShown = useSelector(selectRingPromptShown);

    // A second click while the first join runs would tear that join down again.
    const [joining, setJoining] = useState(false);

    // The expanded call view and the ring prompts cover the page; an offer for another
    // meeting does not go on top of them. Between rejoin attempts the session is idle,
    // but the call being restored must not show up as one to join.
    if (!meeting || meeting.dismissed || (expanded && sessionStatus === 'connected') || reconnecting || ringPromptShown) {
        return null;
    }

    // Don't show the toast for DMs/GMs — incoming_call modal handles those.
    if (channelType === 'D' || channelType === 'G') {
        return null;
    }

    const userIsInMeeting = sessionStatus !== 'idle' && sessionChannelID === currentChannelID;
    if (userIsInMeeting) {
        return null;
    }

    // In a call in another channel, joining here means leaving that one; the button says so.
    const switching = sessionStatus !== 'idle';

    const onJoin = () => {
        if (joining) {
            return;
        }
        setJoining(true);
        const displayName = selectCurrentDisplayName(store.getState());
        const join = switching ? switchConference(meeting.roomID, meeting.channelID, displayName, store) : startConferenceConnection(meeting.roomID, meeting.channelID, displayName, store);
        join.finally(() => setJoining(false));
    };

    const onDismiss = () => {
        dispatch(activeMeetingDismissed({channelID: meeting.channelID}));
    };

    return (
        <div
            data-testid='channel-call-toast'
            style={toastStyle}
        >
            <Icon
                name='phone-in-talk'
                size={16}
            />
            <span>{`${t({de: 'Meeting läuft · gestartet von', en: 'Meeting running · started by'})} ${meeting.hostName}`}</span>
            <button
                type='button'
                onClick={onJoin}
                disabled={joining}
                style={joinButtonStyle}
                title={switching ? t({de: 'Aktuelles Meeting verlassen und diesem beitreten', en: 'Leave the current meeting and join this one'}) : undefined}
            >
                {switching ? t({de: 'Wechseln', en: 'Switch'}) : t({de: 'Beitreten', en: 'Join'})}
            </button>
            <button
                type='button'
                onClick={onDismiss}
                style={dismissButtonStyle}
                title={t({de: 'Hinweis ausblenden', en: 'Dismiss notification'})}
                aria-label={t({de: 'Hinweis ausblenden', en: 'Dismiss notification'})}
            >
                <Icon
                    name='close'
                    size={16}
                />
            </button>
        </div>
    );
};

export default ChannelCallToast;
