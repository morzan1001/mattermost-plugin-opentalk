import type {ReactElement} from 'react';
import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {useDispatch, useSelector, useStore} from 'react-redux';

import './component.css';

import type {GlobalState} from '@mattermost/types/store';

import {startConferenceConnection, switchConference} from '../../conference/controller';
import {useChannelColumn} from '../../hooks/use_channel_column';
import {activeMeetingDismissed, type ActiveMeeting} from '../../store/slice_active_meetings';
import {KICKED_TOAST_SUPPRESS_MS} from '../../store/slice_session';
import {useT, type Translatable} from '../../util/i18n';
import {isPopoutWindow} from '../../util/popouts';
import {
    selectActiveMeetingsByChannelID,
    selectChannelID,
    selectCurrentChannelId,
    selectCurrentChannelType,
    selectCurrentDisplayName,
    selectIsExpanded,
    selectKickedFromRoom,
    selectReconnect,
    selectRingPromptShown,
    selectSessionStatus,
} from '../../util/selectors';
import {callEntryBlockText} from '../channel_header_button/action';
import {clearToastRectVars, publishToastRect, type OverlayRect} from '../incoming_call_modal/overlay_layout';
import {Icon} from '../ui/icon';
import {announce} from '../ui/live_region';
import {Tooltip} from '../ui/tooltip';

function ChannelCallToast({inline = false}: {inline?: boolean}): ReactElement | null {
    const dispatch = useDispatch();
    const store = useStore();
    const t = useT();
    const column = useChannelColumn();

    const currentChannelID = useSelector(selectCurrentChannelId);
    const channelType = useSelector(selectCurrentChannelType);
    const activeMeetings = useSelector(selectActiveMeetingsByChannelID);
    const meeting: ActiveMeeting | null = currentChannelID ? (activeMeetings[currentChannelID] ?? null) : null;

    const sessionStatus = useSelector(selectSessionStatus);
    const sessionChannelID = useSelector(selectChannelID);
    const expanded = useSelector(selectIsExpanded);
    const reconnecting = useSelector((state: GlobalState) => selectReconnect(state).active);
    const ringPromptShown = useSelector(selectRingPromptShown);
    const kicked = useSelector((state: GlobalState) => (meeting ? selectKickedFromRoom(state, meeting.channelID, meeting.roomID) : null));

    // A second click while the first join runs would tear that join down again.
    const [joining, setJoining] = useState(false);
    const [now, setNow] = useState(() => Date.now());
    const kickedUntil = kicked ? kicked.at + KICKED_TOAST_SUPPRESS_MS : 0;
    const kickedHidden = kickedUntil > now;

    useEffect(() => {
        if (kickedUntil === 0) {
            return undefined;
        }
        const remaining = kickedUntil - Date.now();
        if (remaining <= 0) {
            if (kickedUntil > now) {
                const id = window.setTimeout(() => setNow(Date.now()), 0);
                return () => window.clearTimeout(id);
            }
            return undefined;
        }
        const id = window.setTimeout(() => setNow(Date.now()), remaining);
        return () => window.clearTimeout(id);
    }, [kickedUntil, now]);

    // Don't show the toast for DMs/GMs — incoming_call modal handles those.
    const hidden = !meeting ||
        meeting.dismissed ||
        (expanded && sessionStatus === 'connected') ||
        reconnecting ||
        ringPromptShown ||
        channelType === 'D' ||
        channelType === 'G' ||
        (sessionStatus !== 'idle' && sessionChannelID === currentChannelID) ||
        kickedHidden;

    const prefixText = t({de: 'OpenTalk-Anruf läuft · gestartet von', en: 'OpenTalk call running · started by'});
    const waitingRoomText = t({de: 'Warteraum', en: 'Waiting room'});
    const inWaitingRoom = kickedUntil > 0;
    let announcement: string | null = null;
    if (!hidden && meeting) {
        announcement = `${prefixText} ${meeting.hostName}${inWaitingRoom ? ` · ${waitingRoomText}` : ''}`;
    }

    useEffect(() => {
        if (announcement) {
            announce(announcement);
        }
    }, [announcement]);

    const toastRef = useRef<HTMLDivElement | null>(null);
    const publishedRef = useRef<OverlayRect | null>(null);

    // The hosted toast renders outside the notice column, so overlays need its live box to stay clear of it.
    useLayoutEffect(() => {
        if (inline) {
            return;
        }
        const rect = toastRef.current?.getBoundingClientRect() ?? null;
        const next = rect && rect.width > 0 && rect.height > 0 ? {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
        } : null;
        const prev = publishedRef.current;
        if (!prev && !next) {
            return;
        }
        if (prev && next && prev.left === next.left && prev.right === next.right && prev.top === next.top && prev.bottom === next.bottom) {
            return;
        }
        publishedRef.current = next;
        publishToastRect(document.documentElement.style, next);
    });

    useEffect(() => () => clearToastRectVars(document.documentElement.style), []);

    if (hidden || !meeting) {
        return null;
    }

    // In a call in another channel, joining here means leaving that one; the button says so.
    const switching = sessionStatus !== 'idle';
    const popout = isPopoutWindow();
    const hostedStyle = !inline && column ? {maxWidth: Math.max(0, column.width - 30)} : undefined;

    const onJoin = () => {
        if (joining || popout) {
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

    let joinTooltip: Translatable | undefined;
    if (popout) {
        joinTooltip = callEntryBlockText('popout');
    } else if (switching) {
        joinTooltip = {de: 'Aktuellen Anruf verlassen und diesem beitreten', en: 'Leave the current call and join this one'};
    } else if (inWaitingRoom) {
        joinTooltip = {de: 'Du kommst in den Warteraum, bis dich eine Moderation einlässt', en: 'You will wait in the waiting room until a moderator lets you in'};
    }

    const joinButton = (
        <button
            type='button'
            className={popout ? 'btn btn-primary btn-xs ot-channel-toast__join--blocked' : 'btn btn-primary btn-xs'}
            onClick={onJoin}
            disabled={joining}
            aria-disabled={popout ? true : undefined}
        >
            {switching ? t({de: 'Wechseln', en: 'Switch'}) : t({de: 'Beitreten', en: 'Join'})}
        </button>
    );

    return (
        <div
            ref={inline ? undefined : toastRef}
            data-testid='channel-call-toast'
            className={inline ? 'ot-channel-toast ot-channel-toast--inline ot-surface' : 'ot-channel-toast ot-surface'}
            style={hostedStyle}
        >
            <Icon
                name='phone-in-talk'
                size={12}
                className='ot-channel-toast__icon'
            />
            <span className='ot-channel-toast__message'>
                <span className='ot-channel-toast__prefix'>{prefixText}</span>
                {' '}
                <span className='ot-channel-toast__host'>{meeting.hostName}</span>
                {inWaitingRoom && (
                    <span className='ot-channel-toast__note'>{` · ${waitingRoomText}`}</span>
                )}
            </span>
            {joinTooltip ? <Tooltip title={t(joinTooltip)}>{joinButton}</Tooltip> : joinButton}
            <Tooltip title={t({de: 'Verwerfen', en: 'Dismiss'})}>
                <button
                    type='button'
                    className='btn btn-icon btn-xs'
                    onClick={onDismiss}
                    aria-label={t({de: 'Verwerfen', en: 'Dismiss'})}
                >
                    <Icon
                        name='close'
                        size={12}
                    />
                </button>
            </Tooltip>
        </div>
    );
}

export default ChannelCallToast;
