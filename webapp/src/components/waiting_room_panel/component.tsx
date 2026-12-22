import type React from 'react';
import {useId} from 'react';
import ReactDOM from 'react-dom';
import {useSelector} from 'react-redux';

import './component.css';

import {admitAllWaiting, admitParticipant} from '../../conference/controller';
import type {WaitingParticipant} from '../../conference/signaling/conference_room';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {useT} from '../../util/i18n';
import {selectIsHost, selectSessionChannelType, selectSessionStatus, selectWaitingParticipants} from '../../util/selectors';
import {useWaitingRoomPlacement} from '../incoming_call_modal/floating';

const WaitingRoomCard: React.FC<{participants: WaitingParticipant[]}> = ({participants}) => {
    const t = useT();
    const root = useOverlayRoot();
    const placement = useWaitingRoomPlacement();
    const hintId = useId();
    const count = participants.length;

    return ReactDOM.createPortal(
        <div
            data-testid='waiting-room-panel'
            role='region'
            aria-label={t({de: 'Warteraum', en: 'Waiting room'})}
            className='ot-waiting-room ot-surface ot-z-widget'
            style={{
                left: placement.left,
                bottom: placement.bottom,
                width: placement.width,
                maxHeight: placement.maxHeight,
            }}
        >
            <div
                aria-live='polite'
                className='ot-waiting-room__count'
            >
                {count === 1 ? t({de: '1 Person wartet auf Einlass', en: '1 person is waiting to join'}) : t({de: `${count} Personen warten auf Einlass`, en: `${count} people are waiting to join`})}
            </div>
            <div className='ot-waiting-room__list'>
                {participants.map((p) => (
                    <div
                        key={p.id}
                        className='ot-waiting-room__row'
                    >
                        <span className='ot-waiting-room__name'>{p.displayName}</span>
                        <button
                            type='button'
                            data-testid={`waiting-room-admit-${p.id}`}
                            className='btn btn-primary btn-sm ot-waiting-room__admit'
                            onClick={() => admitParticipant(p.id)}
                            aria-label={`${t({de: 'Einlassen', en: 'Admit'})}: ${p.displayName}`}
                        >
                            {t({de: 'Einlassen', en: 'Admit'})}
                        </button>
                    </div>
                ))}
            </div>
            {count > 1 && (
                <div className='ot-waiting-room__footer'>
                    <button
                        type='button'
                        data-testid='waiting-room-admit-all'
                        className='btn btn-tertiary btn-sm ot-waiting-room__admit-all'
                        onClick={() => admitAllWaiting()}
                        aria-describedby={hintId}
                    >
                        {t({de: 'Alle einlassen und Warteraum beenden', en: 'Admit everyone and stop waiting'})}
                    </button>
                    <p
                        id={hintId}
                        className='ot-waiting-room__hint'
                    >
                        {t({de: 'Später Kommende treten direkt bei.', en: 'Later arrivals join directly.'})}
                    </p>
                </div>
            )}
        </div>,
        root,
    );
};

// Root component: moderators see it whenever someone waits, also after a kick
// raised the waiting room in a room that started without one.
const WaitingRoomPanel: React.FC = () => {
    const status = useSelector(selectSessionStatus);
    const isHost = useSelector(selectIsHost);
    const channelType = useSelector(selectSessionChannelType);
    const participants = useSelector(selectWaitingParticipants);

    // A 1:1 DM ring is a direct invitation: its callee is admitted without the host ever seeing an admit row.
    if (status !== 'connected' || !isHost || channelType === 'D' || participants.length === 0) {
        return null;
    }
    return <WaitingRoomCard participants={participants}/>;
};

export default WaitingRoomPanel;
