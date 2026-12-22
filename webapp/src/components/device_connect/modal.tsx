import type React from 'react';
import {useCallback, useEffect, useRef} from 'react';
import ReactDOM from 'react-dom';
import {useDispatch, useSelector} from 'react-redux';

import {DeviceConnectPanel} from './panel';

import {useEscapeLayer} from '../../hooks/use_escape_layer';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {deviceConnectClosed} from '../../store/slice_device_connect';
import {useT} from '../../util/i18n';
import {selectConnectMethod, selectDeviceConnectOpen} from '../../util/selectors';

const TITLE_ID = 'opentalk-device-connect-title';

// Persistent root component: the panel, which requests the code, mounts only while the dialog is open.
const DeviceConnectModal: React.FC = () => {
    const dispatch = useDispatch();
    const t = useT();
    const open = useSelector(selectDeviceConnectOpen);
    const method = useSelector(selectConnectMethod);

    // A reconnect offered during a fullscreen call must show inside the fullscreen view.
    const root = useOverlayRoot();

    const close = useCallback(() => dispatch(deviceConnectClosed()), [dispatch]);
    useEscapeLayer(open, close);

    // A drag that starts in the dialog, such as selecting the code, must not end as a backdrop click.
    const pressedBackdrop = useRef(false);

    const dialogRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const previous = document.activeElement;
        dialogRef.current?.focus();
        return () => {
            if (previous instanceof HTMLElement) {
                previous.focus();
            }
        };
    }, [open]);

    if (!open) {
        return null;
    }

    return ReactDOM.createPortal(
        <div
            data-testid='opentalk-device-connect-backdrop'
            className='ot-z-dialog'
            onMouseDown={(e) => {
                pressedBackdrop.current = e.target === e.currentTarget;
            }}
            onClick={(e) => {
                if (pressedBackdrop.current && e.target === e.currentTarget) {
                    close();
                }
            }}
            style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0, 0, 0, 0.64)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
            }}
        >
            <div
                ref={dialogRef}
                role='dialog'
                aria-modal={true}
                aria-labelledby={TITLE_ID}
                tabIndex={-1}
                style={{
                    outline: 'none',
                    position: 'relative',
                    width: 'min(520px, calc(100vw - 40px))',
                    maxHeight: 'calc(100vh - 40px)',
                    overflowY: 'auto',
                    boxSizing: 'border-box',
                    padding: '24px 32px',
                    borderRadius: 12,
                    border: '1px solid rgba(var(--center-channel-color-rgb), 0.16)',
                    background: 'var(--center-channel-bg)',
                    color: 'var(--center-channel-color)',
                    boxShadow: 'var(--elevation-6)',
                    fontSize: 14,
                    lineHeight: '20px',
                }}
            >
                <h1
                    id={TITLE_ID}
                    style={{margin: '0 40px 16px 0', fontFamily: 'Metropolis, sans-serif', fontSize: 22, lineHeight: '28px', fontWeight: 600}}
                >
                    {t({de: 'OpenTalk-Konto verbinden', en: 'Connect your OpenTalk account'})}
                </h1>
                <button
                    type='button'
                    className='btn btn-icon btn-sm'
                    onClick={close}
                    aria-label={t({de: 'Schließen', en: 'Close'})}
                    style={{position: 'absolute', top: 20, right: 20}}
                >
                    <i className='icon icon-close'/>
                </button>
                <DeviceConnectPanel
                    offerBrowser={method === 'both'}
                    onClose={close}
                />
            </div>
        </div>,
        root,
    );
};

export default DeviceConnectModal;
