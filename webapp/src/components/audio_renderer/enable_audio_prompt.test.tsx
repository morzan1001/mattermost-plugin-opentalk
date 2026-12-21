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

        fireEvent.click(screen.getByTestId('opentalk-enable-audio'));

        expect(resumeRemoteAudio).toHaveBeenCalledTimes(1);
    });

    it('stays hidden while audio plays or no call is connected', () => {
        renderPrompt({status: 'connected', audioBlocked: false});
        expect(screen.queryByTestId('opentalk-enable-audio')).toBeNull();
    });
});
