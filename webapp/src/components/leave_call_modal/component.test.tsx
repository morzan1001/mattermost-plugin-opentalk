import {fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import {LeaveCallModal} from './component';

import {useEscapeLayer} from '../../hooks/use_escape_layer';

function makeStore(locale = 'en') {
    return createStore(() => ({
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {u1: {locale}},
            },
        },
    }));
}

interface Props {
    open?: boolean;
    onClose?: () => void;
    onLeaveOnly?: () => void;
    onEndForAll?: () => void;
}

function renderModal({open = true, onClose = jest.fn(), onLeaveOnly = jest.fn(), onEndForAll = jest.fn()}: Props = {}, locale = 'en') {
    const view = render(
        <Provider store={makeStore(locale)}>
            <LeaveCallModal
                open={open}
                onClose={onClose}
                onLeaveOnly={onLeaveOnly}
                onEndForAll={onEndForAll}
            />
        </Provider>,
    );
    return {...view, onClose, onLeaveOnly, onEndForAll};
}

describe('LeaveCallModal', () => {
    it('renders nothing while closed', () => {
        renderModal({open: false});
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('opens a labelled dialog explaining the host choice and focuses Cancel', () => {
        renderModal();

        const dialog = screen.getByRole('dialog', {name: 'Leave or end call'});
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(screen.getByTestId('leave-call-modal')).toBe(dialog);
        expect(dialog).toHaveTextContent('You are the host. Do you want to remove only yourself or end the call for everyone?');
        expect(dialog).toHaveAttribute('aria-describedby', screen.getByText(/You are the host/).id);

        const cancel = screen.getByRole('button', {name: 'Cancel'});
        expect(cancel).toHaveClass('btn', 'btn-tertiary');
        expect(document.activeElement).toBe(cancel);
        expect(screen.getByRole('button', {name: 'Leave just for me'})).toHaveClass('btn', 'btn-secondary');
        expect(screen.getByRole('button', {name: 'End call for everyone'})).toHaveClass('btn', 'btn-danger');
    });

    it('uses the D2 wording in German', () => {
        renderModal({}, 'de');

        const dialog = screen.getByRole('dialog', {name: 'Anruf verlassen oder beenden'});
        expect(dialog).toHaveTextContent('Du bist Gastgeber. Möchtest du nur dich selbst entfernen oder den Anruf für alle beenden?');
        expect(screen.getByRole('button', {name: 'Nur mich verlassen'})).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Anruf für alle beenden'})).toBeInTheDocument();
    });

    it('traps Tab inside the dialog', () => {
        renderModal();
        const dialog = screen.getByRole('dialog');
        const close = screen.getByRole('button', {name: 'Close'});
        const last = screen.getByRole('button', {name: 'End call for everyone'});

        last.focus();
        fireEvent.keyDown(last, {key: 'Tab'});
        expect(document.activeElement).toBe(close);

        close.focus();
        fireEvent.keyDown(close, {key: 'Tab', shiftKey: true});
        expect(document.activeElement).toBe(last);
        expect(dialog).toContainElement(document.activeElement as HTMLElement);
    });

    it('closes on Escape without leaving or ending', () => {
        const {onClose, onLeaveOnly, onEndForAll} = renderModal();

        fireEvent.keyDown(window, {key: 'Escape'});

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onLeaveOnly).not.toHaveBeenCalled();
        expect(onEndForAll).not.toHaveBeenCalled();
    });

    it('forwards the chosen action', () => {
        const {onLeaveOnly, onEndForAll} = renderModal();

        fireEvent.click(screen.getByRole('button', {name: 'Leave just for me'}));
        fireEvent.click(screen.getByRole('button', {name: 'End call for everyone'}));

        expect(onLeaveOnly).toHaveBeenCalledTimes(1);
        expect(onEndForAll).toHaveBeenCalledTimes(1);
    });

    it('restores focus to the trigger when it closes', () => {
        const {rerender} = renderModal({open: false});
        const trigger = document.createElement('button');
        document.body.appendChild(trigger);
        trigger.focus();
        try {
            rerender(
                <Provider store={makeStore()}>
                    <LeaveCallModal
                        open={true}
                        onClose={jest.fn()}
                        onLeaveOnly={jest.fn()}
                        onEndForAll={jest.fn()}
                    />
                </Provider>,
            );
            expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Cancel'}));

            rerender(
                <Provider store={makeStore()}>
                    <LeaveCallModal
                        open={false}
                        onClose={jest.fn()}
                        onLeaveOnly={jest.fn()}
                        onEndForAll={jest.fn()}
                    />
                </Provider>,
            );
            expect(document.activeElement).toBe(trigger);
        } finally {
            trigger.remove();
        }
    });

    it('takes Escape precedence over the expanded view beneath it', () => {
        const collapse = jest.fn();
        const onClose = jest.fn();

        function Base() {
            useEscapeLayer(true, collapse);
            return null;
        }

        render(
            <Provider store={makeStore()}>
                <Base/>
                <LeaveCallModal
                    open={true}
                    onClose={onClose}
                    onLeaveOnly={jest.fn()}
                    onEndForAll={jest.fn()}
                />
            </Provider>,
        );

        fireEvent.keyDown(window, {key: 'Escape'});
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(collapse).not.toHaveBeenCalled();
    });
});
