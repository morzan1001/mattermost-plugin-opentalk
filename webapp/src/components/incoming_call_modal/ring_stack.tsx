import type {ReactElement} from 'react';
import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import ReactDOM, {flushSync} from 'react-dom';
import {useDispatch, useStore} from 'react-redux';

import './ring_stack.css';

import {useWidgetAnchor} from './floating';

import {apiURL, dismissIncomingCall, type DismissReason} from '../../client/rest';
import {startConferenceConnection, switchConference} from '../../conference/controller';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {useReducedMotion} from '../../hooks/use_reduced_motion';
import {useRingDeadlines} from '../../hooks/use_ring_deadline';
import {useRingtone} from '../../hooks/use_ringtone';
import {
    incomingCallAnswered,
    incomingCallCleared,
    incomingCallDismissed,
    incomingCallDeadline,
    INCOMING_CALL_FRESHNESS_MS,
    type IncomingCall,
} from '../../store/slice_incoming_calls';
import {useT, type Translatable} from '../../util/i18n';
import {initialsOf} from '../../util/initials';
import {selectChannelID, selectCurrentDisplayName, selectSessionStatus} from '../../util/selectors';
import {Icon} from '../ui/icon';
import {announce} from '../ui/live_region';
import {Tooltip} from '../ui/tooltip';

type RingStackVariant = 'ring' | 'switch';

const RING_VIEWPORT_MARGIN = 8;

function callKey(call: IncomingCall): string {
    return `${call.channelID}:${call.roomID}:${call.receivedAt}`;
}

function actionLabels(variant: RingStackVariant, busy: boolean, t: (m: Translatable) => string): {accept: string; decline: string} {
    if (variant === 'switch') {
        return {
            accept: busy ? t({de: 'Wechseln…', en: 'Switching…'}) : t({de: 'Wechseln', en: 'Switch'}),
            decline: t({de: 'Abbrechen', en: 'Cancel'}),
        };
    }
    return {
        accept: t({de: 'Annehmen', en: 'Accept'}),
        decline: t({de: 'Ablehnen', en: 'Decline'}),
    };
}

interface RingCardProps {
    call: IncomingCall;
    variant: RingStackVariant;
    condensed: boolean;
    count: number;
    busy: boolean;
    disabled: boolean;
    onAccept: (call: IncomingCall) => void;
    onDecline: (call: IncomingCall) => void;
}

function CallerAvatar({call, small}: {call: IncomingCall; small: boolean}): ReactElement {
    const [avatarError, setAvatarError] = useState(false);
    const size = small ? 24 : 36;
    if (avatarError) {
        return (
            <span
                className='ot-ring-card__initials'
                style={{width: size, height: size}}
                data-testid='incoming-call-initials'
                aria-hidden='true'
            >
                {initialsOf(call.hostName)}
            </span>
        );
    }
    return (
        <img
            className='ot-ring-card__avatar'
            src={`${apiURL(`/users/${call.hostUserID}/image`)}?_=${call.receivedAt}`}
            alt=''
            width={size}
            height={size}
            data-testid='incoming-call-avatar'
            onError={() => setAvatarError(true)}
        />
    );
}

