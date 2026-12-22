import {useEffect, useState} from 'react';

// Default corner of the call widget (Q-03 B): the channel column's bottom-left, above the composer.
export const FLOATING_MARGIN = 16;
export const WIDGET_CORNER_BOTTOM = 120;
export const WIDGET_DEFAULT_WIDTH = 360;
export const WIDGET_DEFAULT_HEIGHT = 160;
export const FLOATING_GAP = 8;

function measureLeft(): number {
    const column = document.getElementById('channel_view');
    const rect = column?.getBoundingClientRect();
    return rect && rect.width > 0 ? rect.left + FLOATING_MARGIN : FLOATING_MARGIN;
}

// Floating surfaces stack above the widget's default corner; outside a channel they keep the viewport margin.
export function useFloatingLeft(): number {
    const [left, setLeft] = useState(measureLeft);
    useEffect(() => {
        const update = () => setLeft(measureLeft());
        update();
        const column = document.getElementById('channel_view');
        let observer: ResizeObserver | null = null;
        if (column) {
            observer = new ResizeObserver(update);
            observer.observe(column);
        }
        window.addEventListener('resize', update);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', update);
        };
    }, []);
    return left;
}
