import type React from 'react';
import {useEffect} from 'react';
import {useSelector} from 'react-redux';

import './enable_audio_prompt.css';

import {resumeRemoteAudio} from '../../conference/controller';
import {useT} from '../../util/i18n';
import {selectAudioBlocked, selectSessionStatus} from '../../util/selectors';
import {Icon} from '../ui/icon';
import {announce} from '../ui/live_region';
import {Tooltip} from '../ui/tooltip';

export const EnableAudioPrompt: React.FC = () => {
    const t = useT();
    const blocked = useSelector(selectAudioBlocked);
    const status = useSelector(selectSessionStatus);
    const message = (blocked && status === 'connected') ? t({de: 'Dein Browser blockiert die Audioausgabe.', en: 'Your browser is blocking audio playback.'}) : null;

    useEffect(() => {
        if (message) {
            announce(message);
        }
    }, [message]);

    if (!message) {
        return null;
    }

    return (
        <div className='ot-enable-audio'>
            <span className='ot-enable-audio__text'>{message}</span>
            <Tooltip title={t({de: 'Ton aktivieren', en: 'Enable audio'})}>
                <button
                    type='button'
                    data-testid='opentalk-enable-audio'
                    className='btn btn-primary btn-sm'
                    onClick={resumeRemoteAudio}
                >
                    <Icon
                        name='volume-high'
                        size={12}
                    />
                    <span>{t({de: 'Ton aktivieren', en: 'Enable audio'})}</span>
                </button>
            </Tooltip>
        </div>
    );
};
