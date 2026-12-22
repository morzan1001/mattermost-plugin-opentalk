import type React from 'react';
import {useId, useRef} from 'react';

import './component.css';

import {useT} from '../../util/i18n';
import {Dialog} from '../ui/dialog';

export interface LeaveCallModalProps {
    open: boolean;
    onClose: () => void;
    onLeaveOnly: () => void;
    onEndForAll: () => void;
}

export const LeaveCallModal: React.FC<LeaveCallModalProps> = ({open, onClose, onLeaveOnly, onEndForAll}) => {
    const t = useT();
    const cancelRef = useRef<HTMLButtonElement>(null);
    const copyId = useId();

    return (
        <Dialog
            open={open}
            onClose={onClose}
            title={t({de: 'Anruf verlassen oder beenden', en: 'Leave or end call'})}
            describedBy={copyId}
            width={512}
            initialFocusRef={cancelRef}
            testId='leave-call-modal'
            footer={(
                <>
                    <button
                        ref={cancelRef}
                        type='button'
                        className='btn btn-tertiary'
                        onClick={onClose}
                    >
                        {t({de: 'Abbrechen', en: 'Cancel'})}
                    </button>
                    <button
                        type='button'
                        className='btn btn-secondary'
                        onClick={onLeaveOnly}
                    >
                        {t({de: 'Nur mich verlassen', en: 'Leave just for me'})}
                    </button>
                    <button
                        type='button'
                        className='btn btn-danger'
                        onClick={onEndForAll}
                    >
                        {t({de: 'Anruf für alle beenden', en: 'End call for everyone'})}
                    </button>
                </>
            )}
        >
            <p
                id={copyId}
                className='ot-leave-call__copy'
            >
                {t({
                    de: 'Du bist Gastgeber. Möchtest du nur dich selbst entfernen oder den Anruf für alle beenden?',
                    en: 'You are the host. Do you want to remove only yourself or end the call for everyone?',
                })}
            </p>
        </Dialog>
    );
};
