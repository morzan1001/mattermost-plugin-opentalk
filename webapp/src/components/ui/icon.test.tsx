import {render} from '@testing-library/react';

import {Icon} from './icon';

describe('Icon', () => {
    it('renders a decorative compass glyph with reset spacing', () => {
        const {container} = render(<Icon name='microphone'/>);
        const icon = container.querySelector('i');

        expect(icon).toHaveClass('icon', 'icon-microphone', 'icon--no-spacing');
        expect(icon).toHaveAttribute('aria-hidden', 'true');
        expect(icon).not.toHaveClass('icon-20');
    });

    it('adds the size and custom classes', () => {
        const {container} = render(
            <Icon
                name='phone-hangup'
                size={20}
                className='extra'
            />,
        );
        const icon = container.querySelector('i');

        expect(icon).toHaveClass('icon-phone-hangup', 'icon-20', 'extra');
    });
});
