import {render, screen, fireEvent, act} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import ScreenPickerModal from './component';

import type {DesktopSource} from '../../conference/livekit/desktop_capturer';

type PickerState = {open: boolean; sources: DesktopSource[]};
type PickerMock = {resolveScreenPicker: jest.Mock; fireState: (state: PickerState) => void};

// The screen_picker module uses module-level singletons. Reset between tests.
jest.mock('../../conference/livekit/screen_picker', () => {
    let mockCb: ((state: PickerState) => void) | null = null;
    return {
        subscribeScreenPicker: jest.fn((listener: (state: PickerState) => void) => {
            mockCb = listener;

            // Immediately call with closed state, matching real behaviour.
            listener({open: false, sources: []});
            return () => {
                mockCb = null;
            };
        }),
        resolveScreenPicker: jest.fn(),

        // Helper exposed only in tests to push state changes.
        fireState: (state: PickerState) => {
            if (mockCb) {
                mockCb(state);
            }
        },
    };
});

// Use requireMock to access the full mock including fireState helper.
const mockPicker = jest.requireMock<PickerMock>('../../conference/livekit/screen_picker');

function makeStore() {
    return createStore(() => ({
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {u1: {locale: 'en'}},
            },
        },
    }));
}

function renderModal() {
    const store = makeStore();
    return render(
        <Provider store={store}>
            <ScreenPickerModal/>
        </Provider>,
    );
}

function openWith(sources: DesktopSource[]) {
    act(() => {
        mockPicker.fireState({open: true, sources});
    });
}

describe('ScreenPickerModal', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('renders nothing when the picker is closed', () => {
        renderModal();
        expect(screen.queryByTestId('screen-picker-modal')).toBeNull();
    });

    it('opens a labelled modal dialog with single-named source tiles and their thumbnails hidden from assistive tech', () => {
        renderModal();
        openWith([
            {id: 'screen:0:0', name: 'Entire Screen', thumbnailURL: ''},
            {id: 'window:1:0', name: 'Terminal', thumbnailURL: 'data:image/png;base64,abc'},
        ]);

        const dialog = screen.getByRole('dialog', {name: 'Select screen or window'});
        expect(dialog).toBe(screen.getByTestId('screen-picker-modal'));
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(document.activeElement).toBe(dialog);

        const close = screen.getByRole('button', {name: 'Close'});
        expect(close).toHaveClass('btn', 'btn-icon', 'ot-dialog__close');
        expect(close.querySelector('i')).toHaveClass('icon', 'icon-close');
        expect(close.querySelector('i')).toHaveAttribute('aria-hidden', 'true');

        const terminalTile = screen.getByTestId('screen-picker-tile-window:1:0');
        expect(terminalTile).toHaveAccessibleName('Terminal');
        const thumb = terminalTile.querySelector('img');
        expect(thumb).toHaveAttribute('alt', '');
        expect(screen.getByTestId('screen-picker-tile-screen:0:0')).toHaveAccessibleName('Entire Screen');
    });

    it('selects a source and resolves it with Share', () => {
        renderModal();
        openWith([
            {id: 'screen:0:0', name: 'Screen', thumbnailURL: ''},
            {id: 'window:1:0', name: 'Terminal', thumbnailURL: ''},
        ]);

        const share = screen.getByTestId('screen-picker-share');
        expect(share).toBeDisabled();

        fireEvent.click(screen.getByTestId('screen-picker-tile-screen:0:0'));
        expect(screen.getByTestId('screen-picker-tile-screen:0:0')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('screen-picker-tile-window:1:0')).toHaveAttribute('aria-pressed', 'false');
        expect(share).toBeEnabled();

        fireEvent.click(share);
        expect(mockPicker.resolveScreenPicker).toHaveBeenCalledWith('screen:0:0');
    });

    it('resolves a double-clicked tile directly', () => {
        renderModal();
        openWith([{id: 'screen:0:0', name: 'Screen', thumbnailURL: ''}]);

        fireEvent.doubleClick(screen.getByTestId('screen-picker-tile-screen:0:0'));
        expect(mockPicker.resolveScreenPicker).toHaveBeenCalledWith('screen:0:0');
    });

    it('cancels with Cancel, Close and Escape', () => {
        renderModal();
        openWith([{id: 'screen:0:0', name: 'Screen', thumbnailURL: ''}]);

        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(mockPicker.resolveScreenPicker).toHaveBeenLastCalledWith(null);

        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(mockPicker.resolveScreenPicker).toHaveBeenLastCalledWith(null);

        fireEvent.keyDown(window, {key: 'Escape'});
        expect(mockPicker.resolveScreenPicker).toHaveBeenLastCalledWith(null);
        expect(mockPicker.resolveScreenPicker).toHaveBeenCalledTimes(3);
    });

    it('drops the selection when the picker reopens with other sources', () => {
        renderModal();
        openWith([{id: 'screen:0:0', name: 'Screen', thumbnailURL: ''}]);
        fireEvent.click(screen.getByTestId('screen-picker-tile-screen:0:0'));
        expect(screen.getByTestId('screen-picker-share')).toBeEnabled();

        act(() => {
            mockPicker.fireState({open: false, sources: []});
        });
        openWith([{id: 'window:2:0', name: 'Browser', thumbnailURL: ''}]);

        expect(screen.getByTestId('screen-picker-share')).toBeDisabled();
        expect(mockPicker.resolveScreenPicker).not.toHaveBeenCalled();
    });

    it('tells when there is nothing to share', () => {
        renderModal();
        openWith([]);
        expect(screen.getByTestId('screen-picker-modal')).toHaveTextContent('No screens or windows available.');
        expect(screen.getByTestId('screen-picker-share')).toBeDisabled();
    });
});
