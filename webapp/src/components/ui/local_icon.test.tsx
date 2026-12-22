import {render} from '@testing-library/react';

import {MuteAllIcon, PinOffIcon} from './local_icon';

describe('local icon fallbacks', () => {
    it('renders the mute-all mark hidden from assistive tech', () => {
        const {container} = render(<MuteAllIcon/>);
        const svg = container.querySelector('svg');

        expect(svg).toHaveAttribute('aria-hidden', 'true');
        expect(svg).toHaveAttribute('width', '18');
        expect(svg?.querySelector('circle')).not.toBeNull();
    });

    it('defaults the pin-off mark to the compass .icon-12 box', () => {
        const {container} = render(<PinOffIcon/>);
        const svg = container.querySelector('svg');

        expect(svg).toHaveAttribute('width', '14.4');
        expect(svg).toHaveAttribute('height', '14.4');
    });

    it('renders the pin-off mark at the requested size', () => {
        const {container} = render(<PinOffIcon size={16}/>);
        const svg = container.querySelector('svg');

        expect(svg).toHaveAttribute('aria-hidden', 'true');
        expect(svg).toHaveAttribute('width', '16');
        expect(svg).toHaveAttribute('height', '16');
    });
});
