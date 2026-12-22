import type React from 'react';
import {useSelector, useDispatch} from 'react-redux';

import {toggleMic, toggleCam, toggleScreenShare, raiseLocalHand, lowerLocalHand, muteAll} from '../../conference/controller';
import {setExpanded} from '../../store/slice_session';
import {useT} from '../../util/i18n';
import {
    selectIsHost,
    selectIsRoomOwner,
    selectLivekitConnected,
    selectLocalParticipantId,
    selectMicBlockedByConsent,
    selectMicEnabled,
    selectCamEnabled,
    selectRaiseHandsEnabled,
    selectScreenShareEnabled,
    selectScreenSharePermitted,
    selectParticipantsById,
    selectVideoBlockedByConsent,
} from '../../util/selectors';
import {Icon} from '../ui/icon';
import {MuteAllIcon} from '../ui/local_icon';

const baseButtonStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    padding: 0,
    borderRadius: 8,
    border: 'none',
    background: 'rgba(255,255,255,0.08)',
    color: 'rgba(255,255,255,0.92)',
    cursor: 'pointer',
    transition: 'background 120ms',
};

const activeButtonStyle: React.CSSProperties = {
    ...baseButtonStyle,
    background: '#2d8cff',
    color: 'white',
};

export const dangerButtonStyle: React.CSSProperties = {
    ...baseButtonStyle,
    background: '#e3354c',
    color: 'white',
};

const mutedDangerButtonStyle: React.CSSProperties = {
    ...baseButtonStyle,
    background: 'rgba(227, 53, 76, 0.18)',
    color: '#ff7a8a',
};

export const mutedButtonStyle: React.CSSProperties = {
    ...baseButtonStyle,
    background: 'rgba(255,255,255,0.04)',
    color: 'rgba(255,255,255,0.55)',
};

const disabledButtonStyle: React.CSSProperties = {
    ...mutedButtonStyle,
    opacity: 0.4,
    cursor: 'not-allowed',
};

const raisedHandButtonStyle: React.CSSProperties = {
    ...activeButtonStyle,
    background: '#00B59C',
};

function pickStyle(disabled: boolean, active: boolean, activeStyle: React.CSSProperties, inactiveStyle: React.CSSProperties): React.CSSProperties {
    if (disabled) {
        return disabledButtonStyle;
    }
    return active ? activeStyle : inactiveStyle;
}

// The first reason that applies replaces the button's usual label.
function explain(label: string, ...reasons: Array<string | false>): string {
    return reasons.find((r): r is string => r !== false) ?? label;
}

export interface ControlsBarProps {

    /** When true (mini-bar), include the Expand button. When false (expanded-view), hide it. */
    showExpand: boolean;

    /** What the hangup button does. Mini-bar: triggers host-popover or direct-leave. Expanded-view: directly calls leaveActiveConference. */
    onLeave: () => void;

    /** What the Minimize button does. Mini-bar: dispatch(setMinimized(true)). Expanded-view: dispatch(setExpanded(false)). */
    onMinimize: () => void;
}

