import {fireEvent, render, screen, within} from '@testing-library/react';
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

function pressTab(shiftKey = false): boolean {
    const target = document.activeElement ?? document.body;
    return fireEvent.keyDown(target, {key: 'Tab', shiftKey});
}

interface StackedHarnessProps {
    lowerActive?: boolean;
    upperActive: boolean;
}

function StackedHarness({lowerActive = true, upperActive}: StackedHarnessProps) {
    const lower = useRef<HTMLDivElement>(null);
    const upper = useRef<HTMLDivElement>(null);
    useFocusTrap(lowerActive, lower);
    useFocusTrap(upperActive, upper);
    return (
        <>
            <div
                ref={lower}
                tabIndex={-1}
                data-testid='lower'
            >
                <button>{'Lower first'}</button>
                <button>{'Lower second'}</button>
            </div>
            <div
                ref={upper}
                tabIndex={-1}
                data-testid='upper'
            >
                <button>{'Upper first'}</button>
                <button>{'Upper second'}</button>
            </div>
        </>
    );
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

    it('lets only the topmost trap handle Tab and hands back to the lower trap when it closes', () => {
        const view = render(<StackedHarness upperActive={true}/>);
        const lower = screen.getByTestId('lower');
        const upper = screen.getByTestId('upper');
        const lowerFirst = within(lower).getByRole('button', {name: 'Lower first'});
        const lowerLast = within(lower).getByRole('button', {name: 'Lower second'});
        const upperFirst = within(upper).getByRole('button', {name: 'Upper first'});
        const upperLast = within(upper).getByRole('button', {name: 'Upper second'});

        expect(document.activeElement).toBe(upper);

        expect(pressTab()).toBe(false);
        expect(document.activeElement).toBe(upperFirst);

        expect(pressTab()).toBe(true);
        expect(document.activeElement).toBe(upperFirst);

        upperLast.focus();
        expect(pressTab()).toBe(false);
        expect(document.activeElement).toBe(upperFirst);

        expect(pressTab(true)).toBe(false);
        expect(document.activeElement).toBe(upperLast);

        view.rerender(<StackedHarness upperActive={false}/>);
        expect(document.activeElement).toBe(lower);

        lowerFirst.focus();
        expect(pressTab()).toBe(true);
        expect(document.activeElement).toBe(lowerFirst);

        lowerLast.focus();
        expect(pressTab()).toBe(false);
        expect(document.activeElement).toBe(lowerFirst);

        expect(pressTab(true)).toBe(false);
        expect(document.activeElement).toBe(lowerLast);
    });

    it('keeps focus in the topmost trap when a lower trap closes', () => {
        const trigger = document.createElement('button');
        document.body.appendChild(trigger);
        trigger.focus();

        const view = render(<StackedHarness upperActive={true}/>);
        const upper = screen.getByTestId('upper');
        expect(document.activeElement).toBe(upper);

        view.rerender(
            <StackedHarness
                lowerActive={false}
                upperActive={true}
            />,
        );
        expect(document.activeElement).toBe(upper);
        trigger.remove();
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
