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
import {clearWaitingRectVars, publishNoticeRect, publishToastRect} from '../incoming_call_modal/overlay_layout';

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

afterEach(() => {
    const style = document.documentElement.style;
    for (const name of ['--ot-widget-left', '--ot-widget-bottom', '--ot-widget-width', '--ot-widget-height', '--ot-widget-gap']) {
        style.removeProperty(name);
    }
    publishNoticeRect(style, null);
    publishToastRect(style, null);
    clearWaitingRectVars(style);
});

function setWidgetVars(vars: {left: number; bottom: number; width: number; height: number; gap: number}) {
    const style = document.documentElement.style;
    style.setProperty('--ot-widget-left', `${vars.left}px`);
    style.setProperty('--ot-widget-bottom', `${vars.bottom}px`);
    style.setProperty('--ot-widget-width', `${vars.width}px`);
    style.setProperty('--ot-widget-height', `${vars.height}px`);
    style.setProperty('--ot-widget-gap', `${vars.gap}px`);
}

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
    ])('renders nothing when %s', (_name, session, participants) => {
        renderPanel(session, participants);
        expect(screen.queryByTestId('waiting-room-panel')).not.toBeInTheDocument();
    });

    it('keeps the waiting room for a 1:1 direct message host when someone waits after a kick', () => {
        renderPanel({channelType: 'D'});
        expect(screen.getByTestId('waiting-room-panel')).toBeInTheDocument();
    });

    it('keeps the waiting room for group messages', () => {
        renderPanel({channelType: 'G'});
        expect(screen.getByTestId('waiting-room-panel')).toBeInTheDocument();
    });

    it('anchors beside the widget default corner when the widget publishes no box', () => {
        renderPanel({});
        const panel = screen.getByTestId('waiting-room-panel');

        // jsdom viewport is 1024x768 with no channel view: desktop column fallback 305..980, widget corner at (321, 120).
        expect(panel).toHaveStyle({left: '689px', bottom: '120px', width: '275px', maxHeight: '560px'});
    });

    it('anchors beside the dragged and widened widget box published on the root element', () => {
        setWidgetVars({left: 40, bottom: 300, width: 500, height: 220, gap: 10});
        renderPanel({});
        expect(screen.getByTestId('waiting-room-panel')).toHaveStyle({left: '550px', bottom: '300px', width: '320px', maxHeight: '380px'});
    });

    it('keeps a usable height above a tall widened widget at 600x460', () => {
        Object.defineProperty(window, 'innerWidth', {value: 600, configurable: true});
        Object.defineProperty(window, 'innerHeight', {value: 460, configurable: true});
        setWidgetVars({left: 16, bottom: 112, width: 420, height: 240, gap: 8});
        try {
            renderPanel({});
            expect(screen.getByTestId('waiting-room-panel')).toHaveStyle({left: '16px', bottom: '16px', width: '320px', maxHeight: '356px'});
        } finally {
            Object.defineProperty(window, 'innerWidth', {value: 1024, configurable: true});
            Object.defineProperty(window, 'innerHeight', {value: 768, configurable: true});
        }
    });

    it('publishes its live box for the ring stack and clears it on unmount', () => {
        const rectSpy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
            left: 384,
            right: 584,
            top: 149,
            bottom: 348,
            width: 200,
            height: 199,
            x: 384,
            y: 149,
            toJSON: () => ({}),
        } as DOMRect);
        try {
            const {unmount} = renderPanel({});
            const style = document.documentElement.style;
            expect(style.getPropertyValue('--ot-waiting-left')).toBe('384px');
            expect(style.getPropertyValue('--ot-waiting-right')).toBe('584px');
            expect(style.getPropertyValue('--ot-waiting-top')).toBe('149px');
            expect(style.getPropertyValue('--ot-waiting-bottom')).toBe('348px');

            unmount();
            expect(style.getPropertyValue('--ot-waiting-left')).toBe('');
            expect(style.getPropertyValue('--ot-waiting-bottom')).toBe('');
        } finally {
            rectSpy.mockRestore();
        }
    });

    it('stays clear of a visible notice column at 600x460', () => {
        Object.defineProperty(window, 'innerWidth', {value: 600, configurable: true});
        Object.defineProperty(window, 'innerHeight', {value: 460, configurable: true});
        setWidgetVars({left: 16, bottom: 112, width: 360, height: 116, gap: 8});
        publishNoticeRect(document.documentElement.style, {left: 0, right: 600, top: 94, bottom: 140});
        try {
            renderPanel({});
            const panel = screen.getByTestId('waiting-room-panel');
            expect(panel).toHaveStyle({left: '384px', bottom: '112px', width: '200px', maxHeight: '200px'});
            expect(460 - 112 - 200).toBeGreaterThanOrEqual(140 + 8);
        } finally {
            Object.defineProperty(window, 'innerWidth', {value: 1024, configurable: true});
            Object.defineProperty(window, 'innerHeight', {value: 768, configurable: true});
        }
    });

    it('uses the free band above a below-widget notice instead of collapsing at 600x460', () => {
        Object.defineProperty(window, 'innerWidth', {value: 600, configurable: true});
        Object.defineProperty(window, 'innerHeight', {value: 460, configurable: true});
        setWidgetVars({left: 16, bottom: 127, width: 500, height: 209, gap: 8});
        publishNoticeRect(document.documentElement.style, {left: 0, right: 600, top: 341, bottom: 387});
        try {
            renderPanel({});
            const panel = screen.getByTestId('waiting-room-panel');
            expect(panel).toHaveStyle({left: '16px', bottom: '127px', width: '320px', maxHeight: '245px'});
            expect(460 - 127).toBeLessThanOrEqual(341 - 8);
        } finally {
            Object.defineProperty(window, 'innerWidth', {value: 1024, configurable: true});
            Object.defineProperty(window, 'innerHeight', {value: 768, configurable: true});
        }
    });

    it('stays clear of a visible hosted channel toast at 600x460', () => {
        Object.defineProperty(window, 'innerWidth', {value: 600, configurable: true});
        Object.defineProperty(window, 'innerHeight', {value: 460, configurable: true});
        setWidgetVars({left: 16, bottom: 112, width: 360, height: 116, gap: 8});
        publishToastRect(document.documentElement.style, {left: 0, right: 600, top: 62, bottom: 94});
        try {
            renderPanel({});
            const panel = screen.getByTestId('waiting-room-panel');
            expect(panel).toHaveStyle({left: '384px', bottom: '112px', width: '200px', maxHeight: '246px'});
            expect(460 - 112 - 246).toBeGreaterThanOrEqual(94 + 8);
        } finally {
            Object.defineProperty(window, 'innerWidth', {value: 1024, configurable: true});
            Object.defineProperty(window, 'innerHeight', {value: 768, configurable: true});
        }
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