function RingCard({call, variant, condensed, count, busy, disabled, onAccept, onDecline}: RingCardProps): ReactElement {
    const t = useT();
    const reducedMotion = useReducedMotion();
    const [barWidth, setBarWidth] = useState(100);
    const [barTransition, setBarTransition] = useState('none');
    const labels = actionLabels(variant, busy, t);
    const acceptName = `${labels.accept}: ${call.hostName}`;
    const declineName = `${labels.decline}: ${call.hostName}`;
    const receivedAt = call.receivedAt;

    useEffect(() => {
        if (condensed) {
            return undefined;
        }
        const remaining = Math.max(0, incomingCallDeadline({receivedAt}) - Date.now());
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setBarTransition('none');
        setBarWidth((remaining / INCOMING_CALL_FRESHNESS_MS) * 100);
        if (reducedMotion) {
            return undefined;
        }
        const rafId = requestAnimationFrame(() => {
            setBarTransition(`width ${remaining}ms linear`);
            setBarWidth(0);
        });
        return () => cancelAnimationFrame(rafId);
    }, [condensed, receivedAt, reducedMotion]);

    if (condensed) {
        return (
            <div
                className={`ot-ring-card ot-ring-card--condensed ot-ring-card--${variant}`}
                data-testid='ring-card-condensed'
            >
                <CallerAvatar
                    call={call}
                    small={true}
                />
                <span
                    className='ot-ring-card__name'
                    data-testid='ring-caller-name'
                >
                    {call.hostName}
                </span>
                <div className='ot-ring-card__actions'>
                    <Tooltip title={labels.decline}>
                        <button
                            type='button'
                            className='ot-ring-card__icon-btn'
                            onClick={() => onDecline(call)}
                            disabled={disabled}
                            aria-label={declineName}
                        >
                            <Icon
                                name='close'
                                size={16}
                            />
                        </button>
                    </Tooltip>
                    <Tooltip title={labels.accept}>
                        <button
                            type='button'
                            className='ot-ring-card__icon-btn ot-ring-card__icon-btn--accept'
                            onClick={() => onAccept(call)}
                            disabled={disabled}
                            aria-label={acceptName}
                        >
                            <Icon
                                name='phone-in-talk'
                                size={16}
                            />
                        </button>
                    </Tooltip>
                </div>
            </div>
        );
    }

    return (
        <div
            className={`ot-ring-card ot-ring-card--${variant}`}
            data-testid={`ring-card-${variant}`}
        >
            <div
                className='ot-ring-card__progress'
                data-testid='incoming-call-countdown'
                style={{width: `${barWidth}%`, transition: barTransition}}
                aria-hidden='true'
            />
            {variant === 'ring' ? (
                <>
                    <div className='ot-ring-card__head'>
                        <CallerAvatar
                            call={call}
                            small={false}
                        />
                        <p className='ot-ring-card__headline'>
                            <strong
                                className='ot-ring-card__name'
                                data-testid='ring-caller-name'
                            >
                                {call.hostName}
                            </strong>{' '}
                            <span>{t({de: 'ruft an…', en: 'is calling…'})}</span>
                        </p>
                        {count > 1 && (
                            <span
                                className='ot-ring-card__count'
                                data-testid='incoming-call-count'
                            >
                                {t({de: `${count} Anrufe`, en: `${count} calls`})}
                            </span>
                        )}
                    </div>
                    <p className='ot-ring-card__status'>{t({de: 'klingelt…', en: 'ringing…'})}</p>
                </>
            ) : (
                <>
                    <div className='ot-ring-card__title-row'>
                        <p className='ot-ring-card__title'>
                            {t({de: 'Du bist bereits in einem Anruf', en: 'You are already in a call'})}
                        </p>
                        {count > 1 && (
                            <span
                                className='ot-ring-card__count'
                                data-testid='incoming-call-count'
                            >
                                {t({de: `${count} Anrufe`, en: `${count} calls`})}
                            </span>
                        )}
                    </div>
                    <p className='ot-ring-card__message'>
                        <strong
                            className='ot-ring-card__name'
                            data-testid='ring-caller-name'
                        >
                            {call.hostName}
                        </strong>
                        {t({
                            de: ' ruft dich an. Möchtest du den aktuellen Anruf verlassen und wechseln?',
                            en: ' is calling you. Do you want to leave the current call and switch?',
                        })}
                    </p>
                </>
            )}
            <div className='ot-ring-card__actions'>
                <button
                    type='button'
                    className='ot-ring-card__btn ot-ring-card__btn--decline'
                    onClick={() => onDecline(call)}
                    disabled={disabled}
                    aria-label={declineName}
                >
                    {labels.decline}
                </button>
                <button
                    type='button'
                    className='ot-ring-card__btn ot-ring-card__btn--accept'
                    onClick={() => onAccept(call)}
                    disabled={disabled}
                    aria-label={acceptName}
                >
                    {labels.accept}
                </button>
            </div>
        </div>
    );
}

interface RingStackProps {
    variant: RingStackVariant;
    calls: IncomingCall[];
    busyKey: string | null;
    onAccept: (call: IncomingCall) => void;
    onDecline: (call: IncomingCall) => void;
}