export const ControlsBar: React.FC<ControlsBarProps> = ({showExpand, onLeave, onMinimize}) => {
    const dispatch = useDispatch();
    const t = useT();

    const micEnabled = useSelector(selectMicEnabled);
    const camEnabled = useSelector(selectCamEnabled);
    const screenShareEnabled = useSelector(selectScreenShareEnabled);
    const isHost = useSelector(selectIsHost);
    const isRoomOwner = useSelector(selectIsRoomOwner);
    const localId = useSelector(selectLocalParticipantId);
    const byId = useSelector(selectParticipantsById);
    const isRaised = localId ? Boolean(byId[localId]?.handRaised) : false;
    const livekitConnected = useSelector(selectLivekitConnected);
    const screenSharePermitted = useSelector(selectScreenSharePermitted);
    const raiseHandsEnabled = useSelector(selectRaiseHandsEnabled);

    // A blocked button stays clickable: the click reopens the consent prompt.
    const micBlocked = useSelector(selectMicBlockedByConsent) && !micEnabled;
    const camBlocked = useSelector(selectVideoBlockedByConsent) && !camEnabled;
    const screenBlocked = useSelector(selectVideoBlockedByConsent) && !screenShareEnabled;

    const noMedia = t({de: 'Keine Medienverbindung', en: 'No media connection'});
    const consentNeeded = t({de: 'Zustimmung erforderlich: klicken, um sie anzusehen', en: 'Consent required: click to review'});
    const screenDisabled = !livekitConnected || (!screenSharePermitted && !screenShareEnabled);
    const handDisabled = !raiseHandsEnabled && !isRaised;

    const micTitle = explain(
        micEnabled ? t({de: 'Mikrofon stummschalten', en: 'Mute microphone'}) : t({de: 'Mikrofon einschalten', en: 'Unmute microphone'}),
        !livekitConnected && noMedia,
        micBlocked && consentNeeded,
    );
    const camTitle = explain(
        camEnabled ? t({de: 'Kamera ausschalten', en: 'Turn off camera'}) : t({de: 'Kamera einschalten', en: 'Turn on camera'}),
        !livekitConnected && noMedia,
        camBlocked && consentNeeded,
    );
    const screenTitle = explain(
        screenShareEnabled ? t({de: 'Bildschirmfreigabe beenden', en: 'Stop screen share'}) : t({de: 'Bildschirm teilen', en: 'Share screen'}),
        !livekitConnected && noMedia,
        screenDisabled && t({de: 'Bildschirmfreigabe braucht die Erlaubnis eines Moderators', en: 'Screen sharing needs a moderator’s permission'}),
        screenBlocked && consentNeeded,
    );
    const handTitle = explain(
        isRaised ? t({de: 'Hand senken', en: 'Lower hand'}) : t({de: 'Hand heben', en: 'Raise hand'}),
        handDisabled && t({de: 'Handheben ist in diesem Meeting ausgeschaltet', en: 'Raising hands is turned off in this meeting'}),
    );

    return (
        <>
            <button
                type='button'
                data-testid='controls-mic'
                style={pickStyle(!livekitConnected, micEnabled, activeButtonStyle, mutedDangerButtonStyle)}
                disabled={!livekitConnected}
                onClick={() => toggleMic()}
                title={micTitle}
                aria-label={micTitle}
            >
                {micEnabled ? (
                    <Icon
                        name='microphone'
                        size={16}
                    />
                ) : (
                    <Icon
                        name='microphone-off'
                        size={16}
                    />
                )}
            </button>

            <button
                type='button'
                data-testid='controls-cam'
                style={pickStyle(!livekitConnected, camEnabled, activeButtonStyle, mutedButtonStyle)}
                disabled={!livekitConnected}
                onClick={() => toggleCam()}
                title={camTitle}
                aria-label={camTitle}
            >
                {camEnabled ? (
                    <Icon
                        name='video-outline'
                        size={16}
                    />
                ) : (
                    <Icon
                        name='video-off-outline'
                        size={16}
                    />
                )}
            </button>

            <button
                type='button'
                data-testid='controls-screen'
                style={pickStyle(screenDisabled, screenShareEnabled, activeButtonStyle, mutedButtonStyle)}
                disabled={screenDisabled}
                onClick={() => toggleScreenShare()}
                title={screenTitle}
                aria-label={screenTitle}
            >
                {screenShareEnabled ? (
                    <Icon
                        name='monitor-off'
                        size={16}
                    />
                ) : (
                    <Icon
                        name='monitor-share'
                        size={16}
                    />
                )}
            </button>

            <button
                type='button'
                data-testid='controls-hand'
                style={pickStyle(handDisabled, isRaised, raisedHandButtonStyle, mutedButtonStyle)}
                disabled={handDisabled}
                onClick={() => (isRaised ? lowerLocalHand() : raiseLocalHand())}
                title={handTitle}
                aria-label={handTitle}
            >
                {isRaised ? (
                    <Icon
                        name='hand-right'
                        size={16}
                    />
                ) : (
                    <Icon
                        name='hand-right-outline'
                        size={16}
                    />
                )}
            </button>

            {isHost && (
                <button
                    type='button'
                    data-testid='controls-mute-all'
                    style={mutedButtonStyle}
                    onClick={() => muteAll()}
                    title={t({de: 'Alle anderen stummschalten', en: 'Mute everyone else'})}
                    aria-label={t({de: 'Alle anderen stummschalten', en: 'Mute everyone else'})}
                >
                    <MuteAllIcon/>
                </button>
            )}

            <div style={{width: 1, height: 24, background: 'rgba(255,255,255,0.1)', margin: '0 4px'}}/>

            <button
                type='button'
                style={mutedButtonStyle}
                onClick={onMinimize}
                title={t({de: 'Minimieren', en: 'Minimize'})}
                aria-label={t({de: 'Minimieren', en: 'Minimize'})}
            >
                <Icon
                    name='arrow-collapse'
                    size={16}
                />
            </button>

            {showExpand && (
                <button
                    type='button'
                    style={mutedButtonStyle}
                    onClick={() => dispatch(setExpanded(true))}
                    title={t({de: 'Vollbild', en: 'Full screen'})}
                    aria-label={t({de: 'Vollbild', en: 'Full screen'})}
                >
                    <Icon
                        name='arrow-expand'
                        size={16}
                    />
                </button>
            )}

            <button
                type='button'
                style={dangerButtonStyle}
                onClick={onLeave}
                title={isRoomOwner ? t({de: 'Verlassen / Meeting beenden', en: 'Leave / End meeting'}) : t({de: 'Meeting verlassen', en: 'Leave meeting'})}
                aria-label={isRoomOwner ? t({de: 'Verlassen oder Meeting beenden', en: 'Leave or end meeting'}) : t({de: 'Meeting verlassen', en: 'Leave meeting'})}
            >
                <Icon
                    name='phone-hangup'
                    size={16}
                />
            </button>
        </>
    );
};
