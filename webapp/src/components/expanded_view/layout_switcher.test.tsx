import {render, screen, fireEvent} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import {LayoutSwitcher} from './layout_switcher';

// Wrap with a minimal store so useT() / useSelector() works.
function makeStore() {
    return createStore(() => ({
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {u1: {}},
            },
        },
    }));
}

function renderSwitcher(mode: Parameters<typeof LayoutSwitcher>[0]['mode'], onChange: jest.Mock) {
    const store = makeStore();
    return render(
        <Provider store={store}>
            <LayoutSwitcher
                mode={mode}
                onChange={onChange}
            />
        </Provider>,
    );
}

describe('LayoutSwitcher', () => {
    it('renders three buttons with English labels (default locale)', () => {
        const onChange = jest.fn();
        renderSwitcher('speaker', onChange);

        expect(screen.getByText('Speaker')).toBeInTheDocument();
        expect(screen.getByText('Grid')).toBeInTheDocument();
        expect(screen.getByText('Screen')).toBeInTheDocument();
    });

    it('groups the layout buttons under a label', () => {
        renderSwitcher('speaker', jest.fn());
        expect(screen.getByRole('group', {name: 'Layout'})).toBeInTheDocument();
    });

    it('marks the active button as pressed', () => {
        const onChange = jest.fn();
        renderSwitcher('grid', onChange);

        const activeBtn = screen.getByTestId('layout-switcher-grid');
        expect(activeBtn).toHaveAttribute('aria-pressed', 'true');
        expect(activeBtn).toHaveClass('ot-layout-switcher__button', 'ot-layout-switcher__button--active');

        expect(screen.getByTestId('layout-switcher-speaker')).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByTestId('layout-switcher-screen-focus')).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByTestId('layout-switcher-speaker')).not.toHaveClass('ot-layout-switcher__button--active');
    });

    it('marks "speaker" as active when mode is "speaker"', () => {
        const onChange = jest.fn();
        renderSwitcher('speaker', onChange);

        expect(screen.getByTestId('layout-switcher-speaker')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('layout-switcher-grid')).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByTestId('layout-switcher-screen-focus')).toHaveAttribute('aria-pressed', 'false');
    });

    it('marks "screen-focus" as active when mode is "screen-focus"', () => {
        const onChange = jest.fn();
        renderSwitcher('screen-focus', onChange);

        expect(screen.getByTestId('layout-switcher-screen-focus')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('layout-switcher-speaker')).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByTestId('layout-switcher-grid')).toHaveAttribute('aria-pressed', 'false');
    });

    it('clicking "Speaker" calls onChange with "speaker"', () => {
        const onChange = jest.fn();
        renderSwitcher('grid', onChange);

        fireEvent.click(screen.getByText('Speaker'));

        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith('speaker');
    });

    it('clicking "Grid" calls onChange with "grid"', () => {
        const onChange = jest.fn();
        renderSwitcher('speaker', onChange);

        fireEvent.click(screen.getByText('Grid'));

        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith('grid');
    });

    it('clicking "Screen" calls onChange with "screen-focus"', () => {
        const onChange = jest.fn();
        renderSwitcher('speaker', onChange);

        fireEvent.click(screen.getByText('Screen'));

        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith('screen-focus');
    });

    it('shows the layout shortcut in a tooltip on focus instead of a native title', () => {
        renderSwitcher('speaker', jest.fn());
        const grid = screen.getByTestId('layout-switcher-grid');
        expect(grid).not.toHaveAttribute('title');

        fireEvent.focus(grid);
        const tooltip = screen.getByRole('tooltip');
        expect(tooltip).toHaveTextContent('Grid');
        expect(tooltip).toHaveTextContent('2');
    });
});

it('omits the layout shortcut hint when call shortcuts are disabled', () => {
    localStorage.setItem('opentalk:call-shortcuts:v1', 'false');
    try {
        renderSwitcher('speaker', jest.fn());
        fireEvent.focus(screen.getByTestId('layout-switcher-grid'));
        const tooltip = screen.getByRole('tooltip');
        expect(tooltip).toHaveTextContent('Grid');
        expect(tooltip.querySelector('.ot-tooltip__shortcut')).toBeNull();
    } finally {
        localStorage.removeItem('opentalk:call-shortcuts:v1');
    }
});
