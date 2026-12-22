import {act, fireEvent, render, screen} from '@testing-library/react';
import {useEffect, useState, type ReactElement} from 'react';

import {HostTooltipScope, Tooltip} from './tooltip';

import {useEscapeLayer} from '../../hooks/use_escape_layer';
import type {WithTooltipProps} from '../../types/mattermost-webapp';

function clearHost(): void {
    delete window.WebappUtils;
}

describe('Tooltip', () => {
    afterEach(() => {
        clearHost();
        Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => null});
        jest.useRealTimers();
    });

    it('uses the host WithTooltip when Mattermost publishes it', () => {
        const received: WithTooltipProps[] = [];
        function HostWithTooltip(props: WithTooltipProps) {
            received.push(props);
            return <div data-testid='host-tooltip'>{props.children}</div>;
        }
        window.WebappUtils = {components: {WithTooltip: HostWithTooltip}};

        render(
            <Tooltip
                title='Mute'
                hint='Mutes your microphone'
                shortcut={{default: ['Ctrl', 'Shift', 'Space']}}
                placement='bottom'
                disabled={false}
            >
                <button type='button'>{'Mic'}</button>
            </Tooltip>,
        );

        expect(screen.getByTestId('host-tooltip')).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Mic'})).toBeInTheDocument();
        expect(received).toHaveLength(1);
        expect(received[0].title).toBe('Mute');
        expect(received[0].hint).toBe('Mutes your microphone');
        expect(received[0].shortcut).toEqual({default: ['Ctrl', 'Shift', 'Space']});
        expect(received[0].isVertical).toBe(true);
        expect(received[0].forcedPlacement).toBe('bottom');
        expect(received[0].disabled).toBe(false);
    });

    it('uses the fallback tooltip inside a scope that disallows the host tooltip', () => {
        const received: WithTooltipProps[] = [];
        function HostWithTooltip(props: WithTooltipProps) {
            received.push(props);
            return <div data-testid='host-tooltip'>{props.children}</div>;
        }
        window.WebappUtils = {components: {WithTooltip: HostWithTooltip}};

        render(
            <HostTooltipScope allowHost={false}>
                <Tooltip title='Mute'>
                    <button type='button'>{'Mic'}</button>
                </Tooltip>
            </HostTooltipScope>,
        );

        expect(received).toHaveLength(0);
        expect(screen.queryByTestId('host-tooltip')).not.toBeInTheDocument();

        fireEvent.focus(screen.getByRole('button', {name: 'Mic'}));
        expect(screen.getByRole('tooltip')).toHaveTextContent('Mute');
    });

    it('uses the fullscreen-aware fallback inside the fullscreen element, even when the host tooltip exists', () => {
        const received: WithTooltipProps[] = [];
        function HostWithTooltip(props: WithTooltipProps) {
            received.push(props);
            return <div data-testid='host-tooltip'>{props.children}</div>;
        }
        window.WebappUtils = {components: {WithTooltip: HostWithTooltip}};

        const fullscreenElement = document.createElement('div');
        document.body.appendChild(fullscreenElement);
        Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => fullscreenElement});

        render(
            <Tooltip
                title='Mute'
                hint='Mutes your microphone'
                shortcut={{default: ['Ctrl', 'Shift', 'Space']}}
                placement='left'
            >
                <button type='button'>{'Mic'}</button>
            </Tooltip>,
        );

        expect(received).toHaveLength(0);
        expect(screen.queryByTestId('host-tooltip')).not.toBeInTheDocument();

        fireEvent.focus(screen.getByRole('button', {name: 'Mic'}));
        const tooltip = screen.getByRole('tooltip');
        expect(fullscreenElement).toContainElement(tooltip);
        expect(tooltip).toHaveTextContent('Ctrl');

        Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => null});
        act(() => {
            document.dispatchEvent(new Event('fullscreenchange'));
        });

        expect(received).toHaveLength(1);
        expect(received[0].isVertical).toBe(false);
        expect(received[0].forcedPlacement).toBe('left');
        expect(screen.getByTestId('host-tooltip')).toBeInTheDocument();
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

        fullscreenElement.remove();
    });

    it('opens the fallback tooltip on focus and closes it on blur and Escape', () => {
        const windowKeydown = jest.fn();
        window.addEventListener('keydown', windowKeydown);

        render(
            <Tooltip
                title='Mute'
                hint='Mutes your microphone'
                shortcut={{default: ['Ctrl', 'Shift', 'Space']}}
            >
                <button
                    type='button'
                    aria-describedby='existing'
                >{'Mic'}</button>
            </Tooltip>,
        );
        const button = screen.getByRole('button', {name: 'Mic'});
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
        expect(button).toHaveAttribute('aria-describedby', 'existing');

        fireEvent.focus(button);
        const tooltip = screen.getByRole('tooltip');
        expect(tooltip).toHaveTextContent('Mute');
        expect(tooltip).toHaveTextContent('Mutes your microphone');
        expect(tooltip).toHaveTextContent('Ctrl');
        expect(tooltip).toHaveTextContent('Shift');
        expect(tooltip).toHaveTextContent('Space');
        expect(button).toHaveAttribute('aria-describedby', `existing ${tooltip.id}`);

        fireEvent.blur(button);
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
        expect(button).toHaveAttribute('aria-describedby', 'existing');

        fireEvent.focus(button);
        expect(screen.getByRole('tooltip')).toBeInTheDocument();
        fireEvent.keyDown(button, {key: 'Escape'});
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

        expect(windowKeydown).toHaveBeenCalledTimes(1);
        window.removeEventListener('keydown', windowKeydown);
    });

    it('closes the tooltip and the Escape layer underneath on one Escape', () => {
        const onEscape = jest.fn();
        function TooltipInLayer(): ReactElement {
            useEscapeLayer(true, onEscape);
            return (
                <Tooltip title='Mute'>
                    <button type='button'>{'Mic'}</button>
                </Tooltip>
            );
        }

        render(<TooltipInLayer/>);
        const button = screen.getByRole('button', {name: 'Mic'});
        fireEvent.focus(button);
        expect(screen.getByRole('tooltip')).toBeInTheDocument();

        fireEvent.keyDown(button, {key: 'Escape'});

        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
        expect(onEscape).toHaveBeenCalledTimes(1);
    });

    it('opens after the hover delay and closes when the pointer leaves', () => {
        jest.useFakeTimers();
        render(
            <Tooltip title='Camera'>
                <button type='button'>{'Camera'}</button>
            </Tooltip>,
        );
        const button = screen.getByRole('button', {name: 'Camera'});

        fireEvent.mouseEnter(button);
        act(() => {
            jest.advanceTimersByTime(399);
        });
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

        act(() => {
            jest.advanceTimersByTime(1);
        });
        expect(screen.getByRole('tooltip')).toHaveTextContent('Camera');

        fireEvent.mouseLeave(button);
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it('clears focus state when disabled so no stale tooltip appears after re-enabling', () => {
        const {rerender} = render(
            <Tooltip title='More options'>
                <button type='button'>{'More'}</button>
            </Tooltip>,
        );
        const button = screen.getByRole('button', {name: 'More'});
        fireEvent.focus(button);
        expect(screen.getByRole('tooltip')).toBeInTheDocument();

        rerender(
            <Tooltip
                title='More options'
                disabled={true}
            >
                <button type='button'>{'More'}</button>
            </Tooltip>,
        );
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

        rerender(
            <Tooltip title='More options'>
                <button type='button'>{'More'}</button>
            </Tooltip>,
        );
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it('cancels a pending hover timer when disabled', () => {
        jest.useFakeTimers();
        const {rerender} = render(
            <Tooltip title='Camera'>
                <button type='button'>{'Camera'}</button>
            </Tooltip>,
        );
        const button = screen.getByRole('button', {name: 'Camera'});
        fireEvent.mouseEnter(button);
        act(() => {
            jest.advanceTimersByTime(200);
        });

        rerender(
            <Tooltip
                title='Camera'
                disabled={true}
            >
                <button type='button'>{'Camera'}</button>
            </Tooltip>,
        );
        act(() => {
            jest.advanceTimersByTime(500);
        });

        rerender(
            <Tooltip title='Camera'>
                <button type='button'>{'Camera'}</button>
            </Tooltip>,
        );
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it('does not show a stale tooltip after an outside click closes a menu that disabled it', () => {
        function MenuHarness(): ReactElement {
            const [open, setOpen] = useState(false);
            useEffect(() => {
                if (!open) {
                    return undefined;
                }
                const close = () => setOpen(false);
                window.addEventListener('mousedown', close);
                return () => window.removeEventListener('mousedown', close);
            }, [open]);

            return (
                <Tooltip
                    title='More options'
                    disabled={open}
                >
                    <button
                        type='button'
                        data-testid='trigger'
                        onClick={() => setOpen(true)}
                    >{'More'}</button>
                </Tooltip>
            );
        }
        render(<MenuHarness/>);
        const trigger = screen.getByTestId('trigger');
        fireEvent.focus(trigger);
        expect(screen.getByRole('tooltip')).toHaveTextContent('More options');

        fireEvent.click(trigger);
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

        fireEvent.blur(trigger);
        fireEvent.mouseDown(document.body);
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it('keeps the trigger handlers and renders nothing while disabled', () => {
        const onClick = jest.fn();
        const {rerender} = render(
            <Tooltip
                title='Mute'
                disabled={true}
            >
                <button
                    type='button'
                    onClick={onClick}
                >{'Mic'}</button>
            </Tooltip>,
        );
        const button = screen.getByRole('button', {name: 'Mic'});

        fireEvent.focus(button);
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
        expect(button).not.toHaveAttribute('aria-describedby');

        fireEvent.click(button);
        expect(onClick).toHaveBeenCalledTimes(1);

        rerender(
            <Tooltip title='Mute'>
                <button
                    type='button'
                    onClick={onClick}
                >{'Mic'}</button>
            </Tooltip>,
        );
        fireEvent.click(screen.getByRole('button', {name: 'Mic'}));
        expect(onClick).toHaveBeenCalledTimes(2);
    });
});
