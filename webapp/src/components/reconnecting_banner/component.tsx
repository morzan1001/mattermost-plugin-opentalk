import type {ReactElement} from 'react';
import {useEffect, useState} from 'react';
import {useDispatch, useSelector} from 'react-redux';

import './component.css';

import type {GlobalState} from '@mattermost/types/store';

import {leaveActiveConference, retryFailedConference} from '../../conference/controller';
import {reconnectFailureCleared} from '../../store/slice_session';
import {useT} from '../../util/i18n';
import {selectReconnect, selectReconnectFailed} from '../../util/selectors';
import {Icon} from '../ui/icon';
import {Tooltip} from '../ui/tooltip';

function useReconnectState() {
    const active = useSelector((state: GlobalState) => selectReconnect(state).active);
    const attempt = useSelector((state: GlobalState) => selectReconnect(state).attempt);
    const maxAttempts = useSelector((state: GlobalState) => selectReconnect(state).maxAttempts);
    const retryAt = useSelector((state: GlobalState) => selectReconnect(state).retryAt);
    return {active, attempt, maxAttempts, retryAt};
}

function RetryWait({retryAt}: {retryAt: number}): ReactElement | null {
    const t = useT();
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        const id = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(id);
    }, []);

    const remaining = retryAt - now;
    if (remaining <= 0) {
        return null;
    }
    const retryIn = Math.ceil(remaining / 1000);
    return <span>{t({de: `Nächster Versuch in ${retryIn} s`, en: `Next attempt in ${retryIn} s`})}</span>;
}

const ReconnectingBanner: React.FC = () => {
    const dispatch = useDispatch();
    const t = useT();
    const {active, attempt, maxAttempts, retryAt} = useReconnectState();
    const failed = useSelector(selectReconnectFailed);

    if (failed) {
        return (
            <div
                data-testid='reconnecting-banner'
                role='status'
                className='ot-reconnecting-banner ot-z-widget'
            >
                <span className='ot-reconnecting-banner__text'>{t({de: 'Verbindung zum Anruf konnte nicht wiederhergestellt werden', en: 'Could not restore the call connection'})}</span>
                <Tooltip title={t({de: 'Erneut beitreten', en: 'Join again'})}>
                    <button
                        type='button'
                        data-testid='reconnecting-banner-retry'
                        className='btn btn-primary btn-sm'
                        onClick={() => retryFailedConference()}
                    >
                        {t({de: 'Erneut beitreten', en: 'Join again'})}
                    </button>
                </Tooltip>
                <Tooltip title={t({de: 'Verwerfen', en: 'Dismiss'})}>
                    <button
                        type='button'
                        data-testid='reconnecting-banner-dismiss'
                        className='btn btn-icon btn-sm'
                        aria-label={t({de: 'Verwerfen', en: 'Dismiss'})}
                        onClick={() => dispatch(reconnectFailureCleared())}
                    >
                        <Icon
                            name='close'
                            size={16}
                        />
                    </button>
                </Tooltip>
            </div>
        );
    }

    if (!active) {
        return null;
    }

    const scheduled = retryAt !== undefined;
    const nextAttempt = Math.min(maxAttempts, attempt + (scheduled ? 1 : 0));

    return (
        <div
            data-testid='reconnecting-banner'
            role='status'
            className='ot-reconnecting-banner ot-z-widget'
        >
            <span className='ot-reconnecting-banner__body'>
                <span className='ot-reconnecting-banner__text'>{t({de: 'Verbindung wird wiederhergestellt…', en: 'Restoring connection…'})}</span>
                <span className='ot-reconnecting-banner__meta'>
                    {nextAttempt > 0 && (
                        <span>{t({de: `Versuch ${nextAttempt} von ${maxAttempts}`, en: `Attempt ${nextAttempt} of ${maxAttempts}`})}</span>
                    )}
                    {retryAt !== undefined && (
                        <RetryWait
                            key={retryAt}
                            retryAt={retryAt}
                        />
                    )}
                </span>
            </span>
            <Tooltip title={t({de: 'Nicht mehr verbinden und den Anruf verlassen', en: 'Stop reconnecting and leave the call'})}>
                <button
                    type='button'
                    data-testid='reconnecting-banner-cancel'
                    className='btn btn-tertiary btn-sm'
                    onClick={() => leaveActiveConference()}
                >
                    {t({de: 'Abbrechen', en: 'Cancel'})}
                </button>
            </Tooltip>
        </div>
    );
};

export default ReconnectingBanner;
