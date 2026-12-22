import type {ReactElement} from 'react';

export type IconSize = 12 | 16 | 20 | 28 | 32;

export interface IconProps {
    name: string;
    size?: IconSize;
    className?: string;
}

export function Icon({name, size, className}: IconProps): ReactElement {
    const classes = ['icon', `icon-${name}`, 'icon--no-spacing'];
    if (size) {
        classes.push(`icon-${size}`);
    }
    if (className) {
        classes.push(className);
    }
    return (
        <i
            className={classes.join(' ')}
            aria-hidden='true'
        />
    );
}
