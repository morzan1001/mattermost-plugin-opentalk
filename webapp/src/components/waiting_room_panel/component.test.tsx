import {act, fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import WaitingRoomPanel from './component';

import {admitAllWaiting, admitParticipant} from '../../conference/controller';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

jest.mock('../../conference/controller', () => ({
    admitParticipant: jest.fn(),
    admitAllWaiting: jest.fn(),
}));

const waiting = [
    {id: 'g1', displayName: 'Guest One'},
    {id: 'g2', displayName: 'Guest Two'},
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function renderPanel(session: any, participants = waiting) {
    const store = createStore(() => ({
        [PLUGIN_STATE_KEY]: {
            session: {status: 'connected', isHost: true, ...session},
            waitingRoom: {participants},
        },
    }));
    return render(
        <Provider store={store}>
            <WaitingRoomPanel/>
        </Provider>,
    );
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('WaitingRoomPanel', () => {
    it('lists everyone waiting and admits a single participant', () => {
        renderPanel({});
        const panel = screen.getByTestId('waiting-room-panel');
        expect(panel).toHaveClass('ot-z-widget');
        expect(panel).toHaveTextContent('2 people are waiting to join');
        expect(panel).toHaveTextContent('Guest One');
        expect(panel).toHaveTextContent('Guest Two');

        fireEvent.click(screen.getByTestId('waiting-room-admit-g2'));
        expect(admitParticipant).toHaveBeenCalledWith('g2');
    });

    it('admits everyone at once and explains that the waiting room turns off', () => {
        renderPanel({});
        const button = screen.getByTestId('waiting-room-admit-all');
        expect(button).toHaveAttribute('title', 'Turns the waiting room off: later arrivals join directly, too.');
        fireEvent.click(button);
        expect(admitAllWaiting).toHaveBeenCalledTimes(1);
    });

    it('offers no admit-all for a single waiting participant', () => {
        renderPanel({}, [waiting[0]]);
        expect(screen.getByTestId('waiting-room-panel')).toHaveTextContent('1 person is waiting to join');
        expect(screen.queryByTestId('waiting-room-admit-all')).not.toBeInTheDocument();
    });

    it.each([
        ['nobody waits', {}, []],
        ['the viewer is no moderator', {isHost: false}, waiting],
        ['the call is not joined yet', {status: 'waiting'}, waiting],
    ])('renders nothing when %s', (_name, session, participants) => {
        renderPanel(session, participants);
        expect(screen.queryByTestId('waiting-room-panel')).not.toBeInTheDocument();
    });

    it('moves into the fullscreen element so it stays visible there', () => {
        const fullscreenTarget = document.createElement('div');
        document.body.appendChild(fullscreenTarget);
        renderPanel({});
        expect(screen.getByTestId('waiting-room-panel').parentElement).toBe(document.body);

        Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => fullscreenTarget});
        try {
            act(() => {
                document.dispatchEvent(new Event('fullscreenchange'));
            });
            expect(screen.getByTestId('waiting-room-panel').parentElement).toBe(fullscreenTarget);
        } finally {
            Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => null});
            fullscreenTarget.remove();
        }
    });
});
