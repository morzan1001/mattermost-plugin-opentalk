import type React from 'react';
import {useEffect, useId, useLayoutEffect, useRef} from 'react';
import ReactDOM from 'react-dom';
import {useSelector} from 'react-redux';

import './component.css';

import {admitAllWaiting, admitParticipant} from '../../conference/controller';
import type {WaitingParticipant} from '../../conference/signaling/conference_room';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {useT} from '../../util/i18n';
import {selectIsHost, selectSessionStatus, selectWaitingParticipants} from '../../util/selectors';
import {useWaitingRoomPlacement} from '../incoming_call_modal/floating';
import {clearWaitingRectVars, publishWaitingRect, type OverlayRect} from '../incoming_call_modal/overlay_layout';

const WaitingRoomCard: React.FC<{participants: WaitingParticipant[]}> = ({participants}) => {
    const t = useT();
    const root = useOverlayRoot();
    const placement = useWaitingRoomPlacement();
    const hintId = useId();
    const count = participants.length;
    const panelRef = useRef<HTMLDivElement | null>(null);
    const publishedRef = useRef<OverlayRect | null>(null);

    // The ring stack reserves the panel's live box so a coexisting switch prompt stays clear.
    useLayoutEffect(() => {
        const panel = panelRef.current;
        const rect = panel?.getBoundingClientRect() ?? null;
        const next = rect && rect.width > 0 && rect.height > 0 ? {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
        } : null;
        const prev = publishedRef.current;
        if (!prev && !next) {
            return;
        }
        if (prev && next && prev.left === next.left && prev.right === next.right && prev.top === next.top && prev.bottom === next.bottom) {
            return;
        }
        publishedRef.current = next;
        publishWaitingRect(document.documentElement.style, next);
    });
    useEffect(() => () => clearWaitingRectVars(document.documentElement.style), []);

    return ReactDOM.createPortal(
        <div
            ref={panelRef}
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

// Root component: moderators see it whenever someone waits, also after a kick raised the waiting room in a direct-access room.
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
