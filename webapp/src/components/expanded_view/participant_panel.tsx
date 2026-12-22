import type React from 'react';
import {useDispatch, useSelector} from 'react-redux';

import './component.css';

import type {GlobalState} from '@mattermost/types/store';

import {setRaiseHandsAllowed} from '../../conference/controller';
import {setPinnedParticipant} from '../../store/slice_session';
import {useT} from '../../util/i18n';
import {initialsOf} from '../../util/initials';
import {selectIsHost, selectIsSpeaking, selectLocalParticipantId, selectParticipantOrder, selectParticipantsById, selectPinnedParticipantId, selectRaiseHandsEnabled} from '../../util/selectors';
import {ParticipantMenu} from '../participant_menu/component';
import {Icon} from '../ui/icon';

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

    const statusWords: string[] = [];
    if (isMuted) {
        statusWords.push(t({de: 'stummgeschaltet', en: 'muted'}));
    }
    if (handRaised) {
        statusWords.push(t({de: 'Hand gehoben', en: 'hand raised'}));
    }
    if (isModerator) {
        statusWords.push(t({de: 'Moderator', en: 'moderator'}));
    }
    if (isSpeaking) {
        statusWords.push(t({de: 'spricht', en: 'speaking'}));
    }
    const pinAction = isPinned ? t({de: 'Anheftung lösen', en: 'Unpin'}) : t({de: 'für mich anheften', en: 'pin for me'});
    const ariaLabel = [initialsOf(displayName), label, ...statusWords, pinAction].join(', ');

    return (
        <div
            data-testid={`participant-row-${participantId}`}
            className={isPinned ? 'ot-participant-panel__row ot-participant-panel__row--pinned' : 'ot-participant-panel__row'}
        >
            <button
                type='button'
                aria-pressed={isPinned}
                aria-label={ariaLabel}
                onClick={togglePin}
                className='ot-participant-panel__row-button'
            >
                <span
                    className='ot-participant-panel__avatar'
                    aria-hidden='true'
                >
                    {initialsOf(displayName)}
                </span>
                <span className='ot-participant-panel__name'>{label}</span>
                {isSpeaking && (
                    <span
                        data-testid={`participant-row-speaking-${participantId}`}
                        className='ot-participant-panel__speaking'
                        aria-hidden='true'
                    />
                )}
                {isMuted && (
                    <span
                        data-testid={`participant-row-muted-${participantId}`}
                        className='ot-participant-panel__status'
                        aria-hidden='true'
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
                        className='ot-participant-panel__status'
                        aria-hidden='true'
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
                        className='ot-participant-panel__status'
                        aria-hidden='true'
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
        <label className='ot-participant-panel__raise-hands'>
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

interface ParticipantPanelProps {
    drawer?: boolean;
}

export const ParticipantPanel: React.FC<ParticipantPanelProps> = ({drawer = false}) => {
    const t = useT();
    const order = useSelector(selectParticipantOrder);
    const isHost = useSelector(selectIsHost);

    return (
        <div
            id='participant-panel'
            data-testid='participant-panel'
            role='region'
            aria-label={t({de: 'Teilnehmer', en: 'Participants'})}
            className={drawer ? 'ot-participant-panel ot-participant-panel--drawer' : 'ot-participant-panel'}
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
