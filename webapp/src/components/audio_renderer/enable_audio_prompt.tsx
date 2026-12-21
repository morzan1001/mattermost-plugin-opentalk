import type React from 'react';
import {useSelector} from 'react-redux';

import {resumeRemoteAudio} from '../../conference/controller';
import {useT} from '../../util/i18n';
import {selectAudioBlocked, selectSessionStatus} from '../../util/selectors';

export const EnableAudioPrompt: React.FC = () => {
    const t = useT();
    const blocked = useSelector(selectAudioBlocked);
    const status = useSelector(selectSessionStatus);

    if (!blocked || status !== 'connected') {
        return null;
    }

    return (
        <button
            type='button'
            data-testid='opentalk-enable-audio'
            onClick={resumeRemoteAudio}
            style={{
                pointerEvents: 'auto',
                padding: '10px 16px',
                borderRadius: 8,
                border: 'none',
                background: '#00B59C',
                color: 'white',
                cursor: 'pointer',
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSize: 13,
                fontWeight: 600,
                boxShadow: '0 8px 28px rgba(0,0,0,0.4)',
            }}
        >
            {t({de: 'Ton aktivieren', en: 'Enable audio'})}
        </button>
    );
};
