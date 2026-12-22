import type React from 'react';
import {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import ReactDOM from 'react-dom';
import {useSelector} from 'react-redux';

import './component.css';

import {
    mute,
    kick,
    ban,
    grantModerator,
    revokeModerator,
    resetHand,
    grantScreenShare,
    revokeScreenShare,
} from '../../conference/controller';
import {useEscapeLayer} from '../../hooks/use_escape_layer';
import {useOverlayRoot} from '../../hooks/use_overlay_root';
import type {Translatable} from '../../util/i18n';
import {useT} from '../../util/i18n';
import {selectIsHost, selectIsRoomOwner, selectLocalParticipantId, selectParticipantsById} from '../../util/selectors';
import {Icon} from '../ui/icon';
import {Tooltip} from '../ui/tooltip';

const MENU_ITEM_SELECTOR = '[role="menuitem"]:not(:disabled)';
const MENU_GAP = 4;
const VIEWPORT_MARGIN = 8;

type MenuItem = {
    key: string;
    testId: string;
    label: Translatable;
    icon: string;
    danger?: boolean;
    action: () => void;
};

type MenuPosition = {top: number; left: number; maxHeight: number};

function menuTopLimit(trigger: HTMLElement): number {
    const header = trigger.closest('.ot-expanded-view')?.querySelector('.ot-expanded-header');
    return Math.max(VIEWPORT_MARGIN, (header?.getBoundingClientRect().bottom ?? 0) + VIEWPORT_MARGIN);
}

function menuLeft(rect: DOMRect, menuWidth: number, viewportWidth: number): number {
    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - menuWidth - VIEWPORT_MARGIN);

    // Right edges align to the trigger; flip to the left edge when that would cross the left margin.
    let left = rect.right - menuWidth;
    if (left < VIEWPORT_MARGIN) {
        left = rect.left;
    }
    return Math.min(Math.max(VIEWPORT_MARGIN, left), maxLeft);
}

function menuPosition(trigger: HTMLElement, menuWidth: number, menuHeight: number): MenuPosition {
    const rect = trigger.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const topLimit = menuTopLimit(trigger);
    const spaceBelow = Math.max(0, viewportHeight - rect.bottom - MENU_GAP - VIEWPORT_MARGIN);
    const spaceAbove = Math.max(0, rect.top - MENU_GAP - topLimit);
    const left = menuLeft(rect, menuWidth, window.innerWidth);

    let openUp: boolean;
    if (menuHeight > 0 && menuHeight <= spaceBelow) {
        openUp = false;
    } else if (menuHeight > 0 && menuHeight <= spaceAbove) {
        openUp = true;
    } else {
        openUp = spaceAbove > spaceBelow;
    }

    if (openUp) {
        const maxHeight = menuHeight > 0 ? Math.min(menuHeight, spaceAbove) : spaceAbove;
        const top = Math.max(topLimit, rect.top - MENU_GAP - maxHeight);
        return {top, left, maxHeight: Math.min(maxHeight, Math.max(0, viewportHeight - VIEWPORT_MARGIN - top))};
    }
    const maxHeight = menuHeight > 0 ? Math.min(menuHeight, spaceBelow) : spaceBelow;
    const top = Math.min(
        Math.max(rect.bottom + MENU_GAP, topLimit),
        Math.max(VIEWPORT_MARGIN, viewportHeight - VIEWPORT_MARGIN - maxHeight),
    );
    return {top, left, maxHeight: Math.min(maxHeight, Math.max(0, viewportHeight - VIEWPORT_MARGIN - top))};
}

export interface ParticipantMenuProps {
    participantId: string;
}

