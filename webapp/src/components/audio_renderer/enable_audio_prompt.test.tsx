import {fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({resumeRemoteAudio: jest.fn()}));

import {EnableAudioPrompt} from './enable_audio_prompt';

import {resumeRemoteAudio} from '../../conference/controller';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

function renderPrompt(session: Record<string, unknown>) {
    const store = createStore(() => ({[PLUGIN_STATE_KEY]: {session}}));
    return render(
        <Provider store={store}>
            <EnableAudioPrompt/>
        </Provider>,
    );
}

describe('EnableAudioPrompt', () => {
    it('offers to start the remote audio the browser blocked', () => {
        renderPrompt({status: 'connected', audioBlocked: true});

        const prompt = screen.getByRole('status');
        expect(prompt).toHaveClass('ot-enable-audio');
        expect(prompt).toHaveTextContent('Your browser is blocking audio playback.');
        const button = screen.getByTestId('opentalk-enable-audio');
        expect(button).toHaveClass('btn', 'btn-primary', 'btn-sm');
        expect(button).toHaveTextContent('Enable audio');
        expect(button.querySelector('i')).toHaveClass('icon', 'icon-volume-high', 'icon--no-spacing');

        fireEvent.click(button);

        expect(resumeRemoteAudio).toHaveBeenCalledTimes(1);
    });

    it('describes the action in a tooltip instead of a native title', () => {
        const {container} = renderPrompt({status: 'connected', audioBlocked: true});

        expect(container.querySelectorAll('[title]')).toHaveLength(0);
        fireEvent.focus(screen.getByTestId('opentalk-enable-audio'));
        expect(screen.getByRole('tooltip')).toHaveTextContent('Enable audio');
    });

    it('stays hidden while audio plays or no call is connected', () => {
        renderPrompt({status: 'connected', audioBlocked: false});
        expect(screen.queryByRole('status')).toBeNull();

        renderPrompt({status: 'reconnecting', audioBlocked: true});
        expect(screen.queryByRole('status')).toBeNull();
    });
});
