import type React from 'react';
import {useState} from 'react';
import {useDispatch, useSelector} from 'react-redux';

import {startConnectFlow} from '../../client/connect';
import {useT} from '../../util/i18n';
import {selectConnectMethod, selectOAuthConnection, selectOAuthEmail} from '../../util/selectors';
import {DeviceConnectPanel} from '../device_connect/panel';

// The code shows inline: the settings modal keeps the focus to itself, which a second dialog would fight.
export const ConnectionSettingsSection: React.FC = () => {
    const t = useT();
    const dispatch = useDispatch();
    const connection = useSelector(selectOAuthConnection);
    const email = useSelector(selectOAuthEmail);
    const method = useSelector(selectConnectMethod);
    const [connecting, setConnecting] = useState(false);

    let status: string;
    if (connection === 'connected') {
        status = email ? t({de: `Verbunden als ${email}`, en: `Connected as ${email}`}) : t({de: 'Verbunden', en: 'Connected'});
    } else if (connection === 'disconnected') {
        status = t({de: 'Nicht verbunden', en: 'Not connected'});
    } else {
        status = t({de: 'Verbindungsstatus unbekannt', en: 'Connection status unknown'});
    }

    const onConnect = () => {
        if (method === 'browser') {
            startConnectFlow(dispatch, method);
            return;
        }
        setConnecting(true);
    };

    // Mattermost renders a custom section without its registered title.
    return (
        <div
            className='ot-surface'
            style={{padding: '12px 0', display: 'flex', flexDirection: 'column', gap: 12}}
        >
            <div style={{display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap'}}>
                <div style={{display: 'flex', flexDirection: 'column', gap: 2}}>
                    <span style={{fontWeight: 600}}>{t({de: 'OpenTalk-Konto', en: 'OpenTalk account'})}</span>
                    <span
                        data-testid='opentalk-connection-status'
                        style={{color: 'rgba(var(--center-channel-color-rgb), 0.75)'}}
                    >
                        {status}
                    </span>
                </div>
                {!connecting && (
                    <button
                        type='button'
                        className='btn btn-tertiary btn-sm'
                        style={{marginLeft: 'auto'}}
                        onClick={onConnect}
                    >
                        {connection === 'connected' ? t({de: 'Neu verbinden', en: 'Reconnect'}) : t({de: 'Verbinden', en: 'Connect'})}
                    </button>
                )}
            </div>
            {connecting && (
                <DeviceConnectPanel
                    offerBrowser={method === 'both'}
                    onClose={() => setConnecting(false)}
                />
            )}
        </div>
    );
};
