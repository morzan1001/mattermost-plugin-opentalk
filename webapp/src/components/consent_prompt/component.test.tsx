import {act, fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({
    agreeToConsent: jest.fn(),
    declineConsent: jest.fn(),
}));

import ConsentPrompt from './component';

import {agreeToConsent, declineConsent} from '../../conference/controller';
import type {ConsentFeature} from '../../conference/signaling/modules/consent';
import {useEscapeLayer} from '../../hooks/use_escape_layer';
import {consentDeclined, consentPromptOpened, consentReducer, type ConsentSliceState} from '../../store/slice_consent';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

function renderPrompt(shown: ConsentFeature[], {promptOpen = true, status = 'connected', locale = 'en'} = {}) {
    const store = createStore(() => ({
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {u1: {locale}},
            },
        },
        [PLUGIN_STATE_KEY]: {
            session: {status},
            consent: {features: shown, given: false, promptOpen, shown, agreed: []},
        },
    }));
    return render(
        <Provider store={store}>
            <ConsentPrompt/>
        </Provider>,
    );
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('ConsentPrompt', () => {
    it('names every feature that needs consent in a labelled dialog', () => {
        renderPrompt([{feature: 'recording'}, {feature: 'live_subtitles'}, {feature: 'automatic_meeting_protocol', pseudonymous: true}]);
        const dialog = screen.getByRole('dialog', {name: 'Your consent is needed'});
        expect(dialog).toBe(screen.getByTestId('consent-prompt'));
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(dialog).toHaveTextContent('Active in this call:');
        expect(dialog).toHaveTextContent('Recording');
        expect(dialog).toHaveTextContent('Live subtitles');
        expect(dialog).toHaveTextContent('Automatic call minutes (pseudonymized)');
        expect(dialog).toHaveTextContent('microphone, camera and screen share stay off');
    });

    it('tells that only the mic is held back for audio-only features', () => {
        renderPrompt([{feature: 'automatic_meeting_protocol', pseudonymous: false}]);
        const dialog = screen.getByTestId('consent-prompt');
        expect(dialog).toHaveTextContent('Automatic call minutes (with names)');
        expect(dialog).toHaveTextContent('Without your consent, your microphone stays off.');
    });

    it('renders the German copy', () => {
        renderPrompt([{feature: 'recording'}], {locale: 'de'});
        const dialog = screen.getByRole('dialog', {name: 'Deine Zustimmung wird benötigt'});
        expect(dialog).toHaveTextContent('In diesem Anruf läuft:');
        expect(dialog).toHaveTextContent('Aufzeichnung');
    });

    it('shows the wire name of a feature this plugin does not know yet', () => {
        renderPrompt([{feature: 'translation'} as unknown as ConsentFeature]);
        expect(screen.getByTestId('consent-prompt')).toHaveTextContent('translation');
    });

    it('forwards agree and decline', () => {
        renderPrompt([{feature: 'streaming'}]);
        fireEvent.click(screen.getByTestId('consent-agree'));
        fireEvent.click(screen.getByTestId('consent-decline'));
        expect(agreeToConsent).toHaveBeenCalledTimes(1);
        expect(declineConsent).toHaveBeenCalledTimes(1);
    });

    it('stays closed unless the prompt is open in a joined call', () => {
        renderPrompt([{feature: 'recording'}], {promptOpen: false});
        expect(screen.queryByTestId('consent-prompt')).not.toBeInTheDocument();
    });

    it('focuses Decline first and traps Tab inside the dialog', () => {
        renderPrompt([{feature: 'recording'}]);
        const decline = screen.getByTestId('consent-decline');
        const agree = screen.getByTestId('consent-agree');

        expect(document.activeElement).toBe(decline);
        fireEvent.keyDown(agree, {key: 'Tab'});
        expect(document.activeElement).toBe(decline);
        fireEvent.keyDown(decline, {key: 'Tab', shiftKey: true});
        expect(document.activeElement).toBe(agree);
        expect(screen.getByTestId('consent-prompt')).toContainElement(document.activeElement as HTMLElement);
    });

    it('declines on Escape and keeps precedence over the expanded view', () => {
        const collapse = jest.fn();
        function ExpandedViewBase() {
            useEscapeLayer(true, collapse);
            return null;
        }
        const store = createStore(() => ({
            entities: {users: {currentUserId: 'u1', profiles: {u1: {locale: 'en'}}}},
            [PLUGIN_STATE_KEY]: {
                session: {status: 'connected'},
                consent: {features: [{feature: 'recording'}], given: false, promptOpen: true, shown: [{feature: 'recording'}], agreed: []},
            },
        }));
        render(
            <Provider store={store}>
                <ExpandedViewBase/>
                <ConsentPrompt/>
            </Provider>,
        );

        fireEvent.keyDown(window, {key: 'Escape'});

        expect(declineConsent).toHaveBeenCalledTimes(1);
        expect(agreeToConsent).not.toHaveBeenCalled();
        expect(collapse).not.toHaveBeenCalled();
    });

    it('offers no close button and ignores backdrop clicks so declining stays deliberate', () => {
        renderPrompt([{feature: 'recording'}]);
        expect(screen.queryByRole('button', {name: 'Close'})).not.toBeInTheDocument();
        const backdrop = document.querySelector('.ot-dialog-backdrop');
        expect(backdrop).not.toBeNull();
        fireEvent.mouseDown(backdrop as Element);
        fireEvent.click(backdrop as Element);
        expect(declineConsent).not.toHaveBeenCalled();
    });

    it('closes after declining and reopens when a blocked control asks for consent again', () => {
        const pending: ConsentSliceState = {features: [{feature: 'recording'}], given: false, promptOpen: true, shown: [{feature: 'recording'}], agreed: []};
        const preloaded = {[PLUGIN_STATE_KEY]: {session: {status: 'connected'}, consent: pending}};
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const store = createStore((state: any = preloaded, action: any) => ({
            entities: {users: {currentUserId: 'u1', profiles: {u1: {locale: 'en'}}}},
            [PLUGIN_STATE_KEY]: {
                session: {status: 'connected'},
                consent: consentReducer(state[PLUGIN_STATE_KEY].consent, action),
            },
        }), preloaded);
        (declineConsent as jest.Mock).mockImplementation(() => store.dispatch(consentDeclined()));
        render(
            <Provider store={store}>
                <ConsentPrompt/>
            </Provider>,
        );

        fireEvent.click(screen.getByTestId('consent-decline'));
        expect(screen.queryByTestId('consent-prompt')).not.toBeInTheDocument();

        // The consent features remain pending; a blocked media control dispatches consentPromptOpened.
        act(() => {
            store.dispatch(consentPromptOpened());
        });
        expect(screen.getByTestId('consent-prompt')).toBeInTheDocument();
    });
});
