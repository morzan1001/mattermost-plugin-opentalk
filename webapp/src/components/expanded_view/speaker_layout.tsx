import type React from 'react';
import {useSelector} from 'react-redux';

import './component.css';

import {ParticipantTile} from './participant_tile';

import {useIsNarrowViewport} from '../../hooks/use_panel_open';
import {useT} from '../../util/i18n';
import {selectParticipantOrder, selectParticipantsById, selectActiveSpeakers, selectPinnedParticipantId} from '../../util/selectors';

export const SpeakerLayout: React.FC = () => {
    const t = useT();
    const order = useSelector(selectParticipantOrder);
    const byId = useSelector(selectParticipantsById);
    const activeSpeakers = useSelector(selectActiveSpeakers);
    const pinnedId = useSelector(selectPinnedParticipantId);
    const narrow = useIsNarrowViewport();

    if (order.length === 0) {
        return (
            <div
                data-testid='speaker-layout-empty'
                className='ot-layout-empty'
            >
                {t({de: 'Niemand im Anruf', en: 'Nobody in the call'})}
            </div>
        );
    }

    const activeSpeakerId = activeSpeakers.find((id: string) => byId[id] != null);
    const speakerId: string = (pinnedId && byId[pinnedId] ? pinnedId : undefined) ?? activeSpeakerId ?? order[0];

    const otherIds: string[] = order.filter((id: string) => id !== speakerId);

    return (
        <div
            data-testid='speaker-layout'
            className={narrow ? 'ot-speaker-layout ot-speaker-layout--narrow' : 'ot-speaker-layout'}
        >
            <div
                data-testid='speaker-layout-main'
                className='ot-speaker-layout__main'
            >
                <ParticipantTile
                    participantId={speakerId}
                    width='100%'
                    height='100%'
                />
            </div>
            {otherIds.length > 0 && (
                <div
                    data-testid='speaker-layout-filmstrip'
                    className={narrow ? 'ot-speaker-layout__filmstrip ot-speaker-layout__filmstrip--narrow' : 'ot-speaker-layout__filmstrip'}
                >
                    {otherIds.map((id) => (
                        <ParticipantTile
                            key={id}
                            participantId={id}
                            width={narrow ? 160 : '100%'}
                            height={narrow ? 90 : 120}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};
