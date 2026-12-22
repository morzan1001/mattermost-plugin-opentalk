import type React from 'react';
import {useCallback} from 'react';
import {useDispatch, useSelector} from 'react-redux';

import {DeviceConnectPanel} from './panel';

import {deviceConnectClosed} from '../../store/slice_device_connect';
import {useT} from '../../util/i18n';
import {selectConnectMethod, selectDeviceConnectOpen} from '../../util/selectors';
import {Dialog} from '../ui/dialog';

// Persistent root component: the panel, which requests the code, mounts only while the dialog is open.
const DeviceConnectModal: React.FC = () => {
    const dispatch = useDispatch();
    const t = useT();
    const open = useSelector(selectDeviceConnectOpen);
    const method = useSelector(selectConnectMethod);
    const close = useCallback(() => dispatch(deviceConnectClosed()), [dispatch]);

    return (
        <Dialog
            open={open}
            onClose={close}
            title={t({de: 'OpenTalk-Konto verbinden', en: 'Connect your OpenTalk account'})}
            width={520}
            testId='opentalk-device-connect-modal'
            backdropTestId='opentalk-device-connect-backdrop'
        >
            <DeviceConnectPanel
                offerBrowser={method === 'both'}
                onClose={close}
            />
        </Dialog>
    );
};

export default DeviceConnectModal;
