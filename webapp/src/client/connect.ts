import type {Dispatch} from 'redux';

import {pluginURL, type ConnectMethod} from './rest';

import {deviceConnectOpened} from '../store/slice_device_connect';
import {noticeCleared, noticeSet} from '../store/slice_notice';
import {t} from '../util/i18n';

// Call straight from a click handler: browsers block a window.open that follows an await.
export function startConnectFlow(dispatch: Dispatch, method: ConnectMethod): void {
    if (method === 'browser') {
        openBrowserSignIn(dispatch);
        return;
    }

    // The notice sits above dialogs; one that offered this connect has done its job.
    dispatch(noticeCleared());
    dispatch(deviceConnectOpened());
}

export function openBrowserSignIn(dispatch: Dispatch): void {
    window.open(pluginURL('/oauth/start'), '_blank', 'noopener');
    dispatch(noticeSet({
        kind: 'info',
        message: t({de: 'Verbinde dein OpenTalk-Konto im neuen Tab und versuche es dann erneut.', en: 'Connect your OpenTalk account in the new tab, then try again.'}),
    }));
}