export const ParticipantMenu: React.FC<ParticipantMenuProps> = ({participantId}) => {
    const t = useT();
    const isHost = useSelector(selectIsHost);
    const selfIsRoomOwner = useSelector(selectIsRoomOwner);
    const localParticipantId = useSelector(selectLocalParticipantId);
    const byId = useSelector(selectParticipantsById);
    const [position, setPosition] = useState<MenuPosition | null>(null);
    const [activeIndex, setActiveIndex] = useState(0);

    // In fullscreen the top layer hides the body; the hook follows the change even when the tile does not re-render.
    const root = useOverlayRoot();
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const focusLastOnOpen = useRef(false);
    const menuId = useId();

    const open = position !== null;

    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const onMouseDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
                return;
            }
            setPosition(null);
        };
        window.addEventListener('mousedown', onMouseDown);
        return () => window.removeEventListener('mousedown', onMouseDown);
    }, [open]);

    useEffect(() => {
        if (!open) {
            return;
        }
        const items = menuRef.current?.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR);
        if (!items || items.length === 0) {
            return;
        }
        const index = focusLastOnOpen.current ? items.length - 1 : 0;
        items[index].focus();
        setActiveIndex(index);
    }, [open]);

    useLayoutEffect(() => {
        if (!open) {
            return;
        }
        const trigger = triggerRef.current;
        const menu = menuRef.current;
        if (!trigger || !menu) {
            return;
        }
        const next = menuPosition(trigger, menu.getBoundingClientRect().width, menu.scrollHeight);
        setPosition((prev) => (prev && prev.top === next.top && prev.left === next.left && prev.maxHeight === next.maxHeight ? prev : next));
    }, [open]);

    useEscapeLayer(open, () => {
        setPosition(null);
        triggerRef.current?.focus();
    });

    if (!isHost || participantId === localParticipantId) {
        return null;
    }

    const participant = byId[participantId];
    const displayName = participant?.displayName || participantId.slice(0, 8);
    const isModerator = participant?.role === 'moderator';
    const handRaised = participant?.handRaised === true;

    // The roomserver protects the owner from role changes, kicks and bans, and
    // lets only the owner kick moderators.
    const isOwner = participant?.isRoomOwner === true;
    const registered = participant?.kind === 'registered';
    const canKick = !isOwner && (!isModerator || selfIsRoomOwner);

    // Promotion needs a registered account; 3.0 also refuses its guest role (uninvited users).
    const canPromote = registered && participant?.role === 'user' && !isOwner;
    const canDemote = isModerator && !isOwner;
    const canBan = registered && !isOwner;

    const regularItems: MenuItem[] = [
        {
            key: 'mute',
            testId: `participant-menu-mute-${participantId}`,
            label: {de: 'Stummschalten', en: 'Mute'},
            icon: 'microphone-off',
            action: () => mute(participantId),
        },
    ];
    if (handRaised) {
        regularItems.push({
            key: 'lower-hand',
            testId: `participant-menu-lower-hand-${participantId}`,
            label: {de: 'Hand senken', en: 'Lower hand'},
            icon: 'hand-right-outline',
            action: () => resetHand(participantId),
        });
    }
    if (canDemote) {
        regularItems.push({
            key: 'role-toggle',
            testId: `participant-menu-role-toggle-${participantId}`,
            label: {de: 'Moderator entfernen', en: 'Remove moderator'},
            icon: 'crown-outline',
            action: () => revokeModerator(participantId),
        });
    }
    if (canPromote) {
        regularItems.push({
            key: 'role-toggle',
            testId: `participant-menu-role-toggle-${participantId}`,
            label: {de: 'Zum Moderator machen', en: 'Make moderator'},
            icon: 'crown-outline',
            action: () => grantModerator(participantId),
        });
    }
    regularItems.push(
        {
            key: 'grant-screen-share',
            testId: `participant-menu-grant-screen-share-${participantId}`,
            label: {de: 'Bildschirmfreigabe erlauben', en: 'Allow screen share'},
            icon: 'monitor-share',
            action: () => grantScreenShare(participantId),
        },
        {
            key: 'revoke-screen-share',
            testId: `participant-menu-revoke-screen-share-${participantId}`,
            label: {de: 'Bildschirmfreigabe entziehen', en: 'Revoke screen share'},
            icon: 'monitor-off',
            action: () => revokeScreenShare(participantId),
        },
    );

    const dangerItems: MenuItem[] = [];
    if (canKick) {
        dangerItems.push({
            key: 'kick',
            testId: `participant-menu-kick-${participantId}`,
            label: {de: 'Entfernen', en: 'Kick'},
            icon: 'account-minus-outline',
            danger: true,
            action: () => kick(participantId),
        });
    }
    if (canBan) {
        dangerItems.push({
            key: 'ban',
            testId: `participant-menu-ban-${participantId}`,
            label: {de: 'Verbannen', en: 'Ban'},
            icon: 'cancel',
            danger: true,
            action: () => ban(participantId),
        });
    }

    const menuItemEls = (): HTMLElement[] => Array.from(menuRef.current?.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR) ?? []);

    const focusItem = (index: number) => {
        const items = menuItemEls();
        if (items.length === 0) {
            return;
        }
        items[((index % items.length) + items.length) % items.length].focus();
    };

    const openMenu = (focusLast: boolean) => {
        focusLastOnOpen.current = focusLast;
        setPosition(menuPosition(triggerRef.current!, 0, 0));
    };

    const toggleMenu = () => {
        if (open) {
            setPosition(null);
            return;
        }
        openMenu(false);
    };

    const onTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') {
            return;
        }
        e.preventDefault();
        if (open) {
            focusItem(e.key === 'ArrowDown' ? 0 : -1);
            return;
        }
        openMenu(e.key === 'ArrowUp');
    };

    const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        const items = menuItemEls();
        if (items.length === 0) {
            return;
        }
        const current = items.findIndex((item) => item === document.activeElement);
        switch (e.key) {
        case 'ArrowDown':
            e.preventDefault();
            focusItem(current < 0 ? 0 : current + 1);
            break;
        case 'ArrowUp':
            e.preventDefault();
            focusItem(current < 0 ? items.length - 1 : current - 1);
            break;
        case 'Home':
            e.preventDefault();
            focusItem(0);
            break;
        case 'End':
            e.preventDefault();
            focusItem(items.length - 1);
            break;
        case 'Tab':
            triggerRef.current?.focus();
            setPosition(null);
            break;
        default:
            break;
        }
    };

    const runAndClose = (action: () => void) => () => {
        action();
        setPosition(null);
        triggerRef.current?.focus();
    };

    const triggerLabel = t({de: 'Weitere Optionen', en: 'More options'});
    const menuLabel = `${triggerLabel}: ${displayName}`;

    const renderItem = (item: MenuItem, index: number) => (
        <button
            key={item.key}
            type='button'
            role='menuitem'
            tabIndex={index === activeIndex ? 0 : -1}
            data-testid={item.testId}
            aria-label={`${t(item.label)}: ${displayName}`}
            className={item.danger ? 'ot-participant-menu__item ot-participant-menu__item--danger' : 'ot-participant-menu__item'}
            onFocus={() => setActiveIndex(index)}
            onClick={runAndClose(item.action)}
        >
            <Icon
                name={item.icon}
                size={16}
                className='ot-participant-menu__icon'
            />
            {t(item.label)}
        </button>
    );

    return (
        <>
            <Tooltip
                title={triggerLabel}
                disabled={open}
            >
                <button
                    ref={triggerRef}
                    type='button'
                    data-testid={`participant-menu-trigger-${participantId}`}
                    aria-label={menuLabel}
                    aria-haspopup='menu'
                    aria-expanded={open}
                    aria-controls={open ? menuId : undefined}
                    className='ot-participant-menu__trigger'
                    onClick={toggleMenu}
                    onKeyDown={onTriggerKeyDown}
                >
                    <Icon
                        name='dots-horizontal'
                        size={12}
                    />
                </button>
            </Tooltip>
            {/* Portaled out of the tree: the tile root clips overflow, so an in-tree popover would be cut off. */}
            {position && ReactDOM.createPortal(
                <div
                    ref={menuRef}
                    id={menuId}
                    role='menu'
                    aria-label={menuLabel}
                    className='ot-participant-menu ot-z-menu'
                    style={position}
                    onKeyDown={onMenuKeyDown}
                >
                    {regularItems.map(renderItem)}
                    {dangerItems.length > 0 && (
                        <div
                            role='separator'
                            className='ot-participant-menu__separator'
                        />
                    )}
                    {dangerItems.map((item, index) => renderItem(item, regularItems.length + index))}
                </div>,
                root,
            )}
        </>
    );
};
