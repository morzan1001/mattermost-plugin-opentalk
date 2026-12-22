import {readFileSync} from 'fs';
import {resolve} from 'path';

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
    drawer?: boolean;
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
            <ParticipantPanel drawer={overrides.drawer}/>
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
        fireEvent.click(screen.getByRole('button', {name: 'AN, Anna, für mich anheften'}));
        expect(store.dispatch).toHaveBeenCalledWith(setPinnedParticipant('p1'));
    });

    it('unpins the participant when the pinned row is clicked again', () => {
        const store = renderPanel({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}, pinnedParticipantId: 'p1'});
        fireEvent.click(screen.getByRole('button', {name: 'AN, Anna, Anheftung lösen'}));
        expect(store.dispatch).toHaveBeenCalledWith(setPinnedParticipant(null));
    });

    it('pins through a native toggle button that announces the pin and keeps the menu outside it', () => {
        renderPanel({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}, localParticipantId: 'me', isHost: true, pinnedParticipantId: 'p1'});
        const pin = screen.getByRole('button', {name: 'AN, Anna, Anheftung lösen'});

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

    it('names the row with the participant, states and pin action while the initials stay decorative', () => {
        renderPanel({
            order: ['p1'],
            byId: {p1: {id: 'p1', displayName: 'Alice Adams', muted: true, handRaised: true, role: 'moderator'}},
            activeSpeakers: ['p1'],
        });
        const row = screen.getByRole('button', {name: 'AA, Alice Adams, stummgeschaltet, Hand gehoben, Moderator, spricht, für mich anheften'});
        const avatar = row.querySelector('.ot-participant-panel__avatar') as HTMLElement;
        expect(avatar).toHaveAttribute('data-initials', 'AA');
        expect(avatar).toHaveAttribute('aria-hidden', 'true');
        expect(avatar).toBeEmptyDOMElement();
        expect(row.querySelector('.ot-participant-panel__name')).toHaveTextContent('Alice Adams');
        expect(row.textContent).toBe('Alice Adams');
        expect(row).toHaveAttribute('aria-label', 'AA, Alice Adams, stummgeschaltet, Hand gehoben, Moderator, spricht, für mich anheften');
        const label = row.getAttribute('aria-label') ?? '';
        const ordered = ['Alice Adams', 'stummgeschaltet', 'Hand gehoben', 'Moderator', 'spricht', 'für mich anheften'].map((word) => label.indexOf(word));
        expect(ordered.every((index) => index >= 0)).toBe(true);
        expect(ordered).toEqual([...ordered].sort((a, b) => a - b));
        expect(screen.getByTestId('participant-row-speaking-p1')).toHaveAttribute('aria-hidden', 'true');
        for (const id of ['muted', 'hand', 'moderator']) {
            expect(screen.getByTestId(`participant-row-${id}-p1`)).toHaveAttribute('aria-hidden', 'true');
        }
    });

    it('draws the avatar initials through CSS so they are not DOM text', () => {
        const css = readFileSync(resolve(__dirname, 'component.css'), 'utf8');
        expect(css).toMatch(/\.ot-participant-panel__avatar::before\s*\{\s*content:\s*attr\(data-initials\);/);
        expect(css).not.toMatch(/\.ot-participant-panel__avatar\s*\{[^}]*(?<![\w-])content\s*:/);
    });

    it('announces the unpin action while a row is pinned', () => {
        renderPanel({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}, pinnedParticipantId: 'p1'});
        const pin = screen.getByRole('button', {name: 'AN, Anna, Anheftung lösen'});
        expect(pin).toHaveAttribute('aria-pressed', 'true');
        expect(pin.querySelector('.ot-participant-panel__avatar')).toHaveAttribute('data-initials', 'AN');
        expect(pin.querySelector('.ot-participant-panel__avatar')).toBeEmptyDOMElement();
        expect(pin.textContent).toBe('Anna');
    });

    it('labels the panel as a region and supports the narrow drawer variant', () => {
        renderPanel({drawer: true});
        const panel = screen.getByTestId('participant-panel');
        expect(panel).toHaveAttribute('role', 'region');
        expect(panel).toHaveAttribute('aria-label', 'Teilnehmer');
        expect(panel).toHaveAttribute('id', 'participant-panel');
        expect(panel).toHaveClass('ot-participant-panel', 'ot-participant-panel--drawer');
    });
});
