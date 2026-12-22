import type React from 'react';
import {useCallback, useEffect, useLayoutEffect, useMemo, useState} from 'react';
import {flushSync} from 'react-dom';
import {useSelector, useDispatch} from 'react-redux';

import './component.css';

import {SelfPreview} from './self_preview';
import {TileStrip} from './tile_strip';

import {leaveActiveConference, endActiveMeeting} from '../../conference/controller';
import {WIDGET_COMPACT_BELOW, WIDGET_DEFAULT_WIDTH, WIDGET_GAP, maxWidgetWidth, useDraggable} from '../../hooks/use_draggable';
import {useMeetingDuration} from '../../hooks/use_meeting_duration';
import {useResizable} from '../../hooks/use_resizable';
import {setMinimized} from '../../store/slice_session';
import {useT} from '../../util/i18n';
import {
    selectIsOutgoingCallRinging,
    selectIsRoomOwner,
    selectIsMinimized,
    selectLocalParticipantId,
    selectOutgoingCallRecipientNames,
    selectParticipantOrder,
    selectReconnect,
    selectSession,
    selectSessionChannelDisplayName,
    selectSessionChannelType,
} from '../../util/selectors';
import {ControlsBar} from '../controls_bar/component';
import {LeaveCallModal} from '../leave_call_modal';
import {Icon} from '../ui/icon';
import {announce} from '../ui/live_region';
import {Tooltip} from '../ui/tooltip';

const WIDGET_POSITION_KEY = 'opentalk:widget-position:v3';
const WIDGET_SIZE_KEY = 'opentalk:widget-size:v10';

const WIDGET_CSS_VARS = [
    '--ot-widget-left',
    '--ot-widget-bottom',
    '--ot-widget-width',
    '--ot-widget-height',
    '--ot-widget-top',
    '--ot-widget-gap',
];

