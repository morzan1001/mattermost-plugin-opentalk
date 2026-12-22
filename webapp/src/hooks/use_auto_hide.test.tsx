import {render, renderHook, screen, act, fireEvent} from '@testing-library/react';
import {useState} from 'react';

import {useAutoHide} from './use_auto_hide';

function ChromeHarness({enabled = true}: {enabled?: boolean}) {
    const {visible, holdProps} = useAutoHide(enabled, 4000);
    return (
        <>
            <div
                data-testid='chrome'
                {...holdProps}
            >
                <button data-testid='first'>{'First'}</button>
                <button data-testid='second'>{'Second'}</button>
            </div>
            <button data-testid='outside'>{'Outside'}</button>
            <span data-testid='state'>{visible ? 'visible' : 'hidden'}</span>
        </>
    );
}

function RemovableFocusHarness() {
    const [shown, setShown] = useState(true);
    const {visible, holdProps} = useAutoHide(true, 4000);
    return (
        <>
            <div
                data-testid='chrome'
                {...holdProps}
            >
                {shown && (
                    <button
                        data-testid='chip'
                        onClick={() => setShown(false)}
                    >
                        {'Chip'}
                    </button>
                )}
            </div>
            <span data-testid='state'>{visible ? 'visible' : 'hidden'}</span>
        </>
    );
}

function focus(testId: string): void {
    act(() => screen.getByTestId(testId).focus());
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('hides after the idle timeout and returns on activity', () => {
    const {result} = renderHook(() => useAutoHide(true, 4000));
    expect(result.current.visible).toBe(true);

    act(() => {
        jest.advanceTimersByTime(4000);
    });
    expect(result.current.visible).toBe(false);

    act(() => {
        window.dispatchEvent(new Event('pointermove'));
    });
    expect(result.current.visible).toBe(true);
});

it('returns on a key that a call shortcut consumes', () => {
    const consumeShortcut = (e: Event) => e.stopPropagation();
    window.addEventListener('keydown', consumeShortcut, true);
    try {
        const {result} = renderHook(() => useAutoHide(true, 4000));
        act(() => {
            jest.advanceTimersByTime(4000);
        });
        expect(result.current.visible).toBe(false);

        act(() => {
            document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'm', bubbles: true}));
        });
        expect(result.current.visible).toBe(true);
    } finally {
        window.removeEventListener('keydown', consumeShortcut, true);
    }
});

it('stays visible while held', () => {
    const {result} = renderHook(() => useAutoHide(true, 4000));
    act(() => result.current.holdProps.onPointerEnter());
    act(() => {
        jest.advanceTimersByTime(10000);
    });
    expect(result.current.visible).toBe(true);
});

it('stays visible when disabled', () => {
    const {result} = renderHook(() => useAutoHide(false, 4000));
    act(() => {
        jest.advanceTimersByTime(10000);
    });
    expect(result.current.visible).toBe(true);
});

it('requires a fresh idle period after a disable/enable cycle', () => {
    const {result, rerender} = renderHook(({enabled}) => useAutoHide(enabled, 4000), {
        initialProps: {enabled: true},
    });

    act(() => {
        jest.advanceTimersByTime(4000);
    });
    expect(result.current.visible).toBe(false);

    rerender({enabled: false});
    expect(result.current.visible).toBe(true);

    rerender({enabled: true});
    expect(result.current.visible).toBe(true);

    act(() => {
        jest.advanceTimersByTime(3999);
    });
    expect(result.current.visible).toBe(true);

    act(() => {
        jest.advanceTimersByTime(1);
    });
    expect(result.current.visible).toBe(false);
});

it('re-arms after a disable/enable cycle that unmounted the held element without a pointer leave', () => {
    const {result, rerender} = renderHook(({enabled}) => useAutoHide(enabled, 4000), {
        initialProps: {enabled: true},
    });

    act(() => result.current.holdProps.onPointerEnter());
    rerender({enabled: false});
    rerender({enabled: true});

    act(() => {
        jest.advanceTimersByTime(4000);
    });
    expect(result.current.visible).toBe(false);
});

it('does not strand the chrome hidden when the pointer is already resting through a disable/enable cycle', () => {
    const {result, rerender} = renderHook(({enabled}) => useAutoHide(enabled, 4000), {
        initialProps: {enabled: true},
    });

    act(() => {
        jest.advanceTimersByTime(4000);
    });
    expect(result.current.visible).toBe(false);

    rerender({enabled: false});
    act(() => result.current.holdProps.onPointerEnter());
    rerender({enabled: true});

    expect(result.current.visible).toBe(true);
    act(() => {
        jest.advanceTimersByTime(10000);
    });
    expect(result.current.visible).toBe(true);
});

it('keeps the chrome visible while a descendant has focus and re-arms once focus leaves', () => {
    render(<ChromeHarness/>);
    focus('first');
    expect(screen.getByTestId('state')).toHaveTextContent('visible');

    act(() => {
        jest.advanceTimersByTime(10000);
    });
    expect(screen.getByTestId('state')).toHaveTextContent('visible');

    // Moving focus inside the chrome is not a reason to restart the hide.
    focus('second');
    expect(screen.getByTestId('state')).toHaveTextContent('visible');

    focus('outside');
    act(() => {
        jest.advanceTimersByTime(3999);
    });
    expect(screen.getByTestId('state')).toHaveTextContent('visible');
    act(() => {
        jest.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('state')).toHaveTextContent('hidden');
});

it('reveals hidden chrome as soon as a control inside it receives focus', () => {
    render(<ChromeHarness/>);
    act(() => {
        jest.advanceTimersByTime(4000);
    });
    expect(screen.getByTestId('state')).toHaveTextContent('hidden');

    focus('first');
    expect(screen.getByTestId('state')).toHaveTextContent('visible');
});

it('does not hide while focus is inside even when activity re-arms the timer', () => {
    render(<ChromeHarness/>);
    focus('first');
    act(() => {
        window.dispatchEvent(new Event('pointermove'));
        jest.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('state')).toHaveTextContent('visible');
});

it('hides once the focused control is removed and focus leaves the chrome', () => {
    render(<RemovableFocusHarness/>);
    focus('chip');
    expect(screen.getByTestId('state')).toHaveTextContent('visible');

    fireEvent.click(screen.getByTestId('chip'));
    act(() => {
        jest.advanceTimersByTime(4000);
    });
    expect(screen.getByTestId('state')).toHaveTextContent('hidden');
});
