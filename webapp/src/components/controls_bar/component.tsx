import type React from 'react';
import type {ReactNode} from 'react';
import {useDispatch, useSelector} from 'react-redux';

import './component.css';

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
import {Tooltip, type TooltipShortcut} from '../ui/tooltip';

export type ControlsTone = 'widget' | 'expanded';

export type ControlKey = 'mic' | 'cam' | 'screen' | 'hand' | 'muteAll' | 'minimize' | 'expand' | 'leave';

export interface ControlsBarProps {

    // 'widget' follows the Mattermost theme; 'expanded' keeps dark-surface colours on the expanded view.
    tone?: ControlsTone;

    // 32px icon row for the narrow widget; defaults to true for tone='widget'.
    compact?: boolean;

    // Mini bar only: opens the expanded view.
    showExpand?: boolean;

    // Session is connecting/reconnecting: media toggles disabled with busyReason, no expand or mute-all.
    busy?: boolean;

    // Why media toggles are disabled while busy; falls back to the no-media-connection text.
    busyReason?: string;

    // Override for the hangup label and tooltip; defaults to room ownership wording.
    leaveLabel?: string;

    // Optional shortcut hints shown in the tooltips (expanded view chords).
    shortcuts?: Partial<Record<ControlKey, TooltipShortcut>>;

    onLeave: () => void;
    onMinimize: () => void;
}

