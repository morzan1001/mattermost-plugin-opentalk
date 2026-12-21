import {renderHook} from '@testing-library/react';

import {useEscapeLayer} from './use_escape_layer';

function pressEscape(target: EventTarget = window): void {
    target.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
}

describe('useEscapeLayer', () => {
    it('closes only the most recently opened layer', () => {
        const view = jest.fn();
        const menu = jest.fn();
        renderHook(() => useEscapeLayer(true, view));
        const menuLayer = renderHook(({open}) => useEscapeLayer(open, menu), {initialProps: {open: true}});

        pressEscape();
        expect(menu).toHaveBeenCalledTimes(1);
        expect(view).not.toHaveBeenCalled();

        menuLayer.rerender({open: false});
        pressEscape();
        expect(view).toHaveBeenCalledTimes(1);
        expect(menu).toHaveBeenCalledTimes(1);
    });

    it('leaves Escape in a text field to the field', () => {
        const onEscape = jest.fn();
        renderHook(() => useEscapeLayer(true, onEscape));
        const composer = document.createElement('textarea');
        document.body.appendChild(composer);
        try {
            pressEscape(composer);
        } finally {
            composer.remove();
        }

        expect(onEscape).not.toHaveBeenCalled();
    });

    it('calls the latest handler and stops listening once every layer closed', () => {
        const first = jest.fn();
        const second = jest.fn();
        const layer = renderHook(({fn}) => useEscapeLayer(true, fn), {initialProps: {fn: first}});
        layer.rerender({fn: second});

        pressEscape();
        expect(second).toHaveBeenCalledTimes(1);
        expect(first).not.toHaveBeenCalled();

        layer.unmount();
        pressEscape();
        expect(second).toHaveBeenCalledTimes(1);
    });
});
