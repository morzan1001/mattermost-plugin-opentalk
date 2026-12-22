import type React from 'react';
import {useDispatch, useSelector} from 'react-redux';

import type {GlobalState} from '@mattermost/types/store';

import {setRaiseHandsAllowed} from '../../conference/controller';
import {setPinnedParticipant} from '../../store/slice_session';
import {useT} from '../../util/i18n';
import {initialsOf} from '../../util/initials';
import {selectIsHost, selectIsSpeaking, selectLocalParticipantId, selectParticipantOrder, selectParticipantsById, selectPinnedParticipantId, selectRaiseHandsEnabled} from '../../util/selectors';
import {ParticipantMenu} from '../participant_menu/component';
import {Icon} from '../ui/icon';

const badgeStyle: React.CSSProperties = {display: 'flex', lineHeight: 0, opacity: 0.85};

const avatarStyle: React.CSSProperties = {
    width: 28,
    height: 28,
    flexShrink: 0,
    borderRadius: '50%',
    background: 'rgba(255,255,255,0.12)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 11,
    fontWeight: 600,
};

const rowButtonStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    width: '100%',
    padding: '6px 32px 6px 10px',
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
};

const nameStyle: React.CSSProperties = {
    flex: 1,
    fontSize: 13,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
};

const ParticipantRow: React.FC<{participantId: string}> = ({participantId}) => {
    const t = useT();
    const dispatch = useDispatch();
    const byId = useSelector(selectParticipantsById);
    const localParticipantId = useSelector(selectLocalParticipantId);
    const pinnedId = useSelector(selectPinnedParticipantId);

    const participant = byId[participantId];
    const displayName = participant?.displayName ?? participantId.slice(0, 8);
    const isSelf = participantId === localParticipantId;
    const isMuted = participant?.muted === true;
    const handRaised = participant?.handRaised === true;
    const isModerator = participant?.role === 'moderator' || participant?.isHost === true;
    const isSpeaking = useSelector((state: GlobalState) => selectIsSpeaking(state, participantId));
    const label = isSelf ? `${displayName} (${t({de: 'Du', en: 'You'})})` : displayName;
    const isPinned = pinnedId === participantId;
    const togglePin = () => dispatch(setPinnedParticipant(isPinned ? null : participantId));

    return (
        <div
            data-testid={`participant-row-${participantId}`}
            style={{position: 'relative', background: isPinned ? 'rgba(255,255,255,0.10)' : 'transparent'}}
        >
            <button
                type='button'
                aria-pressed={isPinned}
                aria-label={`${label}, ${t({de: 'für mich anheften', en: 'pin for me'})}`}
                onClick={togglePin}
                style={rowButtonStyle}
            >
                <span style={avatarStyle}>{initialsOf(displayName)}</span>
                <span style={nameStyle}>{label}</span>
                {isSpeaking && (
                    <span
                        data-testid={`participant-row-speaking-${participantId}`}
                        style={{width: 6, height: 6, flexShrink: 0, borderRadius: '50%', background: '#00B59C'}}
                    />
                )}
                {isMuted && (
                    <span
                        data-testid={`participant-row-muted-${participantId}`}
                        style={badgeStyle}
                    >
                        <Icon
                            name='microphone-off'
                            size={12}
                        />
                    </span>
                )}
                {handRaised && (
                    <span
                        data-testid={`participant-row-hand-${participantId}`}
                        style={badgeStyle}
                    >
                        <Icon
                            name='hand-right'
                            size={12}
                        />
                    </span>
                )}
                {isModerator && (
                    <span
                        data-testid={`participant-row-moderator-${participantId}`}
                        style={badgeStyle}
                    >
                        <Icon
                            name='crown-outline'
                            size={12}
                        />
                    </span>
                )}
            </button>

            {/* A sibling, not a child: a button inside the pin button would be invalid and hidden from assistive tech. */}
            <ParticipantMenu participantId={participantId}/>
        </div>
    );
};

// Raise hands is on by default; a moderator may have turned it off from another client.
const RaiseHandsToggle: React.FC = () => {
    const t = useT();
    const enabled = useSelector(selectRaiseHandsEnabled);

    return (
        <label
            style={{display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', fontSize: 12, borderBottom: '1px solid rgba(255,255,255,0.08)', cursor: 'pointer'}}
        >
            <input
                type='checkbox'
                data-testid='raise-hands-toggle'
                checked={enabled}
                onChange={(e) => setRaiseHandsAllowed(e.target.checked)}
            />
            {t({de: 'Handheben erlauben', en: 'Allow raising hands'})}
        </label>
    );
};

export const ParticipantPanel: React.FC = () => {
    const order = useSelector(selectParticipantOrder);
    const isHost = useSelector(selectIsHost);

    return (
        <div
            data-testid='participant-panel'
            style={{
                width: 260,
                flexShrink: 0,
                overflowY: 'auto',
                background: 'rgba(255,255,255,0.04)',
                borderLeft: '1px solid rgba(255,255,255,0.08)',
            }}
        >
            {isHost && <RaiseHandsToggle/>}
            {order.map((id) => (
                <ParticipantRow
                    key={id}
                    participantId={id}
                />
            ))}
        </div>
    );
};
