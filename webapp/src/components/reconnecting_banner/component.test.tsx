import {fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import ReconnectingBanner from './component';

import {leaveActiveConference} from '../../conference/controller';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

jest.mock('../../conference/controller', () => ({
    leaveActiveConference: jest.fn().mockResolvedValue(undefined),
}));

const stateKey = PLUGIN_STATE_KEY;

function makeStore(reconnectAttempt: number) {
    return createStore(() => ({
        [stateKey]: {
            session: {
                status: 'connected',
                reconnectAttempt,
            },
        },
    }));
}

describe('ReconnectingBanner', () => {
    it('returns null while no rejoin is running', () => {
        const {container} = render(
            <Provider store={makeStore(0)}>
                <ReconnectingBanner/>
            </Provider>,
        );
        expect(screen.queryByTestId('reconnecting-banner')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('renders the restoring notice during a rejoin attempt', () => {
        render(
            <Provider store={makeStore(2)}>
                <ReconnectingBanner/>
            </Provider>,
        );
        expect(screen.getByTestId('reconnecting-banner')).toBeInTheDocument();
        expect(screen.getByTestId('reconnecting-banner')).toHaveClass('ot-z-widget');
        expect(screen.getByText('Restoring connection…')).toBeInTheDocument();
    });

    it('lets the user stop reconnecting', () => {
        render(
            <Provider store={makeStore(3)}>
                <ReconnectingBanner/>
            </Provider>,
        );
        fireEvent.click(screen.getByTestId('reconnecting-banner-cancel'));
        expect(leaveActiveConference).toHaveBeenCalledTimes(1);
    });

    it('announces the reconnect as a status', () => {
        render(
            <Provider store={makeStore(1)}>
                <ReconnectingBanner/>
            </Provider>,
        );
        expect(screen.getByRole('status')).toHaveTextContent('Restoring connection');
    });
});
