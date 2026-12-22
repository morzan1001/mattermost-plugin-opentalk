import {act, render, screen} from '@testing-library/react';

import {LiveRegion, announce, clearAnnouncements} from './live_region';

describe('LiveRegion', () => {
    beforeEach(() => {
        act(() => clearAnnouncements());
    });

    it('renders persistent hidden polite and assertive regions', () => {
        const {container} = render(<LiveRegion/>);
        const status = screen.getByRole('status');
        const alert = screen.getByRole('alert');

        expect(status).toHaveClass('ot-sr-only');
        expect(status).toHaveAttribute('aria-live', 'polite');
        expect(status).toHaveAttribute('aria-atomic', 'true');
        expect(alert).toHaveClass('ot-sr-only');
        expect(alert).toHaveAttribute('aria-live', 'assertive');
        expect(alert).toHaveAttribute('aria-atomic', 'true');
        expect(container).not.toHaveTextContent(/\S/);
    });

    it('announces politeness by default and assertive on request', () => {
        render(<LiveRegion/>);
        const status = screen.getByRole('status');
        const alert = screen.getByRole('alert');

        act(() => announce('Bob joined the call'));
        expect(status).toHaveTextContent('Bob joined the call');
        expect(alert).toBeEmptyDOMElement();

        act(() => announce('Alice is calling', {assertive: true}));
        expect(alert).toHaveTextContent('Alice is calling');
        expect(status).toHaveTextContent('Bob joined the call');
    });

    it('replaces the announcement node when the same text is repeated', () => {
        render(<LiveRegion/>);
        const status = screen.getByRole('status');

        act(() => announce('Bob is calling'));
        const first = status.firstElementChild;
        expect(first).toHaveTextContent('Bob is calling');

        act(() => announce('Bob is calling'));
        expect(status.firstElementChild).not.toBe(first);
        expect(status).toHaveTextContent('Bob is calling');
    });

    it('clears both regions', () => {
        render(<LiveRegion/>);
        act(() => {
            announce('Joined');
            announce('Call ended', {assertive: true});
        });

        act(() => clearAnnouncements());
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
        expect(screen.getByRole('alert')).toBeEmptyDOMElement();
    });
});
