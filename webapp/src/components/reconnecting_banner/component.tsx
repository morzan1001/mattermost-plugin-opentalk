import type React from 'react';
import {useSelector} from 'react-redux';

import {leaveActiveConference} from '../../conference/controller';
import {useT} from '../../util/i18n';
import {selectReconnectAttempt} from '../../util/selectors';

const bannerStyle: React.CSSProperties = {
    position: 'fixed',
    bottom: 24,
    left: '50%',
    transform: 'translateX(-50%)',
    background: '#1c2230',
    color: 'white',
    padding: '8px 14px',
    borderRadius: 999,
    boxShadow: '0 8px 28px rgba(0,0,0,0.35)',
    fontFamily: 'Inter, system-ui, sans-serif',
    fontSize: 13,
    maxWidth: '90vw',
    display: 'flex',
    alignItems: 'center',
    gap: 12,
};

const cancelStyle: React.CSSProperties = {
    background: 'transparent',
    color: 'white',
    border: '1px solid rgba(255,255,255,0.3)',
    borderRadius: 999,
    padding: '4px 12px',
    fontSize: 13,
    cursor: 'pointer',
};

const ReconnectingBanner: React.FC = () => {
    const t = useT();
    const attempt = useSelector(selectReconnectAttempt);

    if (attempt <= 0) {
        return null;
    }

    return (
        <div
            data-testid='reconnecting-banner'
            role='status'
            className='ot-z-widget'
            style={bannerStyle}
        >
            <span>{t({de: 'Verbindung wird wiederhergestellt …', en: 'Restoring connection…'})}</span>
            <button
                type='button'
                data-testid='reconnecting-banner-cancel'
                onClick={() => leaveActiveConference()}
                title={t({de: 'Nicht mehr verbinden und das Meeting verlassen', en: 'Stop reconnecting and leave the meeting'})}
                style={cancelStyle}
            >
                {t({de: 'Abbrechen', en: 'Cancel'})}
            </button>
        </div>
    );
};

export default ReconnectingBanner;
