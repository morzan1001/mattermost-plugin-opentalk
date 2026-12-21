import {useEffect, useState} from 'react';

// The fullscreen element is promoted to the top layer and hides anything left
// on the body, so in-call overlays must portal into it while it exists.
export function useOverlayRoot(): Element {
    const [root, setRoot] = useState<Element>(() => document.fullscreenElement ?? document.body);

    useEffect(() => {
        const onChange = () => setRoot(document.fullscreenElement ?? document.body);
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    return root;
}