const MeetingMiniBar: React.FC = () => {
    const dispatch = useDispatch();
    const t = useT();
    const session = useSelector(selectSession);
    const isRoomOwner = useSelector(selectIsRoomOwner);
    const isMinimized = useSelector(selectIsMinimized);
    const channelType = useSelector(selectSessionChannelType);
    const channelName = useSelector(selectSessionChannelDisplayName);
    const isDM = channelType === 'D' || channelType === 'G';
    const ringing = useSelector(selectIsOutgoingCallRinging);
    const recipientText = useSelector((state) => selectOutgoingCallRecipientNames(state).join(', '));
    const reconnectAttempt = useSelector((state) => selectReconnect(state).attempt);
    const reconnectMax = useSelector((state) => selectReconnect(state).maxAttempts);
    const [showLeavePrompt, setShowLeavePrompt] = useState(false);

    const drag = useDraggable({storageKey: WIDGET_POSITION_KEY});

    // react-hooks/refs rejects reading the ref off the hook result inside JSX.
    const {nodeRef} = drag;

    const localId = useSelector(selectLocalParticipantId);
    const order = useSelector(selectParticipantOrder);
    const remoteCount = useMemo(
        () => (localId ? order.filter((id) => id !== localId).length : order.length),
        [order, localId],
    );

    // The minimum width is the control row's natural scrollWidth, measured after
    // layout. Anything smaller squishes buttons; anything larger leaves an empty stripe.
    const [measuredMinWidths, setMeasuredMinWidths] = useState({compact: 0, nonCompact: 0});

    const rowRef = useCallback((row: HTMLDivElement | null) => {
        if (!row) {
            return undefined;
        }
        const measure = () => {
            if (row.scrollWidth <= 0) {
                return;
            }
            const layout = row.querySelector('.ot-controls-bar--compact') ? 'compact' : 'nonCompact';
            setMeasuredMinWidths((prev) => (prev[layout] === row.scrollWidth ? prev : {...prev, [layout]: row.scrollWidth}));
        };

        // Measure during commit so the first paint already has the final width.
        measure();

        // Observer callbacks run between layout and paint; a plain state update would
        // land a frame later and clip the controls that just appeared at the old width.
        const observer = new ResizeObserver(() => flushSync(measure));
        observer.observe(row);
        return () => observer.disconnect();
    }, []);

    const resize = useResizable({
        storageKey: WIDGET_SIZE_KEY,
        defaultWidth: WIDGET_DEFAULT_WIDTH,
        minWidth: (width) => (width < WIDGET_COMPACT_BELOW ? measuredMinWidths.compact : measuredMinWidths.nonCompact),
        maxWidth: maxWidgetWidth,
    });
    const compact = resize.width < WIDGET_COMPACT_BELOW;
    const measuredMinWidth = compact ? measuredMinWidths.compact : measuredMinWidths.nonCompact;
    const duration = useMeetingDuration(session.joinedAt);

    const participantsLabel = `${session.participantCount} ${t({de: 'Teilnehmer', en: session.participantCount === 1 ? 'participant' : 'participants'})}`;
    const connectingText = t({de: 'Verbinde mit OpenTalk-Anruf…', en: 'Connecting to OpenTalk call…'});
    const waitingText = t({de: 'Warte darauf, dass ein Moderator dich einlässt…', en: 'Waiting for a moderator to let you in…'});
    const callingText = recipientText ? t({de: `Ruft ${recipientText} an…`, en: `Calling ${recipientText}…`}) : t({de: 'Ruft an…', en: 'Calling…'});
    const reconnectNumber = Math.max(1, reconnectAttempt);
    const reconnectText = t({
        de: `Verbindung wird wiederhergestellt (${reconnectNumber}/${reconnectMax})…`,
        en: `Reconnecting (${reconnectNumber}/${reconnectMax})…`,
    });
    const callTitle = channelName || t({de: 'OpenTalk-Anruf', en: 'OpenTalk call'});
    const moveLabel = t({de: 'Anruf-Widget verschieben', en: 'Move call widget'});
    const moveHint = t({de: 'Pfeiltasten verschieben, Home setzt die Position zurück', en: 'Arrow keys move, Home resets the position'});
    const leaveCallText = t({de: 'Anruf verlassen', en: 'Leave call'});
    const restoreAction = t({de: 'OpenTalk-Anruf wiederherstellen', en: 'Restore OpenTalk call'});
    const restoreLabel = `${restoreAction}, ${participantsLabel}`;

    let announcement = '';
    if (session.status === 'connecting') {
        announcement = connectingText;
    } else if (session.status === 'waiting') {
        announcement = waitingText;
    } else if (session.status === 'reconnecting') {
        announcement = reconnectText;
    } else if (session.status === 'connected' && ringing) {
        announcement = callingText;
    }
    useEffect(() => {
        if (announcement) {
            announce(announcement);
        }
    }, [announcement]);

    const widgetShown = session.status !== 'idle' && !session.expanded;

    // This root component never unmounts, so an open leave prompt must not
    // survive the widget disappearing (ended from outside) or minimizing.
    useEffect(() => {
        if (!widgetShown || isMinimized) {
            return undefined;
        }
        return () => setShowLeavePrompt(false);
    }, [widgetShown, isMinimized]);

    // Publish the widget corner so stacked panels (waiting room) can anchor to it.
    // No dependency array: the measured height changes with tiles, width and status rows.
    useLayoutEffect(() => {
        if (!widgetShown) {
            return;
        }
        const root = document.documentElement;
        const stored = drag.style;
        const left = typeof stored.left === 'number' ? stored.left : 0;
        const bottom = typeof stored.bottom === 'number' ? stored.bottom : 0;
        const rect = nodeRef.current?.getBoundingClientRect();
        root.style.setProperty('--ot-widget-left', `${left}px`);
        root.style.setProperty('--ot-widget-bottom', `${bottom}px`);
        root.style.setProperty('--ot-widget-width', `${resize.width}px`);
        root.style.setProperty('--ot-widget-height', `${rect?.height ?? 0}px`);
        root.style.setProperty('--ot-widget-top', `${rect?.top ?? 0}px`);
        root.style.setProperty('--ot-widget-gap', `${WIDGET_GAP}px`);
    });

    useEffect(() => {
        return () => {
            const root = document.documentElement;
            for (const name of WIDGET_CSS_VARS) {
                root.style.removeProperty(name);
            }
        };
    }, []);

    if (!widgetShown) {
        return null;
    }

    const onLeaveClick = () => {
        // Only the room owner can end for everyone; the server end-endpoint
        // authorizes the meeting creator, not mid-call moderators. DM owners end
        // outright -- "leave just for me" would strand an empty room in KV until
        // the reaper, blocking re-rings.
        if (isRoomOwner && isDM) {
            endActiveMeeting();
        } else if (isRoomOwner) {
            setShowLeavePrompt(true);
        } else {
            leaveActiveConference();
        }
    };

    if (session.status === 'connected' && isMinimized) {
        return (
            <div
                ref={nodeRef}
                data-testid='mini-bar-restore-container'
                className='opentalk-mini-restore ot-surface ot-z-widget'
                style={drag.style}
            >
                <Tooltip
                    title={moveLabel}
                    hint={moveHint}
                >
                    <button
                        type='button'
                        data-testid='mini-bar-restore-drag'
                        className='ot-mini-restore__drag'
                        {...drag.handleProps}
                        aria-label={moveLabel}
                    >
                        <Icon
                            name='dots-horizontal'
                            size={16}
                        />
                    </button>
                </Tooltip>
                <button
                    type='button'
                    data-testid='mini-bar-restore'
                    className='ot-mini-restore__button'
                    onClick={() => dispatch(setMinimized(false))}
                    aria-label={restoreLabel}
                >
                    <Icon
                        name='phone-in-talk'
                        size={16}
                    />
                    <span className='ot-mini-restore__label'>{restoreAction}</span>
                </button>
            </div>
        );
    }

    const widgetClasses = ['opentalk-mini-bar', 'ot-surface', 'ot-z-widget'];
    if (drag.isDragging) {
        widgetClasses.push('opentalk-mini-bar--dragging');
    }

    const title = ringing ? callingText : participantsLabel;

    return (
        <>
            <div
                ref={nodeRef}
                role='region'
                aria-label={t({de: 'OpenTalk-Anruf', en: 'OpenTalk call'})}
                className={widgetClasses.join(' ')}
                style={{...drag.style, width: resize.width}}
            >
                <Tooltip
                    title={moveLabel}
                    hint={moveHint}
                >
                    <button
                        type='button'
                        data-testid='mini-bar-drag-handle'
                        className='ot-mini-bar__drag-handle'
                        {...drag.handleProps}
                        aria-label={moveLabel}
                    >
                        <span
                            className='ot-mini-bar__grip'
                            aria-hidden='true'
                        />
                    </button>
                </Tooltip>

                {session.status === 'connecting' && (
                    <div className='ot-mini-bar__status-row'>
                        <span className='ot-mini-bar__status-text'>{connectingText}</span>
                        <Tooltip title={t({de: 'Beitritt abbrechen', en: 'Cancel joining'})}>
                            <button
                                type='button'
                                data-testid='mini-bar-connecting-cancel'
                                className='btn btn-danger btn-icon btn-sm ot-mini-bar__hangup'
                                onClick={() => leaveActiveConference()}
                                aria-label={t({de: 'Beitritt abbrechen', en: 'Cancel joining'})}
                            >
                                <Icon
                                    name='phone-hangup'
                                    size={16}
                                />
                            </button>
                        </Tooltip>
                    </div>
                )}

                {session.status === 'waiting' && (
                    <div className='ot-mini-bar__status-row'>
                        <span
                            data-testid='mini-bar-waiting'
                            className='ot-mini-bar__status-text'
                        >
                            {waitingText}
                        </span>
                        <Tooltip title={t({de: 'Warteraum verlassen', en: 'Leave the waiting room'})}>
                            <button
                                type='button'
                                data-testid='mini-bar-waiting-leave'
                                className='btn btn-danger btn-icon btn-sm ot-mini-bar__hangup'
                                onClick={() => leaveActiveConference()}
                                aria-label={t({de: 'Warteraum verlassen', en: 'Leave the waiting room'})}
                            >
                                <Icon
                                    name='phone-hangup'
                                    size={16}
                                />
                            </button>
                        </Tooltip>
                    </div>
                )}

                {session.status === 'connected' && (
                    <>
                        <div className='ot-mini-bar__info'>
                            <div className='ot-mini-bar__heading'>
                                <span
                                    data-testid='mini-bar-title'
                                    className='ot-mini-bar__title'
                                >
                                    {title}
                                </span>
                                {duration && (
                                    <span className='ot-mini-bar__meta'>{duration}</span>
                                )}
                            </div>
                            <SelfPreview tone='widget'/>
                        </div>
                        <div className='ot-mini-bar__bar'>
                            <div
                                ref={rowRef}
                                className='ot-mini-bar__controls-row'
                            >
                                <ControlsBar
                                    tone='widget'
                                    compact={compact}
                                    showExpand={true}
                                    onLeave={onLeaveClick}
                                    onMinimize={() => dispatch(setMinimized(true))}
                                />
                            </div>
                        </div>
                        {remoteCount > 0 && (
                            <div className='ot-mini-bar__tiles'>
                                <TileStrip tone='widget'/>
                            </div>
                        )}
                    </>
                )}

                {session.status === 'reconnecting' && (
                    <>
                        <div className='ot-mini-bar__info'>
                            <div className='ot-mini-bar__heading'>
                                <span
                                    data-testid='mini-bar-title'
                                    className='ot-mini-bar__title'
                                >
                                    {callTitle}
                                </span>
                                {duration && (
                                    <span className='ot-mini-bar__meta'>{duration}</span>
                                )}
                            </div>
                        </div>
                        <div
                            data-testid='mini-bar-reconnecting'
                            className='ot-mini-bar__reconnect'
                        >
                            {reconnectText}
                        </div>
                        <div className='ot-mini-bar__bar'>
                            <div
                                ref={rowRef}
                                className='ot-mini-bar__controls-row'
                            >
                                <ControlsBar
                                    tone='widget'
                                    compact={compact}
                                    busy={true}
                                    busyReason={reconnectText}
                                    leaveLabel={leaveCallText}
                                    onLeave={() => leaveActiveConference()}
                                    onMinimize={() => dispatch(setMinimized(true))}
                                />
                            </div>
                        </div>
                    </>
                )}

                {(session.status === 'connected' || session.status === 'reconnecting') && (
                    <div
                        {...resize.handleProps}
                        role='separator'
                        aria-orientation='vertical'
                        aria-label={t({de: 'Anruf-Widget skalieren', en: 'Resize call widget'})}
                        aria-valuenow={resize.width}
                        aria-valuemin={measuredMinWidth}
                        aria-valuemax={maxWidgetWidth()}
                        aria-valuetext={`${resize.width} px`}
                        tabIndex={0}
                        data-testid='mini-bar-resize-handle'
                        className='ot-mini-bar__resize-handle'
                    />
                )}
            </div>

            <LeaveCallModal
                open={showLeavePrompt}
                onClose={() => setShowLeavePrompt(false)}
                onLeaveOnly={() => {
                    setShowLeavePrompt(false);
                    leaveActiveConference();
                }}
                onEndForAll={() => {
                    setShowLeavePrompt(false);
                    endActiveMeeting();
                }}
            />
        </>
    );
};

export default MeetingMiniBar;
