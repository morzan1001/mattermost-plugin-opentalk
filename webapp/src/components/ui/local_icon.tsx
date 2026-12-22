import type {ReactElement} from 'react';

// @mattermost/compass-icons 0.1.67 has no mute-all or pin-off glyph; these neutral marks cover those gaps.
const svgProps = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
};

export function MuteAllIcon({size = 18}: {size?: number}): ReactElement {
    return (
        <svg
            {...svgProps}
            width={size}
            height={size}
        >
            <line
                x1='2'
                x2='22'
                y1='2'
                y2='22'
            />
            <circle
                cx='9'
                cy='8'
                r='3.5'
            />
            <path d='M2.5 20v-1.5a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5V20'/>
            <path d='M16 4.6a3.5 3.5 0 0 1 0 6.8'/>
            <path d='M21.5 20v-1.5a5 5 0 0 0-3.5-4.77'/>
        </svg>
    );
}

// Compass .icon-12 renders a 14.4px box; matching it keeps the pinned and unpinned glyphs the same size.
export function PinOffIcon({size = 14.4}: {size?: number}): ReactElement {
    return (
        <svg
            {...svgProps}
            width={size}
            height={size}
        >
            <line
                x1='2'
                x2='22'
                y1='2'
                y2='22'
            />
            <line
                x1='12'
                x2='12'
                y1='17'
                y2='22'
            />
            <path d='M9 4h8v8.6a2 2 0 0 0 .3 1L19 17H8'/>
        </svg>
    );
}
