import {fireEvent, render, screen} from '@testing-library/react';
import type {RefObject} from 'react';
import {useRef} from 'react';

import {useFocusTrap} from './use_focus_trap';

interface HarnessProps {
    active: boolean;
    initialFocusRef?: RefObject<HTMLElement | null>;
    withFocusables?: boolean;
}

function Harness({active, initialFocusRef, withFocusables = true}: HarnessProps) {
    const ref = useRef<HTMLDivElement>(null);
    useFocusTrap(active, ref, initialFocusRef);
    return (
        <div
            ref={ref}
            tabIndex={-1}
            data-testid='trap'
        >
            {withFocusables && <button>{'First'}</button>}
            {withFocusables && <button>{'Second'}</button>}
        </div>
    );
}

function pressTab(shiftKey = false): void {
    const target = document.activeElement ?? document.body;
    fireEvent.keyDown(target, {key: 'Tab', shiftKey});
}

describe('useFocusTrap', () => {
    it('focuses the container while active and restores the previous element on close', () => {
        const trigger = document.createElement('button');
        document.body.appendChild(trigger);
        trigger.focus();

        const view = render(<Harness active={true}/>);
        const trap = screen.getByTestId('trap');
        expect(document.activeElement).toBe(trap);

        view.rerender(<Harness active={false}/>);
        expect(document.activeElement).toBe(trigger);
        trigger.remove();
    });

    it('focuses the given initial control instead of the container', () => {
        function WithInitial() {
            const container = useRef<HTMLDivElement>(null);
            const cancel = useRef<HTMLButtonElement>(null);
            useFocusTrap(true, container, cancel);
            return (
                <div
                    ref={container}
                    tabIndex={-1}
                >
                    <button ref={cancel}>{'Cancel'}</button>
                </div>
            );
        }

        render(<WithInitial/>);
        expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Cancel'}));
    });

    it('cycles Tab and Shift+Tab inside the container', () => {
        render(<Harness active={true}/>);
        const first = screen.getByRole('button', {name: 'First'});
        const last = screen.getByRole('button', {name: 'Second'});

        expect(document.activeElement).toBe(screen.getByTestId('trap'));

        pressTab();
        expect(document.activeElement).toBe(first);

        pressTab(true);
        expect(document.activeElement).toBe(last);

        pressTab();
        expect(document.activeElement).toBe(first);
    });

    it('pulls focus back into the container when it escaped', () => {
        render(<Harness active={true}/>);
        const first = screen.getByRole('button', {name: 'First'});
        const last = screen.getByRole('button', {name: 'Second'});
        const outside = document.createElement('button');
        document.body.appendChild(outside);
        outside.focus();

        pressTab();
        expect(document.activeElement).toBe(first);

        outside.focus();
        pressTab(true);
        expect(document.activeElement).toBe(last);
        outside.remove();
    });

    it('keeps focus on the container when there is nothing focusable', () => {
        render(
            <Harness
                active={true}
                withFocusables={false}
            />,
        );
        const trap = screen.getByTestId('trap');

        pressTab();
        expect(document.activeElement).toBe(trap);
    });

    it('leaves focus alone while inactive', () => {
        const outside = document.createElement('button');
        document.body.appendChild(outside);
        outside.focus();

        render(<Harness active={false}/>);
        expect(document.activeElement).toBe(outside);
        outside.remove();
    });
});
