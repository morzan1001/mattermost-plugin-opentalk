import {fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import {ParticipantPanel} from './participant_panel';

import {setRaiseHandsAllowed} from '../../conference/controller';
import {setPinnedParticipant} from '../../store/slice_session';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

jest.mock('../../conference/controller', () => ({
    setRaiseHandsAllowed: jest.fn(),
}));

const stateKey = PLUGIN_STATE_KEY;

interface PanelOverrides {
    order?: string[];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    byId?: Record<string, any>;
    localParticipantId?: string;
    pinnedParticipantId?: string;
    isHost?: boolean;
    raiseHandsEnabled?: boolean;
    activeSpeakers?: string[];
}

function renderPanel(overrides: PanelOverrides) {
    const store = createStore(() => ({
        [stateKey]: {
            session: {
                isHost: overrides.isHost ?? false,
                localParticipantId: overrides.localParticipantId,
                pinnedParticipantId: overrides.pinnedParticipantId,
                raiseHandsEnabled: overrides.raiseHandsEnabled ?? true,
            },
            participants: {byId: overrides.byId ?? {}, order: overrides.order ?? []},
            tracks: {perParticipant: {}, activeSpeakers: overrides.activeSpeakers ?? []},
        },
        entities: {users: {currentUserId: 'u1', profiles: {u1: {locale: 'de'}}}},
    }));
    store.dispatch = jest.fn();

    render(
        <Provider store={store}>
            <ParticipantPanel/>
        </Provider>,
    );

    return store;
}

describe('ParticipantPanel', () => {
    it('renders one row per participant with the self marker', () => {
        renderPanel({order: ['p1', 'p2'], byId: {p1: {id: 'p1', displayName: 'Anna'}, p2: {id: 'p2', displayName: 'Bernd'}}, localParticipantId: 'p1'});
        expect(screen.getAllByTestId(/^participant-row-/)).toHaveLength(2);
        expect(screen.getByTestId('participant-row-p1')).toHaveTextContent('(Du)');
    });

    it('shows mute, hand and moderator badges', () => {
        renderPanel({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna', muted: true, handRaised: true, role: 'moderator'}}});
        expect(screen.getByTestId('participant-row-muted-p1')).toBeInTheDocument();
        expect(screen.getByTestId('participant-row-hand-p1')).toBeInTheDocument();
        expect(screen.getByTestId('participant-row-moderator-p1')).toBeInTheDocument();
        expect(screen.getByTestId('participant-row-muted-p1').querySelector('i')).toHaveClass('icon-microphone-off');
        expect(screen.getByTestId('participant-row-hand-p1').querySelector('i')).toHaveClass('icon-hand-right');
        expect(screen.getByTestId('participant-row-moderator-p1').querySelector('i')).toHaveClass('icon-crown-outline');
    });

    it('pins the participant when the row is clicked', () => {
        const store = renderPanel({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}});
        fireEvent.click(screen.getByRole('button', {name: 'Anna, für mich anheften'}));
        expect(store.dispatch).toHaveBeenCalledWith(setPinnedParticipant('p1'));
    });

    it('unpins the participant when the pinned row is clicked again', () => {
        const store = renderPanel({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}, pinnedParticipantId: 'p1'});
        fireEvent.click(screen.getByRole('button', {name: 'Anna, für mich anheften'}));
        expect(store.dispatch).toHaveBeenCalledWith(setPinnedParticipant(null));
    });

    it('pins through a native toggle button that announces the pin and keeps the menu outside it', () => {
        renderPanel({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}, localParticipantId: 'me', isHost: true, pinnedParticipantId: 'p1'});
        const pin = screen.getByRole('button', {name: 'Anna, für mich anheften'});

        expect(pin.tagName).toBe('BUTTON');
        expect(pin).toHaveAttribute('aria-pressed', 'true');
        expect(pin).not.toContainElement(screen.getByTestId('participant-menu-trigger-p1'));
    });

    it('ignores keys that bubble up from the moderation menu', () => {
        const store = renderPanel({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}, localParticipantId: 'me', isHost: true});
        fireEvent.keyDown(screen.getByTestId('participant-menu-trigger-p1'), {key: 'Enter'});
        expect(store.dispatch).not.toHaveBeenCalled();
    });

    it('offers the moderation menu to a host', () => {
        renderPanel({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}, localParticipantId: 'me', isHost: true});
        expect(screen.getByTestId('participant-menu-trigger-p1')).toBeInTheDocument();
    });

    it('does not pin the row when the moderation menu is clicked', () => {
        const store = renderPanel({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}, localParticipantId: 'me', isHost: true});
        fireEvent.click(screen.getByTestId('participant-menu-trigger-p1'));
        expect(store.dispatch).not.toHaveBeenCalled();
    });

    it('lets moderators turn raising hands off and on for the room', () => {
        renderPanel({isHost: true, raiseHandsEnabled: true});
        const toggle = screen.getByTestId('raise-hands-toggle');
        expect(toggle).toBeChecked();
        fireEvent.click(toggle);
        expect(setRaiseHandsAllowed).toHaveBeenCalledWith(false);
    });

    it('shows the raise-hands switch only to moderators', () => {
        renderPanel({isHost: false});
        expect(screen.queryByTestId('raise-hands-toggle')).not.toBeInTheDocument();
    });

    it('marks the active speakers', () => {
        renderPanel({order: ['p1', 'p2'], byId: {p1: {id: 'p1', displayName: 'Anna'}, p2: {id: 'p2', displayName: 'Ben'}}, activeSpeakers: ['p2']});

        expect(screen.queryByTestId('participant-row-speaking-p1')).toBeNull();
        expect(screen.getByTestId('participant-row-speaking-p2')).toBeInTheDocument();
    });
});
