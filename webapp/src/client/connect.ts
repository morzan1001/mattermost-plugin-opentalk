import type {Dispatch} from 'redux';

import {pluginURL, type ConnectMethod} from './rest';

import {noticeSet} from '../store/slice_notice';
import {t} from '../util/i18n';

// Call straight from a click handler: browsers block a window.open that follows an await.
export function startConnectFlow(dispatch: Dispatch, method: ConnectMethod): void {
    if (method === 'device') {
        dispatch(noticeSet({
            kind: 'info',
            message: t({de: 'Verbinde dein OpenTalk-Konto mit /opentalk connect, dann versuche es erneut.', en: 'Connect your OpenTalk account with /opentalk connect, then try again.'}),
        }));
        return;
    }
    window.open(pluginURL('/oauth/start'), '_blank', 'noopener');
    dispatch(noticeSet({
        kind: 'info',
        message: t({de: 'Verbinde dein OpenTalk-Konto im neuen Tab, dann erneut starten.', en: 'Connect your OpenTalk account in the new tab, then start again.'}),
    }));
}
