import {useEffect, useState} from 'react';

export function useFullscreenElement(): Element | null {
    const [element, setElement] = useState<Element | null>(() => document.fullscreenElement);

    useEffect(() => {
        const onChange = () => setElement(document.fullscreenElement);
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    return element;
}

// The fullscreen element is promoted to the top layer and hides anything left
// on the body, so in-call overlays must portal into it while it exists.
export function useOverlayRoot(): Element {
    return useFullscreenElement() ?? document.body;
}
