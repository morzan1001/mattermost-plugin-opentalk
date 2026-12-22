import type React from 'react';
import {useCallback, useMemo, useState} from 'react';
import {flushSync} from 'react-dom';
import {useSelector, useDispatch} from 'react-redux';

import {SelfPreview} from './self_preview';
import {TileStrip} from './tile_strip';

import {leaveActiveConference, endActiveMeeting} from '../../conference/controller';
import {APP_BAR_INSET, MARGIN, useDraggable} from '../../hooks/use_draggable';
import {useMeetingDuration} from '../../hooks/use_meeting_duration';
import {useResizable} from '../../hooks/use_resizable';
import {setMinimized} from '../../store/slice_session';
import {useT} from '../../util/i18n';
import {selectSessionChannelType, selectIsRoomOwner, selectIsMinimized, selectLocalParticipantId, selectSession, selectParticipantOrder} from '../../util/selectors';
import {ControlsBar, dangerButtonStyle} from '../controls_bar/component';
import {LeaveCallModal} from '../leave_call_modal';
import {Icon} from '../ui/icon';

const MeetingMiniBar: React.FC = () => {
    const dispatch = useDispatch();
    const t = useT();
    const session = useSelector(selectSession);
    const isRoomOwner = useSelector(selectIsRoomOwner);
    const isMinimized = useSelector(selectIsMinimized);
    const channelType = useSelector(selectSessionChannelType);
    const isDM = channelType === 'D' || channelType === 'G';
    const [showLeavePrompt, setShowLeavePrompt] = useState(false);

    const drag = useDraggable({storageKey: 'opentalk:widget-position:v3'});

    // react-hooks/refs rejects reading the ref off the hook result inside JSX.
    const {nodeRef} = drag;

    const localId = useSelector(selectLocalParticipantId);
    const order = useSelector(selectParticipantOrder);
    const remoteCount = useMemo(
        () => (localId ? order.filter((id) => id !== localId).length : order.length),
        [order, localId],
    );

    // The minimum width is the row's natural scrollWidth, measured after
    // layout. Anything smaller squishes buttons; anything larger creates an
    // empty stripe to the right of the controls. Falls back to a coarse
    // default until the first measurement lands.
    const [measuredMinWidth, setMeasuredMinWidth] = useState<number | null>(null);

    // A ref callback, as the row unmounts with the widget; the observer catches buttons appearing or disappearing.
    const rowRef = useCallback((row: HTMLDivElement | null) => {
        if (!row) {
            return undefined;
        }
        const measure = () => {
            if (row.scrollWidth > 0) {
                setMeasuredMinWidth(row.scrollWidth);
            }
        };

        // Measure during commit so the first paint already has the final width.
        measure();

        // Observer callbacks run between layout and paint; a plain state update would
        // land a frame later and clip the controls that just appeared at the old width.
        const observer = new ResizeObserver(() => flushSync(measure));
        observer.observe(row);
        return () => observer.disconnect();
    }, []);

    const baseMinWidth = measuredMinWidth ?? 0;

    const resize = useResizable({
        storageKey: 'opentalk:widget-size:v9',
        defaultSize: {width: baseMinWidth, height: 0},
        minSize: {width: baseMinWidth, height: 0},
    });

    const widgetWidth = Math.max(typeof resize.style.width === 'number' ? resize.style.width : baseMinWidth, baseMinWidth);

    const duration = useMeetingDuration(session.joinedAt);

    if (session.status === 'idle') {
        return null;
    }

    if (session.expanded) {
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

    const participantsLabel = `${session.participantCount} ${t({de: 'Teilnehmer', en: session.participantCount === 1 ? 'participant' : 'participants'})}`;

    if (session.status === 'connected' && isMinimized) {
        const restoreLabel = `${t({de: 'OpenTalk-Meeting wiederherstellen', en: 'Restore OpenTalk meeting'})} (${participantsLabel})`;
        return (
            <button
                type='button'
                data-testid='mini-bar-restore'
                onClick={() => dispatch(setMinimized(false))}
                title={restoreLabel}
                aria-label={restoreLabel}
                style={{
                    position: 'fixed',
                    bottom: MARGIN,
                    right: APP_BAR_INSET,
                    zIndex: 9999,
                    width: 60,
                    height: 60,
                    borderRadius: '50%',
                    border: 'none',
                    background: '#1c2230',
                    color: 'white',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
                    fontFamily: 'Inter, system-ui, sans-serif',
                    fontSize: 13,
                    fontWeight: 600,
                }}
            >
                {session.participantCount}
            </button>
        );
    }

    return (
        <>
            <div
                ref={nodeRef}
                className='opentalk-mini-bar'
                style={{
                    background: '#1c2230',
                    color: 'white',
                    padding: 0,
                    borderRadius: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    zIndex: 9999,
                    boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
                    fontFamily: 'Inter, system-ui, sans-serif',
                    overflow: 'hidden',
                    ...drag.style,

                    width: widgetWidth,
                }}
            >
                {/* Drag handle — full-width grab strip at the top */}
                <div
                    {...drag.handleProps}
                    style={{
                        height: 16,
                        cursor: 'grab',
                        borderRadius: '8px 8px 0 0',
                        userSelect: 'none',
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}
                >
                    <div
                        style={{
                            width: 24,
                            height: 3,
                            borderRadius: 2,
                            background: 'rgba(255,255,255,0.2)',
                        }}
                    />
                </div>

                <div
                    ref={rowRef}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '0 10px 8px 10px',
                        width: 'max-content',
                    }}
                >
                    {session.status === 'connecting' && (
                        <>
                            <span style={{padding: '0 12px', fontSize: 13}}>{t({de: 'Verbinde mit OpenTalk-Meeting …', en: 'Connecting to OpenTalk meeting …'})}</span>
                            <button
                                type='button'
                                data-testid='mini-bar-connecting-cancel'
                                onClick={() => leaveActiveConference()}
                                title={t({de: 'Beitritt abbrechen', en: 'Cancel joining'})}
                                aria-label={t({de: 'Beitritt abbrechen', en: 'Cancel joining'})}
                                style={dangerButtonStyle}
                            >
                                <Icon
                                    name='phone-hangup'
                                    size={16}
                                />
                            </button>
                        </>
                    )}
                    {session.status === 'waiting' && (
                        <>
                            <span
                                data-testid='mini-bar-waiting'
                                style={{padding: '0 12px', fontSize: 13}}
                            >
                                {t({de: 'Warte darauf, dass ein Moderator dich einlässt …', en: 'Waiting for a moderator to let you in …'})}
                            </span>
                            <button
                                type='button'
                                data-testid='mini-bar-waiting-leave'
                                onClick={() => leaveActiveConference()}
                                title={t({de: 'Warteraum verlassen', en: 'Leave the waiting room'})}
                                aria-label={t({de: 'Warteraum verlassen', en: 'Leave the waiting room'})}
                                style={dangerButtonStyle}
                            >
                                <Icon
                                    name='phone-hangup'
                                    size={16}
                                />
                            </button>
                        </>
                    )}
                    {session.status === 'connected' && (
                        <>
                            <div
                                style={{
                                    padding: '0 8px 0 4px',
                                    color: 'rgba(255,255,255,0.85)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    lineHeight: 1.1,
                                    minWidth: 0,
                                }}
                            >
                                <span style={{fontSize: 13, fontWeight: 500}}>
                                    {participantsLabel}
                                </span>
                                {duration && (
                                    <span style={{fontSize: 11, opacity: 0.65}}>{duration}</span>
                                )}
                            </div>

                            <SelfPreview/>

                            <ControlsBar
                                showExpand={true}
                                onLeave={onLeaveClick}
                                onMinimize={() => dispatch(setMinimized(true))}
                            />
                        </>
                    )}

                </div>

                {/* Tile-strip row — remote participants only; self is in SelfPreview above. */}
                {session.status === 'connected' && remoteCount > 0 && (
                    <div
                        style={{
                            padding: '0 10px 10px 10px',
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 6,
                            flexWrap: 'wrap',
                            alignContent: 'flex-start',
                        }}
                    >
                        <TileStrip/>
                    </div>
                )}

                {/* Resize handle — SE corner, only when not minimized */}
                {!isMinimized && (
                    <div
                        {...resize.handleProps}
                        title={t({de: 'Breite ziehen', en: 'Drag to resize'})}
                        style={{
                            position: 'absolute',
                            right: 0,
                            top: 0,
                            bottom: 0,
                            width: 6,
                            cursor: 'ew-resize',
                            background: 'transparent',
                        }}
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
