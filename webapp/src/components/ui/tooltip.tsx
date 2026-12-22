import type {FocusEvent, MouseEvent, ReactElement, ReactNode} from 'react';
import {cloneElement, createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import ReactDOM from 'react-dom';

import './tooltip.css';

import {useFullscreenElement, useOverlayRoot} from '../../hooks/use_overlay_root';

const HOVER_DELAY = 400;
const GAP = 8;
const MARGIN = 8;

// Mattermost's WithTooltip reads the host's IntlProvider, which the body-level session root renders outside.
const HostTooltipAllowed = createContext(true);

export function HostTooltipScope({allowHost, children}: {allowHost: boolean; children: ReactNode}): ReactElement {
    return (
        <HostTooltipAllowed.Provider value={allowHost}>
            {children}
        </HostTooltipAllowed.Provider>
    );
}

export type TooltipShortcutKey = string | {id: string; defaultMessage?: string};

export interface TooltipShortcut {
    default: TooltipShortcutKey[];
    mac?: TooltipShortcutKey[];
}

export type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right';

export interface TooltipProps {
    title: ReactNode;
    hint?: ReactNode;
    shortcut?: TooltipShortcut;
    placement?: TooltipPlacement;
    disabled?: boolean;

    // Must be a DOM element or forward ref and props: the host WithTooltip clones it with a ref.
    children: ReactElement;
}

interface TriggerProps {
    onMouseEnter?: (e: MouseEvent<HTMLElement>) => void;
    onMouseLeave?: (e: MouseEvent<HTMLElement>) => void;
    onFocus?: (e: FocusEvent<HTMLElement>) => void;
    onBlur?: (e: FocusEvent<HTMLElement>) => void;
    'aria-describedby'?: string;
}

function isMac(): boolean {
    return typeof navigator !== 'undefined' && (/Mac|iPhone|iPad/).test(`${navigator.platform} ${navigator.userAgent}`);
}

function shortcutLabel(key: TooltipShortcutKey): string {
    return typeof key === 'string' ? key : key.defaultMessage ?? key.id;
}

function FallbackTooltip({title, hint, shortcut, placement = 'top', disabled, children}: TooltipProps): ReactElement {
    const root = useOverlayRoot();
    const id = useId();
    const [triggerEl, setTriggerEl] = useState<HTMLElement | null>(null);
    const [hovered, setHovered] = useState(false);
    const [hoveredReady, setHoveredReady] = useState(false);
    const [focused, setFocused] = useState(false);
    const [prevDisabled, setPrevDisabled] = useState(disabled);
    const tooltipRef = useRef<HTMLDivElement>(null);

    const shown = !disabled && (focused || hoveredReady);

    if (prevDisabled !== disabled) {
        setPrevDisabled(disabled);
        if (disabled) {
            setFocused(false);
            setHovered(false);
            setHoveredReady(false);
        }
    }

    useEffect(() => {
        if (disabled || !hovered) {
            return undefined;
        }
        const timer = window.setTimeout(() => setHoveredReady(true), HOVER_DELAY);
        return () => window.clearTimeout(timer);
    }, [disabled, hovered]);

    useEffect(() => {
        if (!shown) {
            return undefined;
        }
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') {
                return;
            }
            setFocused(false);
            setHovered(false);
            setHoveredReady(false);
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [shown]);

    useLayoutEffect(() => {
        if (!shown) {
            return;
        }
        const tipEl = tooltipRef.current;
        if (!triggerEl || !tipEl) {
            return;
        }
        const rect = triggerEl.getBoundingClientRect();
        const tip = tipEl.getBoundingClientRect();
        const triggerCenterX = rect.left + (rect.width / 2);
        const triggerCenterY = rect.top + (rect.height / 2);
        let left = triggerCenterX - (tip.width / 2);
        let top = rect.top - tip.height - GAP;
        if (placement === 'bottom') {
            top = rect.bottom + GAP;
        } else if (placement === 'left') {
            left = rect.left - tip.width - GAP;
            top = triggerCenterY - (tip.height / 2);
        } else if (placement === 'right') {
            left = rect.right + GAP;
            top = triggerCenterY - (tip.height / 2);
        }
        const maxLeft = Math.max(MARGIN, window.innerWidth - tip.width - MARGIN);
        const maxTop = Math.max(MARGIN, window.innerHeight - tip.height - MARGIN);
        tipEl.style.left = `${Math.min(Math.max(MARGIN, left), maxLeft)}px`;
        tipEl.style.top = `${Math.min(Math.max(MARGIN, top), maxTop)}px`;
        tipEl.style.visibility = 'visible';
    }, [shown, placement, triggerEl]);

    const childProps = children.props as TriggerProps;
    const describedBy = shown ? [childProps['aria-describedby'], id].filter(Boolean).join(' ') : childProps['aria-describedby'];

    const triggerChild = cloneElement(children as ReactElement<TriggerProps>, {
        onMouseEnter: (e: MouseEvent<HTMLElement>) => {
            childProps.onMouseEnter?.(e);
            setTriggerEl(e.currentTarget);
            setHovered(true);
        },
        onMouseLeave: (e: MouseEvent<HTMLElement>) => {
            childProps.onMouseLeave?.(e);
            setHovered(false);
            setHoveredReady(false);
        },
        onFocus: (e: FocusEvent<HTMLElement>) => {
            childProps.onFocus?.(e);
            setTriggerEl(e.currentTarget);
            setFocused(true);
        },
        onBlur: (e: FocusEvent<HTMLElement>) => {
            childProps.onBlur?.(e);
            setFocused(false);
        },
        'aria-describedby': describedBy,
    });

    let keys: TooltipShortcutKey[] = [];
    if (shortcut) {
        keys = (isMac() && shortcut.mac) ? shortcut.mac : shortcut.default;
    }

    return (
        <>
            {triggerChild}
            {shown && ReactDOM.createPortal(
                <div
                    ref={tooltipRef}
                    id={id}
                    role='tooltip'
                    className='ot-tooltip'
                    style={{left: 0, top: 0, visibility: 'hidden'}}
                >
                    <span className='ot-tooltip__title'>{title}</span>
                    {hint && <span className='ot-tooltip__hint'>{hint}</span>}
                    {keys.length > 0 && (
                        <span className='ot-tooltip__shortcut'>
                            {keys.map((key) => {
                                const label = shortcutLabel(key);
                                return (
                                    <kbd
                                        key={label}
                                        className='ot-tooltip__key'
                                    >
                                        {label}
                                    </kbd>
                                );
                            })}
                        </span>
                    )}
                </div>,
                root,
            )}
        </>
    );
}

export function Tooltip(props: TooltipProps): ReactElement {
    const fullscreenElement = useFullscreenElement();
    const hostAllowed = useContext(HostTooltipAllowed);
    const Host = hostAllowed ? window.WebappUtils?.components?.WithTooltip : undefined;

    // The host tooltip portals into #root-portal on the body, which the fullscreen top layer hides.
    if (Host && !fullscreenElement) {
        return (
            <Host
                title={props.title}
                hint={props.hint}
                shortcut={props.shortcut}
                isVertical={props.placement !== 'left' && props.placement !== 'right'}
                forcedPlacement={props.placement}
                disabled={props.disabled}
            >
                {props.children}
            </Host>
        );
    }
    return (
        <FallbackTooltip
            title={props.title}
            hint={props.hint}
            shortcut={props.shortcut}
            placement={props.placement}
            disabled={props.disabled}
        >
            {props.children}
        </FallbackTooltip>
    );
}
