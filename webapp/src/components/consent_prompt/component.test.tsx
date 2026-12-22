import {fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import ConsentPrompt from './component';

import {agreeToConsent, declineConsent} from '../../conference/controller';
import type {ConsentFeature} from '../../conference/signaling/modules/consent';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

jest.mock('../../conference/controller', () => ({
    agreeToConsent: jest.fn(),
    declineConsent: jest.fn(),
}));

function renderPrompt(shown: ConsentFeature[], {promptOpen = true, status = 'connected'} = {}) {
    const store = createStore(() => ({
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
    it('names every feature that needs consent', () => {
        renderPrompt([{feature: 'recording'}, {feature: 'live_subtitles'}, {feature: 'automatic_meeting_protocol', pseudonymous: true}]);
        const dialog = screen.getByRole('dialog', {name: 'Your consent is needed'});
        expect(dialog).toHaveTextContent('Recording');
        expect(dialog).toHaveTextContent('Live subtitles');
        expect(dialog).toHaveTextContent('Automatic meeting minutes (pseudonymized)');
        expect(dialog).toHaveTextContent('microphone, camera and screen share stay off');
    });

    it('tells that only the mic is held back for audio-only features', () => {
        renderPrompt([{feature: 'automatic_meeting_protocol', pseudonymous: false}]);
        const dialog = screen.getByTestId('consent-prompt');
        expect(dialog.parentElement).toHaveClass('ot-z-dialog');
        expect(dialog).toHaveTextContent('Automatic meeting minutes (with names)');
        expect(dialog).toHaveTextContent('Without your consent, your microphone stays off.');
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
});
