import type React from 'react';
import {useEffect} from 'react';
import {useDispatch, useSelector} from 'react-redux';

import './component.css';

import {startConnectFlow} from '../../client/connect';
import {retryFailedConference} from '../../conference/controller';
import {noticeCleared} from '../../store/slice_notice';
import {useT} from '../../util/i18n';
import {selectConnectMethod, selectNotice, selectOAuthConnection} from '../../util/selectors';
import {Icon} from '../ui/icon';
import {Tooltip} from '../ui/tooltip';

// Persistent root component: surfaces transient plugin notices (join failures,
// create errors) that would otherwise be swallowed when the widget tears down
// to idle. Info notices auto-dismiss; errors stay until dismissed.
const NoticeBanner: React.FC = () => {
    const dispatch = useDispatch();
    const t = useT();
    const notice = useSelector(selectNotice);
    const connectMethod = useSelector(selectConnectMethod);
    const connected = useSelector(selectOAuthConnection) === 'connected';

    useEffect(() => {
        if (!notice.message || notice.kind !== 'info') {
            return undefined;
        }
        const id = window.setTimeout(() => dispatch(noticeCleared()), 6000);
        return () => window.clearTimeout(id);

        // seq changes on every fresh notice, restarting the timer.
    }, [notice.seq, notice.message, notice.kind, dispatch]);

    if (!notice.message) {
        return null;
    }

    const isError = notice.kind === 'error';

    return (
        <div
            data-testid='opentalk-notice-banner'
            role={isError ? 'alert' : 'status'}
            className={isError ? 'ot-notice-banner ot-notice-banner--error' : 'ot-notice-banner ot-notice-banner--info'}
        >
            <span className='ot-notice-banner__message'>{notice.message}</span>
            {notice.action === 'connect' && !connected && (
                <button
                    type='button'
                    data-testid='opentalk-notice-connect'
                    className='btn btn-primary btn-sm'
                    onClick={() => startConnectFlow(dispatch, connectMethod)}
                >
                    {t({de: 'Neu verbinden', en: 'Reconnect'})}
                </button>
            )}
            {notice.action === 'rejoin' && (
                <button
                    type='button'
                    data-testid='opentalk-notice-rejoin'
                    className='btn btn-primary btn-sm'
                    onClick={() => retryFailedConference()}
                >
                    {t({de: 'Erneut beitreten', en: 'Join again'})}
                </button>
            )}
            <Tooltip title={t({de: 'Verwerfen', en: 'Dismiss'})}>
                <button
                    type='button'
                    className='btn btn-icon btn-sm ot-notice-banner__dismiss'
                    onClick={() => dispatch(noticeCleared())}
                    aria-label={t({de: 'Verwerfen', en: 'Dismiss'})}
                >
                    <Icon
                        name='close'
                        size={16}
                    />
                </button>
            </Tooltip>
        </div>
    );
};

export default NoticeBanner;