// The expanded header shares this button shape.
export const mutedButtonStyle: React.CSSProperties = {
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

interface ControlButtonProps {
    testId: string;
    label: string;
    reason?: string;
    active?: boolean;
    disabled?: boolean;
    danger?: boolean;
    blocked?: boolean;
    shortcut?: TooltipShortcut;
    onClick: () => void;
    children: ReactNode;
}

function ControlButton({testId, label, reason, active, disabled, danger, blocked, shortcut, onClick, children}: ControlButtonProps): React.ReactElement {
    const classes = ['ot-control'];
    if (active) {
        classes.push('ot-control--active');
    }
    if (danger) {
        classes.push('ot-control--danger');
    }
    if (blocked) {
        classes.push('ot-control--blocked');
    }

    const button = (
        <button
            type='button'
            data-testid={testId}
            className={classes.join(' ')}
            disabled={disabled}
            data-active={active ? 'true' : undefined}
            aria-label={reason ? `${label}. ${reason}` : label}
            onClick={onClick}
        >
            {children}
            {blocked && (
                <span
                    className='ot-control__badge'
                    aria-hidden='true'
                >
                    {'!'}
                </span>
            )}
        </button>
    );

    // Disabled buttons swallow pointer events in browsers; a slot keeps the reason tooltip hoverable.
    const trigger = disabled ? <span className='ot-control-slot'>{button}</span> : button;

    return (
        <Tooltip
            title={label}
            hint={reason}
            shortcut={shortcut}
        >
            {trigger}
        </Tooltip>
    );
}

export const ControlsBar: React.FC<ControlsBarProps> = ({
    tone = 'expanded',
    compact,
    showExpand = false,
    busy = false,
    busyReason,
    leaveLabel,
    shortcuts,
    onLeave,
    onMinimize,
}) => {
    const dispatch = useDispatch();
    const t = useT();
    const isCompact = compact ?? tone === 'widget';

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

    const iconSize = isCompact ? 16 : 20;

    const noMedia = t({de: 'Keine Medienverbindung', en: 'No media connection'});
    const consentNeeded = t({de: 'Zustimmung erforderlich. Klicke, um sie anzusehen', en: 'Consent required. Click to review'});
    const screenPermissionNeeded = t({de: 'Bildschirmfreigabe braucht die Erlaubnis eines Moderators', en: 'Screen sharing needs a moderator’s permission'});
    const handsOff = t({de: 'Handheben ist in diesem Anruf ausgeschaltet', en: 'Raising hands is turned off in this call'});

    let unavailableReason: string | undefined;
    if (busy) {
        unavailableReason = busyReason ?? noMedia;
    } else if (!livekitConnected) {
        unavailableReason = noMedia;
    }
    const mediaDisabled = Boolean(unavailableReason);
    const screenWithoutGrant = !screenShareEnabled && !screenSharePermitted;
    const screenDisabled = mediaDisabled || screenWithoutGrant;
    const handDisabled = mediaDisabled || (!raiseHandsEnabled && !isRaised);
    const muteAllDisabled = mediaDisabled;

    const micLabel = micEnabled ? t({de: 'Mikrofon stummschalten', en: 'Mute microphone'}) : t({de: 'Mikrofon einschalten', en: 'Unmute microphone'});
    const camLabel = camEnabled ? t({de: 'Kamera ausschalten', en: 'Turn off camera'}) : t({de: 'Kamera einschalten', en: 'Turn on camera'});
    const screenLabel = screenShareEnabled ? t({de: 'Bildschirmfreigabe beenden', en: 'Stop screen share'}) : t({de: 'Bildschirm teilen', en: 'Share screen'});
    const handLabel = isRaised ? t({de: 'Hand senken', en: 'Lower hand'}) : t({de: 'Hand heben', en: 'Raise hand'});
    const muteAllLabel = t({de: 'Alle anderen stummschalten', en: 'Mute everyone else'});
    const minimizeLabel = tone === 'expanded' ? t({de: 'Zurück zur Ansicht', en: 'Exit expanded view'}) : t({de: 'Minimieren', en: 'Minimize'});
    const expandLabel = t({de: 'Ansicht erweitern', en: 'Expand view'});
    const leaveText = leaveLabel ?? (isRoomOwner ? t({de: 'Anruf verlassen oder beenden', en: 'Leave or end call'}) : t({de: 'Anruf verlassen', en: 'Leave call'}));

    const micReason = unavailableReason ?? (micBlocked ? consentNeeded : undefined);
    const camReason = unavailableReason ?? (camBlocked ? consentNeeded : undefined);
    const screenReason = unavailableReason ?? (screenWithoutGrant ? screenPermissionNeeded : undefined) ?? (screenBlocked ? consentNeeded : undefined);
    const handReason = unavailableReason ?? ((!raiseHandsEnabled && !isRaised) ? handsOff : undefined);
    const muteAllReason = muteAllDisabled ? noMedia : undefined;

    const classes = ['ot-controls-bar', `ot-controls-bar--${tone}`];
    if (isCompact) {
        classes.push('ot-controls-bar--compact');
    }

    return (
        <div
            className={classes.join(' ')}
            role='group'
            aria-label={t({de: 'Anrufsteuerung', en: 'Call controls'})}
        >
            <ControlButton
                testId='controls-mic'
                label={micLabel}
                reason={micReason}
                active={micEnabled}
                disabled={mediaDisabled}
                blocked={micBlocked && !mediaDisabled}
                shortcut={shortcuts?.mic}
                onClick={() => toggleMic()}
            >
                <Icon
                    name={micEnabled ? 'microphone' : 'microphone-off'}
                    size={iconSize}
                />
            </ControlButton>

            <ControlButton
                testId='controls-cam'
                label={camLabel}
                reason={camReason}
                active={camEnabled}
                disabled={mediaDisabled}
                blocked={camBlocked && !mediaDisabled}
                shortcut={shortcuts?.cam}
                onClick={() => toggleCam()}
            >
                <Icon
                    name={camEnabled ? 'video-outline' : 'video-off-outline'}
                    size={iconSize}
                />
            </ControlButton>

            <ControlButton
                testId='controls-screen'
                label={screenLabel}
                reason={screenReason}
                active={screenShareEnabled}
                disabled={screenDisabled}
                blocked={screenBlocked && !mediaDisabled && !screenWithoutGrant}
                shortcut={shortcuts?.screen}
                onClick={() => toggleScreenShare()}
            >
                <Icon
                    name={screenShareEnabled ? 'monitor-off' : 'monitor-share'}
                    size={iconSize}
                />
            </ControlButton>

            <ControlButton
                testId='controls-hand'
                label={handLabel}
                reason={handReason}
                active={isRaised}
                disabled={handDisabled}
                shortcut={shortcuts?.hand}
                onClick={() => (isRaised ? lowerLocalHand() : raiseLocalHand())}
            >
                <Icon
                    name={isRaised ? 'hand-right' : 'hand-right-outline'}
                    size={iconSize}
                />
            </ControlButton>

            {isHost && !busy && (
                <ControlButton
                    testId='controls-mute-all'
                    label={muteAllLabel}
                    reason={muteAllReason}
                    disabled={muteAllDisabled}
                    shortcut={shortcuts?.muteAll}
                    onClick={() => muteAll()}
                >
                    <MuteAllIcon size={iconSize}/>
                </ControlButton>
            )}

            <span
                className='ot-controls-bar__divider'
                aria-hidden='true'
            />

            {!busy && (
                <ControlButton
                    testId='controls-minimize'
                    label={minimizeLabel}
                    shortcut={shortcuts?.minimize}
                    onClick={onMinimize}
                >
                    <Icon
                        name='arrow-collapse'
                        size={iconSize}
                    />
                </ControlButton>
            )}

            {showExpand && !busy && (
                <ControlButton
                    testId='controls-expand'
                    label={expandLabel}
                    shortcut={shortcuts?.expand}
                    onClick={() => dispatch(setExpanded(true))}
                >
                    <Icon
                        name='arrow-expand'
                        size={iconSize}
                    />
                </ControlButton>
            )}

            <ControlButton
                testId='controls-leave'
                label={leaveText}
                danger={true}
                shortcut={shortcuts?.leave}
                onClick={onLeave}
            >
                <Icon
                    name='phone-hangup'
                    size={iconSize}
                />
            </ControlButton>
        </div>
    );
};
