import {fireEvent, render, screen} from '@testing-library/react';
import type {ReactElement} from 'react';
import {useRef} from 'react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import {Dialog} from './dialog';

import {useEscapeLayer} from '../../hooks/use_escape_layer';

const store = createStore(() => ({
    entities: {
        users: {
            currentUserId: 'u1',
            profiles: {u1: {locale: 'en'}},
        },
    },
}));

function renderWithStore(ui: ReactElement) {
    return render(<Provider store={store}>{ui}</Provider>);
}

function pressTab(shiftKey = false): void {
    fireEvent.keyDown(document.activeElement ?? document.body, {key: 'Tab', shiftKey});
}

function BaseLayer({onEscape}: {onEscape: () => void}) {
    useEscapeLayer(true, onEscape);
    return <div data-testid='base-layer'/>;
}

describe('Dialog', () => {
    it('renders nothing while closed', () => {
        renderWithStore(
            <Dialog
                open={false}
                onClose={jest.fn()}
                title='Leave call'
            >
                {'Body'}
            </Dialog>,
        );

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('renders a labelled modal with header, close button, body and footer', () => {
        const onClose = jest.fn();
        renderWithStore(
            <Dialog
                open={true}
                onClose={onClose}
                title='Leave call'
                describedBy='leave-copy'
                footer={<button type='button'>{'End call for everyone'}</button>}
            >
                <p id='leave-copy'>{'Are you sure?'}</p>
            </Dialog>,
        );

        const dialog = screen.getByRole('dialog', {name: 'Leave call'});
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(dialog).toHaveAttribute('aria-describedby', 'leave-copy');
        expect(screen.getByRole('heading', {name: 'Leave call'})).toHaveAttribute('id', dialog.getAttribute('aria-labelledby'));
        expect(document.activeElement).toBe(dialog);

        const close = screen.getByRole('button', {name: 'Close'});
        expect(close).toHaveClass('btn', 'btn-icon', 'ot-dialog__close');
        fireEvent.click(close);
        expect(onClose).toHaveBeenCalledTimes(1);

        expect(screen.getByRole('button', {name: 'End call for everyone'})).toBeInTheDocument();
    });

    it('closes on Escape and focuses the initial control when given', () => {
        const onClose = jest.fn();

        function WithInitialFocus() {
            const cancel = useRef<HTMLButtonElement>(null);
            return (
                <Dialog
                    open={true}
                    onClose={onClose}
                    title='Leave call'
                    initialFocusRef={cancel}
                    footer={(
                        <button
                            ref={cancel}
                            type='button'
                        >
                            {'Cancel'}
                        </button>
                    )}
                >
                    {'Body'}
                </Dialog>
            );
        }

        renderWithStore(<WithInitialFocus/>);
        const cancel = screen.getByRole('button', {name: 'Cancel'});
        expect(document.activeElement).toBe(cancel);

        fireEvent.keyDown(cancel, {key: 'Escape'});
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('traps Tab focus inside the dialog', () => {
        renderWithStore(
            <Dialog
                open={true}
                onClose={jest.fn()}
                title='Leave call'
                footer={(
                    <>
                        <button type='button'>{'Cancel'}</button>
                        <button type='button'>{'Leave'}</button>
                    </>
                )}
            >
                <button type='button'>{'Action'}</button>
            </Dialog>,
        );
        const dialog = screen.getByRole('dialog');
        const close = screen.getByRole('button', {name: 'Close'});
        const last = screen.getByRole('button', {name: 'Leave'});

        expect(document.activeElement).toBe(dialog);

        pressTab();
        expect(document.activeElement).toBe(close);

        pressTab(true);
        expect(document.activeElement).toBe(last);

        pressTab();
        expect(document.activeElement).toBe(close);

        last.focus();
        pressTab();
        expect(document.activeElement).toBe(close);
    });

    it('restores focus to the trigger when it closes', () => {
        function Harness({open}: {open: boolean}) {
            return (
                <>
                    <button type='button'>{'Trigger'}</button>
                    <Dialog
                        open={open}
                        onClose={jest.fn()}
                        title='Leave call'
                    >
                        {'Body'}
                    </Dialog>
                </>
            );
        }

        const view = renderWithStore(<Harness open={false}/>);
        const trigger = screen.getByRole('button', {name: 'Trigger'});
        trigger.focus();

        view.rerender(<Provider store={store}><Harness open={true}/></Provider>);
        expect(document.activeElement).toBe(screen.getByRole('dialog'));

        view.rerender(<Provider store={store}><Harness open={false}/></Provider>);
        expect(document.activeElement).toBe(trigger);
    });

    it('takes Escape precedence over layers opened before it', () => {
        const outer = jest.fn();
        const inner = jest.fn();

        renderWithStore(
            <>
                <BaseLayer onEscape={outer}/>
                <Dialog
                    open={true}
                    onClose={inner}
                    title='Top'
                >
                    {'Body'}
                </Dialog>
            </>,
        );

        fireEvent.keyDown(window, {key: 'Escape'});
        expect(inner).toHaveBeenCalledTimes(1);
        expect(outer).not.toHaveBeenCalled();
    });

    it('closes on a backdrop click that started on the backdrop', () => {
        const onClose = jest.fn();
        renderWithStore(
            <Dialog
                open={true}
                onClose={onClose}
                title='Leave call'
                backdropTestId='backdrop'
            >
                {'Body'}
            </Dialog>,
        );
        const backdrop = screen.getByTestId('backdrop');
        const dialog = screen.getByRole('dialog');

        fireEvent.mouseDown(dialog);
        fireEvent.click(backdrop);
        expect(onClose).not.toHaveBeenCalled();

        fireEvent.mouseDown(backdrop);
        fireEvent.click(backdrop);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('can hide the close button and ignore backdrop clicks', () => {
        const onClose = jest.fn();
        renderWithStore(
            <Dialog
                open={true}
                onClose={onClose}
                title='Consent'
                showCloseButton={false}
                closeOnBackdropClick={false}
                backdropTestId='backdrop'
            >
                {'Body'}
            </Dialog>,
        );

        expect(screen.queryByRole('button', {name: 'Close'})).not.toBeInTheDocument();
        const backdrop = screen.getByTestId('backdrop');
        fireEvent.mouseDown(backdrop);
        fireEvent.click(backdrop);
        expect(onClose).not.toHaveBeenCalled();
    });
});
