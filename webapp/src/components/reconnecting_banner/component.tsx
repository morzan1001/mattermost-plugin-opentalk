import type {ReactElement} from 'react';
import {useEffect, useState} from 'react';
import {useSelector, useStore} from 'react-redux';

import './component.css';

import type {GlobalState} from '@mattermost/types/store';

import {leaveActiveConference, retryFailedConference} from '../../conference/controller';
import {clearFailedOffer} from '../../conference/rejoin';
import {useT, type Translatable} from '../../util/i18n';
import {selectNotice, selectReconnect, selectReconnectFailed} from '../../util/selectors';
import {Icon} from '../ui/icon';
import {announce} from '../ui/live_region';
import {Tooltip} from '../ui/tooltip';

const RESTORING: Translatable = {de: 'Verbindung wird wiederhergestellt…', en: 'Restoring connection…'};
const RESTORE_FAILED: Translatable = {de: 'Verbindung zum Anruf konnte nicht wiederhergestellt werden', en: 'Could not restore the call connection'};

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
    const store = useStore();
    const t = useT();
    const {active, attempt, maxAttempts, retryAt} = useReconnectState();
    const failed = useSelector(selectReconnectFailed);
    const notice = useSelector(selectNotice);

    const rejoinNotice = notice.action === 'rejoin' ? notice.message : null;
    const failedText = rejoinNotice ?? t(RESTORE_FAILED);
    const scheduled = retryAt !== undefined;
    const nextAttempt = Math.min(maxAttempts, attempt + (scheduled ? 1 : 0));

    let announcement: string | null = null;
    if (failed) {
        announcement = failedText;
    } else if (active) {
        const restoring = t(RESTORING);
        const attemptLabel = t({de: `Versuch ${nextAttempt} von ${maxAttempts}`, en: `Attempt ${nextAttempt} of ${maxAttempts}`});
        announcement = nextAttempt > 0 ? `${restoring} ${attemptLabel}` : restoring;
    }

    // The visible countdown ticks every second, so only state and attempt changes are announced.
    useEffect(() => {
        if (announcement) {
            announce(announcement, {assertive: failed !== null});
        }
    }, [announcement, failed]);

    if (failed) {
        return (
            <div
                data-testid='reconnecting-banner'
                className='ot-reconnecting-banner ot-z-widget'
            >
                <span className='ot-reconnecting-banner__text'>{failedText}</span>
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
                        onClick={() => clearFailedOffer(store)}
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

    return (
        <div
            data-testid='reconnecting-banner'
            className='ot-reconnecting-banner ot-z-widget'
        >
            <span className='ot-reconnecting-banner__body'>
                <span className='ot-reconnecting-banner__text'>{t(RESTORING)}</span>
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
