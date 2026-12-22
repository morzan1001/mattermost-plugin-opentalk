import {act, fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({
    admitParticipant: jest.fn(),
    admitAllWaiting: jest.fn(),
}));

import WaitingRoomPanel from './component';

import {admitAllWaiting, admitParticipant} from '../../conference/controller';
import {PLUGIN_STATE_KEY} from '../../util/selectors';
import {FLOATING_GAP, WIDGET_CORNER_BOTTOM, WIDGET_DEFAULT_HEIGHT, WIDGET_DEFAULT_WIDTH, waitingRoomPlacement} from '../incoming_call_modal/floating';

const waiting = [
    {id: 'g1', displayName: 'Guest One'},
    {id: 'g2', displayName: 'Guest Two'},
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function renderPanel(session: any, participants = waiting, locale = 'en') {
    const channelID = session.channelID ?? 'ch-1';
    const channelType = session.channelType ?? 'O';
    const store = createStore(() => ({
        entities: {
            users: {currentUserId: 'u1', profiles: {u1: {locale}}},
            channels: {channels: {[channelID]: {id: channelID, type: channelType}}},
        },
        [PLUGIN_STATE_KEY]: {
            session: {status: 'connected', isHost: true, channelID, ...session},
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
    it('lists everyone waiting and admits a single participant by name', () => {
        renderPanel({});
        const panel = screen.getByTestId('waiting-room-panel');
        expect(panel).toHaveClass('ot-z-widget', 'ot-surface');
        expect(panel).toHaveRole('region');
        expect(panel).toHaveAccessibleName('Waiting room');
        expect(panel).toHaveTextContent('2 people are waiting to join');
        expect(panel).toHaveTextContent('Guest One');
        expect(panel).toHaveTextContent('Guest Two');

        const admit = screen.getByRole('button', {name: 'Admit: Guest Two'});
        expect(admit).toHaveClass('btn', 'btn-primary', 'btn-sm');
        expect(admit).toHaveTextContent('Admit');
        fireEvent.click(admit);
        expect(admitParticipant).toHaveBeenCalledWith('g2');
    });

    it('uses the German copy and accessible names', () => {
        renderPanel({}, waiting, 'de');
        const panel = screen.getByTestId('waiting-room-panel');
        expect(panel).toHaveAccessibleName('Warteraum');
        expect(panel).toHaveTextContent('2 Personen warten auf Einlass');
        expect(screen.getByRole('button', {name: 'Einlassen: Guest One'})).toHaveTextContent('Einlassen');
        expect(screen.getByTestId('waiting-room-admit-all')).toHaveTextContent('Alle einlassen und Warteraum beenden');
        expect(panel).toHaveTextContent('Später Kommende treten direkt bei.');
    });

    it('labels admit-all with its consequence and explains that later arrivals join directly', () => {
        renderPanel({});
        const button = screen.getByTestId('waiting-room-admit-all');
        expect(button).toHaveClass('btn', 'btn-tertiary', 'btn-sm');
        expect(button).toHaveTextContent('Admit everyone and stop waiting');
        expect(button).not.toHaveAttribute('title');
        const hint = screen.getByText('Later arrivals join directly.');
        expect(button).toHaveAttribute('aria-describedby', hint.id);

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
        ['the call is a 1:1 direct message', {channelType: 'D'}, waiting],
    ])('renders nothing when %s', (_name, session, participants) => {
        renderPanel(session, participants);
        expect(screen.queryByTestId('waiting-room-panel')).not.toBeInTheDocument();
    });

    it('keeps the waiting room for group messages', () => {
        renderPanel({channelType: 'G'});
        expect(screen.getByTestId('waiting-room-panel')).toBeInTheDocument();
    });

    it('anchors beside the widget default corner so it cannot overlap the widget at 600x460', () => {
        renderPanel({});
        const panel = screen.getByTestId('waiting-room-panel');

        // jsdom viewport is 1024x768 and there is no channel view: corner at (16, 120 from the bottom).
        expect(panel).toHaveStyle({left: '384px', bottom: '120px', width: '320px', maxHeight: '632px'});
    });

    it('places the panel beside the default widget width and falls back above on narrow viewports', () => {
        const cornerLeft = 16;
        const beside = waitingRoomPlacement(600, 460, 0);
        expect(beside).toEqual({left: 384, bottom: 120, width: 200, maxHeight: 324});
        expect(beside.left).toBeGreaterThanOrEqual(cornerLeft + WIDGET_DEFAULT_WIDTH + FLOATING_GAP);
        expect(beside.left + beside.width).toBeLessThanOrEqual(600 - 16);
        expect(beside.bottom).toBe(WIDGET_CORNER_BOTTOM);

        const desktop = waitingRoomPlacement(1440, 900, 305);
        expect(desktop).toEqual({left: 689, bottom: 120, width: 320, maxHeight: 764});
        expect(desktop.left).toBeGreaterThanOrEqual(305 + cornerLeft + WIDGET_DEFAULT_WIDTH + FLOATING_GAP);

        const narrow = waitingRoomPlacement(500, 460, 0);
        expect(narrow.left).toBe(cornerLeft);
        expect(narrow.bottom).toBe(WIDGET_CORNER_BOTTOM + WIDGET_DEFAULT_HEIGHT + FLOATING_GAP);
        expect(narrow.width).toBe(320);
        expect(narrow.maxHeight).toBeGreaterThan(0);

        // An open RHS shrinks the channel column: the panel stays inside it and moves above the widget.
        const withRhs = waitingRoomPlacement(1024, 700, 305, 580);
        expect(withRhs).toEqual({left: 321, bottom: 288, width: 243, maxHeight: 324});
        expect(withRhs.left + withRhs.width).toBeLessThanOrEqual(580 - 16);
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
