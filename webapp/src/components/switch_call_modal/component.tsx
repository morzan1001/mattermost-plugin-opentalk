import type React from 'react';
import {useEffect, useMemo, useRef, useState} from 'react';
import ReactDOM from 'react-dom';
import {useDispatch, useSelector, useStore} from 'react-redux';

import {dismissIncomingCall} from '../../client/rest';
import {switchConference} from '../../conference/controller';
import {useEscapeLayer} from '../../hooks/use_escape_layer';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {useRingDeadline} from '../../hooks/use_ring_deadline';
import {
    incomingCallDismissed,
    incomingCallCleared,
    type IncomingCall,
} from '../../store/slice_incoming_calls';
import {isEditableTarget} from '../../util/editable_target';
import {useT} from '../../util/i18n';
import {selectChannelID, selectCurrentDisplayName, selectSession, selectIncomingCallsByChannelID} from '../../util/selectors';

const cancelStyle: React.CSSProperties = {
    background: 'transparent',
    color: 'rgba(255,255,255,0.7)',
    border: '1px solid rgba(255,255,255,0.15)',
    borderRadius: 6,
    padding: '8px 14px',
    fontSize: 13,
    cursor: 'pointer',
};

const switchStyle: React.CSSProperties = {
    background: '#00B59C',
    color: 'white',
    border: 'none',
    borderRadius: 6,
    padding: '8px 14px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
};

const SwitchCallModal: React.FC = () => {
    const dispatch = useDispatch();
    const store = useStore();
    const t = useT();

    const session = useSelector(selectSession);

    // A ring during a fullscreen call must show inside the fullscreen view.
    const root = useOverlayRoot();

    const byChannelID = useSelector(selectIncomingCallsByChannelID);
    const call = useMemo<IncomingCall | null>(() => {
        const nonDismissed = Object.values(byChannelID).filter((c) => !c.dismissed);
        if (nonDismissed.length === 0) {
            return null;
        }
        return nonDismissed.reduce((latest, c) => (c.receivedAt > latest.receivedAt ? c : latest));
    }, [byChannelID]);

    const [busy, setBusy] = useState(false);

    // Persistent root component: busy survives between shows of this same
    // instance. Reset it whenever a fresh call lands or the modal hides,
    // otherwise both buttons stay disabled for the next ring after a switch.
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setBusy(false);
    }, [call?.channelID, call?.roomID]);

    // A ring for the channel the session is connecting to is the very call
    // being accepted, not a switch offer -- Escape would decline it as MISSED.
    const visible = session.status !== 'idle' && call !== null && call.channelID !== session.channelID;

    const onCancel = async () => {
        if (!call) {
            return;
        }
        setBusy(true);
        dispatch(incomingCallDismissed({channelID: call.channelID}));
        try {
            await dismissIncomingCall(call.channelID, call.roomID);
        } catch (e) {
            // eslint-disable-next-line no-console
            console.warn('[opentalk] switch-cancel dismiss failed:', (e as Error).message);
        }
        setTimeout(() => {
            dispatch(incomingCallCleared({channelID: call.channelID, roomID: call.roomID}));
        }, 200);
    };

    // A switch the user tried keeps its timeout from counting as a decline.
    const callKey = call ? `${call.channelID}:${call.roomID}:${call.receivedAt}` : null;
    const [answeredKey, setAnsweredKey] = useState<string | null>(null);

    const onSwitch = async () => {
        if (!call) {
            return;
        }
        setBusy(true);
        setAnsweredKey(callKey);
        await switchConference(call.roomID, call.channelID, selectCurrentDisplayName(store.getState()), store);

        // A refused switch keeps the current call and a failed join ends idle; either way keep the ring for a retry.
        if (selectChannelID(store.getState()) !== call.channelID) {
            setBusy(false);
            return;
        }
        dispatch(incomingCallCleared({channelID: call.channelID, roomID: call.roomID}));
    };

    // Focus goes to the dialog, never to Switch, and stays in a text field: Enter or
    // Space typed as the ring appears must not leave the current meeting.
    const dialogRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (visible && !isEditableTarget(document.activeElement)) {
            dialogRef.current?.focus();
        }
    }, [visible, call?.channelID]);
    useEscapeLayer(visible, onCancel);
    useRingDeadline(call, visible, () => {
        if (call && callKey === answeredKey) {
            dispatch(incomingCallCleared({channelID: call.channelID, roomID: call.roomID}));
        } else {
            onCancel();
        }
    });

    if (!visible) {
        return null;
    }

    return ReactDOM.createPortal(
        <div
            data-testid='switch-call-modal'
            style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0,0,0,0.5)',
                zIndex: 99999,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontFamily: 'Inter, system-ui, sans-serif',
            }}
        >
            <div
                ref={dialogRef}
                role='dialog'
                aria-modal={true}
                aria-label={t({de: 'Anruf annehmen und wechseln?', en: 'Switch calls?'})}
                tabIndex={-1}
                style={{
                    outline: 'none',
                    background: '#1c2230',
                    color: 'white',
                    borderRadius: 12,
                    padding: '20px 24px',
                    minWidth: 320,
                    maxWidth: 420,
                    boxShadow: '0 24px 64px rgba(0,0,0,0.5)',
                }}
            >
                <div style={{fontSize: 16, fontWeight: 600, marginBottom: 6}}>{t({de: 'Du bist bereits in einem Meeting', en: 'You are already in a meeting'})}</div>
                <div style={{fontSize: 13, color: 'rgba(255,255,255,0.7)', lineHeight: 1.4, marginBottom: 16}}>
                    <strong style={{color: 'white'}}>{call.hostName}</strong>
                    {t({de: ' ruft dich an. Möchtest du das aktuelle Meeting verlassen und wechseln?', en: ' is calling you. Do you want to leave the current meeting and switch?'})}
                </div>
                <div style={{display: 'flex', gap: 8, justifyContent: 'flex-end'}}>
                    <button
                        type='button'
                        onClick={onCancel}
                        style={cancelStyle}
                        disabled={busy}
                    >{t({de: 'Abbrechen', en: 'Cancel'})}</button>
                    <button
                        type='button'
                        onClick={onSwitch}
                        style={switchStyle}
                        disabled={busy}
                    >{busy ? '...' : t({de: 'Wechseln', en: 'Switch'})}</button>
                </div>
            </div>
        </div>,
        root,
    );
};

export default SwitchCallModal;
