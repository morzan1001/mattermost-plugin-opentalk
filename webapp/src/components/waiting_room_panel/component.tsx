import type React from 'react';
import ReactDOM from 'react-dom';
import {useSelector} from 'react-redux';

import {admitAllWaiting, admitParticipant} from '../../conference/controller';
import type {WaitingParticipant} from '../../conference/signaling/conference_room';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {useT} from '../../util/i18n';
import {selectIsHost, selectSessionStatus, selectWaitingParticipants} from '../../util/selectors';

// Above the expanded view (9998) and the mini bar (9999).
const panelStyle: React.CSSProperties = {
    position: 'fixed',
    left: 16,
    bottom: 16,
    width: 300,
    maxWidth: 'calc(100vw - 32px)',
    zIndex: 10000,
    background: '#22293a',
    color: 'white',
    borderRadius: 10,
    boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
    padding: 12,
    fontFamily: 'Inter, system-ui, sans-serif',
    fontSize: 13,
};

const rowStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '4px 0',
};

const nameStyle: React.CSSProperties = {
    flex: 1,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
};

const admitButtonStyle: React.CSSProperties = {
    background: '#00B59C',
    color: 'white',
    border: 'none',
    borderRadius: 6,
    padding: '4px 10px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
};

const admitAllButtonStyle: React.CSSProperties = {
    ...admitButtonStyle,
    width: '100%',
    marginTop: 8,
    padding: '6px 10px',
    background: 'transparent',
    border: '1px solid rgba(255,255,255,0.2)',
};

const WaitingRoomCard: React.FC<{participants: WaitingParticipant[]}> = ({participants}) => {
    const t = useT();
    const root = useOverlayRoot();
    const count = participants.length;

    return ReactDOM.createPortal(
        <div
            data-testid='waiting-room-panel'
            role='region'
            aria-label={t({de: 'Warteraum', en: 'Waiting room'})}
            style={panelStyle}
        >
            <div
                aria-live='polite'
                style={{fontWeight: 600, marginBottom: 6}}
            >
                {count === 1 ? t({de: '1 Person wartet auf Einlass', en: '1 person is waiting to join'}) : t({de: `${count} Personen warten auf Einlass`, en: `${count} people are waiting to join`})}
            </div>
            <div style={{maxHeight: 200, overflowY: 'auto'}}>
                {participants.map((p) => (
                    <div
                        key={p.id}
                        style={rowStyle}
                    >
                        <span style={nameStyle}>{p.displayName}</span>
                        <button
                            type='button'
                            data-testid={`waiting-room-admit-${p.id}`}
                            style={admitButtonStyle}
                            onClick={() => admitParticipant(p.id)}
                        >
                            {t({de: 'Einlassen', en: 'Admit'})}
                        </button>
                    </div>
                ))}
            </div>
            {count > 1 && (
                <button
                    type='button'
                    data-testid='waiting-room-admit-all'
                    style={admitAllButtonStyle}
                    onClick={() => admitAllWaiting()}
                    title={t({de: 'Schaltet den Warteraum ab: Auch später Kommende treten direkt bei.', en: 'Turns the waiting room off: later arrivals join directly, too.'})}
                >
                    {t({de: 'Alle einlassen', en: 'Admit all'})}
                </button>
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
    const participants = useSelector(selectWaitingParticipants);

    if (status !== 'connected' || !isHost || participants.length === 0) {
        return null;
    }
    return <WaitingRoomCard participants={participants}/>;
};

export default WaitingRoomPanel;
