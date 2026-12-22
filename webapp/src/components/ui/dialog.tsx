import type {ReactNode, RefObject} from 'react';
import {useId, useRef} from 'react';
import ReactDOM from 'react-dom';

import './dialog.css';

import {Icon} from './icon';

import {useEscapeLayer} from '../../hooks/use_escape_layer';
import {useFocusTrap} from '../../hooks/use_focus_trap';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import {useT} from '../../util/i18n';

export interface DialogProps {
    open: boolean;
    onClose: () => void;
    title: ReactNode;
    children?: ReactNode;
    footer?: ReactNode;
    width?: number;
    initialFocusRef?: RefObject<HTMLElement | null>;
    showCloseButton?: boolean;
    closeOnBackdropClick?: boolean;
    describedBy?: string;
    testId?: string;
    backdropTestId?: string;
    className?: string;
}

export function Dialog({
    open,
    onClose,
    title,
    children,
    footer,
    width,
    initialFocusRef,
    showCloseButton = true,
    closeOnBackdropClick = true,
    describedBy,
    testId,
    backdropTestId,
    className,
}: DialogProps): ReactNode {
    const t = useT();
    const titleId = useId();
    const dialogRef = useRef<HTMLDivElement>(null);
    const pressedBackdrop = useRef(false);
    const root = useOverlayRoot();

    useEscapeLayer(open, onClose);
    useFocusTrap(open, dialogRef, initialFocusRef);

    if (!open) {
        return null;
    }

    return ReactDOM.createPortal(
        <>
            <div
                className='ot-dialog-backdrop'
                data-testid={backdropTestId}
                onMouseDown={(e) => {
                    pressedBackdrop.current = e.target === e.currentTarget;
                }}
                onClick={(e) => {
                    if (closeOnBackdropClick && pressedBackdrop.current && e.target === e.currentTarget) {
                        onClose();
                    }
                    pressedBackdrop.current = false;
                }}
            />
            <div className='ot-dialog-positioner'>
                <div
                    ref={dialogRef}
                    className={className ? `ot-dialog ${className}` : 'ot-dialog'}
                    style={width ? {width: `${width}px`} : undefined}
                    role='dialog'
                    aria-modal={true}
                    aria-labelledby={titleId}
                    aria-describedby={describedBy}
                    tabIndex={-1}
                    data-testid={testId}
                >
                    <div className='ot-dialog__header'>
                        <h1
                            id={titleId}
                            className='ot-dialog__title'
                        >
                            {title}
                        </h1>
                    </div>
                    {showCloseButton && (
                        <button
                            type='button'
                            className='btn btn-icon ot-dialog__close'
                            onClick={onClose}
                            aria-label={t({de: 'Schließen', en: 'Close'})}
                        >
                            <Icon name='close'/>
                        </button>
                    )}
                    <div className='ot-dialog__body'>{children}</div>
                    {footer && <div className='ot-dialog__footer'>{footer}</div>}
                </div>
            </div>
        </>,
        root,
    );
}