export function RingStack({variant, calls, busyKey, onAccept, onDecline}: RingStackProps): ReactElement | null {
    const t = useT();
    const root = useOverlayRoot();
    const anchor = useWidgetAnchor(variant === 'switch');
    const [fit, setFit] = useState({height: 0, viewportHeight: window.innerHeight});

    // The stack height decides how far up the cards can sit; an observer update would land a frame late otherwise.
    const stackRef = useCallback((stack: HTMLDivElement | null) => {
        if (!stack) {
            return undefined;
        }
        const measure = () => {
            const height = stack.getBoundingClientRect().height;
            const viewportHeight = window.innerHeight;
            setFit((prev) => (prev.height === height && prev.viewportHeight === viewportHeight ? prev : {height, viewportHeight}));
        };
        measure();
        const observer = new ResizeObserver(() => flushSync(measure));
        observer.observe(stack);
        window.addEventListener('resize', measure);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, []);

    if (calls.length === 0) {
        return null;
    }
    const [full, ...older] = calls;

    // The switch prompt appears in a call, where the widget owns the corner and can be dragged or resized.
    const preferredBottom = variant === 'switch' ? anchor.bottom + anchor.height + anchor.gap : anchor.bottom;

    // Overlap the widget rather than push the cards off the top of the viewport when the space above it is short.
    const bottom = Math.min(preferredBottom, Math.max(RING_VIEWPORT_MARGIN, fit.viewportHeight - fit.height - RING_VIEWPORT_MARGIN));

    // A dismissed call leaves the stack while its request is in flight; only an action on a listed call locks the stack.
    const busyShown = busyKey !== null && calls.some((call) => callKey(call) === busyKey);

    return ReactDOM.createPortal(
        <div
            ref={stackRef}
            className={`ot-ring-stack ot-surface ot-z-ring ot-ring-stack--${variant}`}
            style={{left: anchor.left, bottom}}
            role='region'
            aria-label={t({de: 'Eingehende Anrufe', en: 'Incoming calls'})}
            data-testid={variant === 'ring' ? 'incoming-call-modal' : 'switch-call-modal'}
        >
            <RingCard
                key={callKey(full)}
                call={full}
                variant={variant}
                condensed={false}
                count={calls.length}
                busy={busyKey === callKey(full)}
                disabled={busyShown}
                onAccept={onAccept}
                onDecline={onDecline}
            />
            {older.map((call) => (
                <RingCard
                    key={callKey(call)}
                    call={call}
                    variant={variant}
                    condensed={true}
                    count={calls.length}
                    busy={busyKey === callKey(call)}
                    disabled={busyShown}
                    onAccept={onAccept}
                    onDecline={onDecline}
                />
            ))}
        </div>,
        root,
    );
}

interface RingPrompt {
    busyKey: string | null;
    onAccept: (call: IncomingCall) => void;
    onDecline: (call: IncomingCall) => void;
}

// Shared behaviour of the idle ring and the in-call switch prompt: deadlines, ringtone, actions and announcements.
export function useRingPrompt(variant: RingStackVariant, calls: IncomingCall[], active: boolean): RingPrompt {
    const dispatch = useDispatch();
    const store = useStore();
    const t = useT();
    const ringtone = useRingtone();
    const [busyKey, setBusyKey] = useState<string | null>(null);
    const rangKeys = useRef(new Set<string>());

    // Timers armed by useRingDeadlines carry the call as it was then; its answered state may have changed since.
    const latestCalls = useRef(calls);
    useLayoutEffect(() => {
        latestCalls.current = calls;
    });

    const top = active && calls.length > 0 ? calls[0] : null;
    const topKey = top ? callKey(top) : null;
    const topName = top?.hostName;
    const answered = top?.answered === true;

    // Only the top call rings; acting on a condensed call must not silence it.
    useEffect(() => {
        if (!top || !topKey || answered) {
            return undefined;
        }
        if (!rangKeys.current.has(topKey)) {
            rangKeys.current.add(topKey);
            ringtone.start({channelID: top.channelID, hostName: top.hostName});
        }
        return () => ringtone.stop();

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [topKey, answered]);

    useEffect(() => {
        if (!topKey || topName === undefined) {
            return;
        }
        announce(variant === 'ring' ? t({
            de: `${topName} ruft an. Drücke Tab, um anzunehmen oder abzulehnen.`,
            en: `${topName} is calling. Press Tab to Accept or Decline.`,
        }) : t({
            de: `${topName} ruft dich an. Drücke Tab, um zu wechseln oder abzubrechen.`,
            en: `${topName} is calling you. Press Tab to Switch or Cancel.`,
        }));

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [topKey, variant]);

    // A late response for one call must not release the busy state of an action on another.
    const clearBusy = (key: string) => {
        setBusyKey((current) => (current === key ? null : current));
    };

    const dismiss = async (call: IncomingCall, reason: DismissReason) => {
        const key = callKey(call);
        setBusyKey(key);
        dispatch(incomingCallDismissed({channelID: call.channelID}));
        try {
            await dismissIncomingCall(call.channelID, call.roomID, reason);
        } catch (e) {
            // eslint-disable-next-line no-console
            console.warn('[opentalk] dismiss failed:', (e as Error).message);
            clearBusy(key);
            return;
        }
        clearBusy(key);
        setTimeout(() => {
            dispatch(incomingCallCleared({channelID: call.channelID, roomID: call.roomID}));
        }, 250);
    };

    const onDecline = (call: IncomingCall) => {
        dismiss(call, 'declined');
    };

    useRingDeadlines(calls, active, (call) => {
        const key = callKey(call);
        const current = latestCalls.current.find((c) => callKey(c) === key);
        if (!current) {
            return;
        }
        if (current.answered) {
            dispatch(incomingCallCleared({channelID: call.channelID, roomID: call.roomID}));
            return;
        }
        dismiss(call, 'timeout');
        announce(t({de: `Verpasster Anruf von ${call.hostName}`, en: `Missed call from ${call.hostName}`}));
    });

    const onAccept = async (call: IncomingCall) => {
        const key = callKey(call);
        setBusyKey(key);
        dispatch(incomingCallAnswered({channelID: call.channelID, roomID: call.roomID}));
        const displayName = selectCurrentDisplayName(store.getState());
        if (variant === 'ring') {
            await startConferenceConnection(call.roomID, call.channelID, displayName, store);

            // A failed connect tears the session back to idle; keep the ring so the user can retry.
            if (selectSessionStatus(store.getState()) === 'idle') {
                clearBusy(key);
                return;
            }
        } else {
            await switchConference(call.roomID, call.channelID, displayName, store);

            // A refused switch keeps the current call; keep the ring for a retry.
            if (selectChannelID(store.getState()) !== call.channelID) {
                clearBusy(key);
                return;
            }
        }
        dispatch(incomingCallCleared({channelID: call.channelID, roomID: call.roomID}));
        clearBusy(key);
    };

    return {busyKey, onAccept, onDecline};
}
