import {readFileSync} from 'fs';
import {resolve} from 'path';

import {render, screen, fireEvent} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({
    mute: jest.fn(),
    kick: jest.fn(),
    ban: jest.fn(),
    grantModerator: jest.fn(),
    revokeModerator: jest.fn(),
    resetHand: jest.fn(),
    grantScreenShare: jest.fn(),
    revokeScreenShare: jest.fn(),
}));

import {ParticipantMenu} from './component';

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
import type {ParticipantInfo} from '../../store/slice_participants';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

const stateKey = PLUGIN_STATE_KEY;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore(session: any = {}, participants: Record<string, ParticipantInfo> = {}, locale = 'en') {
    return createStore(() => ({
        [stateKey]: {
            session: {
                isHost: false,
                localParticipantId: 'me',
                ...session,
            },
            participants: {
                byId: participants,
                order: Object.keys(participants),
            },
        },
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {u1: {locale}},
            },
        },
    }));
}

beforeEach(() => {
    jest.clearAllMocks();
});

function renderMenu(
    session: Record<string, unknown> = {},
    participants: Record<string, ParticipantInfo> = {p1: {id: 'p1', displayName: 'Alice'}},
    locale = 'en',
) {
    return render(
        <Provider store={makeStore({isHost: true, ...session}, participants, locale)}>
            <ParticipantMenu participantId='p1'/>
        </Provider>,
    );
}

function openMenu() {
    fireEvent.click(screen.getByTestId('participant-menu-trigger-p1'));
}

describe('ParticipantMenu', () => {
    it('renders nothing when the viewer is not host', () => {
        const store = makeStore({isHost: false}, {p1: {id: 'p1', displayName: 'Alice'}});
        const {container} = render(
            <Provider store={store}>
                <ParticipantMenu participantId='p1'/>
            </Provider>,
        );
        expect(container.firstChild).toBeNull();
    });

    it('renders nothing for the local participant (no self-moderation)', () => {
        const store = makeStore({isHost: true, localParticipantId: 'p1'}, {p1: {id: 'p1', displayName: 'Alice'}});
        const {container} = render(
            <Provider store={store}>
                <ParticipantMenu participantId='p1'/>
            </Provider>,
        );
        expect(container.firstChild).toBeNull();
    });

    it('renders the trigger for a host viewing a remote participant', () => {
        renderMenu();
        const trigger = screen.getByTestId('participant-menu-trigger-p1');
        expect(trigger).toBeInTheDocument();
        expect(trigger).toHaveAttribute('type', 'button');
        expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
        expect(trigger).toHaveAttribute('aria-label', 'More options: Alice');
        expect(trigger).not.toHaveAttribute('title');
        expect(trigger.querySelector('i')).toHaveClass('icon', 'icon-dots-horizontal', 'icon-12', 'icon--no-spacing');
        expect(trigger.querySelector('i')).toHaveAttribute('aria-hidden', 'true');
    });

    it('shows the tooltip on trigger focus and dismisses it on blur', () => {
        renderMenu();
        const trigger = screen.getByTestId('participant-menu-trigger-p1');

        fireEvent.focus(trigger);

        const tooltip = screen.getByRole('tooltip');
        expect(tooltip).toHaveTextContent('More options');
        expect(trigger).toHaveAttribute('aria-describedby', tooltip.id);

        fireEvent.blur(trigger);
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it('does not show the menu items until the trigger is clicked', () => {
        renderMenu();
        expect(screen.queryByTestId('participant-menu-mute-p1')).not.toBeInTheDocument();
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('wires aria-controls to the open menu and marks the trigger expanded', () => {
        renderMenu();
        const trigger = screen.getByTestId('participant-menu-trigger-p1');
        expect(trigger).not.toHaveAttribute('aria-controls');

        openMenu();

        const menu = screen.getByRole('menu', {name: 'More options: Alice'});
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
        expect(trigger).toHaveAttribute('aria-controls', menu.id);
        expect(menu).toHaveClass('ot-participant-menu', 'ot-z-menu');
    });

    it('mute item calls mute with the participant id and closes the menu', () => {
        renderMenu();
        const trigger = screen.getByTestId('participant-menu-trigger-p1');
        openMenu();
        expect(screen.getByTestId('participant-menu-mute-p1').parentElement).toHaveClass('ot-z-menu');
        fireEvent.click(screen.getByTestId('participant-menu-mute-p1'));
        expect(mute).toHaveBeenCalledWith('p1');
        expect(screen.queryByTestId('participant-menu-mute-p1')).not.toBeInTheDocument();
        expect(trigger).toHaveFocus();
    });

    it('exposes every item as a menuitem named for the participant with a leading compass icon', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', role: 'user', kind: 'registered', handRaised: true}});
        openMenu();

        const names = screen.getAllByRole('menuitem').map((item) => item.getAttribute('aria-label'));
        expect(names).toEqual([
            'Mute: Alice',
            'Lower hand: Alice',
            'Make moderator: Alice',
            'Allow screen share: Alice',
            'Revoke screen share: Alice',
            'Kick: Alice',
            'Ban: Alice',
        ]);

        const expectedIcons: Record<string, string> = {
            'participant-menu-mute-p1': 'microphone-off',
            'participant-menu-lower-hand-p1': 'hand-right-outline',
            'participant-menu-role-toggle-p1': 'crown-outline',
            'participant-menu-grant-screen-share-p1': 'monitor-share',
            'participant-menu-revoke-screen-share-p1': 'monitor-off',
            'participant-menu-kick-p1': 'account-minus-outline',
            'participant-menu-ban-p1': 'cancel',
        };
        for (const [testId, glyph] of Object.entries(expectedIcons)) {
            const icon = screen.getByTestId(testId).querySelector('i');
            expect(icon).toHaveClass('icon', `icon-${glyph}`, 'icon-16', 'icon--no-spacing', 'ot-participant-menu__icon');
            expect(icon).toHaveAttribute('aria-hidden', 'true');
        }
    });

    it('marks kick and ban as destructive separate from the regular items', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', role: 'user', kind: 'registered'}});
        openMenu();

        const separator = screen.getByRole('separator');
        const revoke = screen.getByTestId('participant-menu-revoke-screen-share-p1');
        const kickItem = screen.getByTestId('participant-menu-kick-p1');
        const banItem = screen.getByTestId('participant-menu-ban-p1');
        expect(revoke.compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(separator.compareDocumentPosition(kickItem) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(kickItem).toHaveClass('ot-participant-menu__item--danger');
        expect(banItem).toHaveClass('ot-participant-menu__item--danger');
        expect(screen.getByTestId('participant-menu-mute-p1')).not.toHaveClass('ot-participant-menu__item--danger');
    });

    it('styles danger item states with the contrast-safe danger surface tokens', () => {
        const css = readFileSync(resolve(__dirname, 'component.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        expect(css).toMatch(/\.ot-participant-menu__item--danger:hover:not\(:disabled\)\s*\{[^}]*background:\s*var\(--ot-accent-danger-bg-hover\);[^}]*color:\s*var\(--ot-accent-danger-fg\);/);
        expect(css).toMatch(/\.ot-participant-menu__item--danger:active:not\(:disabled\)\s*\{[^}]*background:\s*var\(--ot-accent-danger-bg-active\);[^}]*color:\s*var\(--ot-accent-danger-fg\);/);
        expect(css).toMatch(/\.ot-participant-menu__item--danger:focus-visible\s*\{[^}]*background:\s*var\(--ot-accent-danger-bg\);[^}]*color:\s*var\(--ot-accent-danger-fg\);/);
        expect(css).not.toMatch(/--danger[^}]*var\(--error-text\)/);
    });

    it('omits the separator when no destructive item is offered', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', role: 'moderator', kind: 'registered', isRoomOwner: true}});
        openMenu();
        expect(screen.queryByRole('separator')).not.toBeInTheDocument();
        expect(screen.getByTestId('participant-menu-mute-p1')).toBeInTheDocument();
    });

    it('focuses the first item when opened and keeps a roving tabindex', () => {
        renderMenu();
        openMenu();

        const items = screen.getAllByRole('menuitem');
        expect(items[0]).toHaveFocus();
        expect(items[0]).toHaveAttribute('tabindex', '0');
        expect(items[1]).toHaveAttribute('tabindex', '-1');
    });

    it('moves focus with ArrowDown, ArrowUp, Home and End, wrapping at the ends', () => {
        renderMenu();
        openMenu();
        const items = screen.getAllByRole('menuitem');
        const last = items[items.length - 1];

        fireEvent.keyDown(items[0], {key: 'ArrowDown'});
        expect(items[1]).toHaveFocus();
        expect(items[1]).toHaveAttribute('tabindex', '0');
        expect(items[0]).toHaveAttribute('tabindex', '-1');

        fireEvent.keyDown(items[1], {key: 'ArrowUp'});
        expect(items[0]).toHaveFocus();

        fireEvent.keyDown(items[0], {key: 'ArrowUp'});
        expect(last).toHaveFocus();

        fireEvent.keyDown(last, {key: 'ArrowDown'});
        expect(items[0]).toHaveFocus();

        fireEvent.keyDown(items[0], {key: 'End'});
        expect(last).toHaveFocus();

        fireEvent.keyDown(last, {key: 'Home'});
        expect(items[0]).toHaveFocus();
    });

    it('opens from the trigger with ArrowDown on the first item and ArrowUp on the last', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', role: 'user', kind: 'registered'}});
        const trigger = screen.getByTestId('participant-menu-trigger-p1');

        fireEvent.keyDown(trigger, {key: 'ArrowDown'});
        expect(screen.getAllByRole('menuitem')[0]).toHaveFocus();

        fireEvent.keyDown(window, {key: 'Escape'});
        expect(trigger).toHaveFocus();

        fireEvent.keyDown(trigger, {key: 'ArrowUp'});
        const items = screen.getAllByRole('menuitem');
        expect(items[items.length - 1]).toHaveFocus();
        expect(items[items.length - 1]).toHaveAccessibleName('Ban: Alice');
    });

    it('closes on Tab and leaves focus on the trigger', () => {
        renderMenu();
        const trigger = screen.getByTestId('participant-menu-trigger-p1');
        openMenu();
        fireEvent.keyDown(screen.getByTestId('participant-menu-mute-p1'), {key: 'Tab'});
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        expect(trigger).toHaveFocus();
    });

    it('shows the lower-hand item only when handRaised is true', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', handRaised: false}});
        openMenu();
        expect(screen.queryByTestId('participant-menu-lower-hand-p1')).not.toBeInTheDocument();
    });

    it('lower-hand item calls resetHand with the participant id when handRaised is true', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', handRaised: true}});
        openMenu();
        fireEvent.click(screen.getByTestId('participant-menu-lower-hand-p1'));
        expect(resetHand).toHaveBeenCalledWith('p1');
    });

    it('role-toggle offers "make moderator" for a registered user and calls grantModerator', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', role: 'user', kind: 'registered'}});
        openMenu();
        const item = screen.getByTestId('participant-menu-role-toggle-p1');
        expect(item).toHaveTextContent('Make moderator');
        fireEvent.click(item);
        expect(grantModerator).toHaveBeenCalledWith('p1');
        expect(revokeModerator).not.toHaveBeenCalled();
    });

    it('role-toggle offers "remove moderator" for a moderator and calls revokeModerator', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', role: 'moderator'}});
        openMenu();
        const item = screen.getByTestId('participant-menu-role-toggle-p1');
        expect(item).toHaveTextContent('Remove moderator');
        fireEvent.click(item);
        expect(revokeModerator).toHaveBeenCalledWith('p1');
        expect(grantModerator).not.toHaveBeenCalled();
    });

    it('grant/revoke screen-share items call the matching controller functions', () => {
        renderMenu();
        openMenu();
        fireEvent.click(screen.getByTestId('participant-menu-grant-screen-share-p1'));
        expect(grantScreenShare).toHaveBeenCalledWith('p1');

        openMenu();
        fireEvent.click(screen.getByTestId('participant-menu-revoke-screen-share-p1'));
        expect(revokeScreenShare).toHaveBeenCalledWith('p1');
    });

    it('kick and ban items call the matching controller functions', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', role: 'user', kind: 'registered'}});
        const trigger = screen.getByTestId('participant-menu-trigger-p1');
        openMenu();
        fireEvent.click(screen.getByTestId('participant-menu-kick-p1'));
        expect(kick).toHaveBeenCalledWith('p1');
        expect(trigger).toHaveFocus();

        openMenu();
        fireEvent.click(screen.getByTestId('participant-menu-ban-p1'));
        expect(ban).toHaveBeenCalledWith('p1');
        expect(trigger).toHaveFocus();
    });

    it('renders the open menu in a portal attached to document.body', () => {
        render(
            <Provider store={makeStore({isHost: true}, {p1: {id: 'p1', displayName: 'Alice'}})}>
                <div data-testid='tile-like-parent'>
                    <ParticipantMenu participantId='p1'/>
                </div>
            </Provider>,
        );
        openMenu();
        const menu = screen.getByTestId('participant-menu-mute-p1').parentElement as HTMLElement;
        expect(menu.parentElement).toBe(document.body);
        expect(screen.getByTestId('tile-like-parent')).not.toContainElement(menu);
    });

    it('does not close on mousedown inside the menu, so item clicks still land', () => {
        renderMenu();
        openMenu();
        const item = screen.getByTestId('participant-menu-mute-p1');
        fireEvent.mouseDown(item);
        expect(screen.getByTestId('participant-menu-mute-p1')).toBeInTheDocument();
        fireEvent.click(item);
        expect(mute).toHaveBeenCalledWith('p1');
    });

    it('closes the menu on outside click', () => {
        render(
            <Provider store={makeStore({isHost: true}, {p1: {id: 'p1', displayName: 'Alice'}})}>
                <div data-testid='outside'>{'outside'}</div>
                <ParticipantMenu participantId='p1'/>
            </Provider>,
        );
        openMenu();
        expect(screen.getByTestId('participant-menu-mute-p1')).toBeInTheDocument();
        fireEvent.mouseDown(screen.getByTestId('outside'));
        expect(screen.queryByTestId('participant-menu-mute-p1')).not.toBeInTheDocument();
    });

    it('closes the menu on Escape and returns focus to the trigger', () => {
        renderMenu();
        const trigger = screen.getByTestId('participant-menu-trigger-p1');
        openMenu();
        expect(screen.getByTestId('participant-menu-mute-p1')).toBeInTheDocument();
        fireEvent.keyDown(window, {key: 'Escape'});
        expect(screen.queryByTestId('participant-menu-mute-p1')).not.toBeInTheDocument();
        expect(trigger).toHaveFocus();
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });

    it('uses German labels when the user locale is German', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', role: 'user', kind: 'registered', handRaised: true}}, 'de');
        const trigger = screen.getByTestId('participant-menu-trigger-p1');
        expect(trigger).toHaveAttribute('aria-label', 'Weitere Optionen: Alice');
        openMenu();

        const names = screen.getAllByRole('menuitem').map((item) => item.getAttribute('aria-label'));
        expect(names).toEqual([
            'Stummschalten: Alice',
            'Hand senken: Alice',
            'Zum Moderator machen: Alice',
            'Bildschirmfreigabe erlauben: Alice',
            'Bildschirmfreigabe entziehen: Alice',
            'Entfernen: Alice',
            'Verbannen: Alice',
        ]);
        expect(screen.getByRole('menu', {name: 'Weitere Optionen: Alice'})).toBeInTheDocument();
    });

    // 0.35 reports guests as role user with participation kind guest; 3.0 gives
    // uninvited registered users the role guest. Neither can be promoted.
    it.each([
        ['a 0.35 guest', {role: 'user', kind: 'guest'}],
        ['a 3.0 guest', {role: 'guest', kind: 'guest'}],
        ['an uninvited registered user on 3.0', {role: 'guest', kind: 'registered'}],
        ['a phone participant', {role: 'user', kind: 'phone'}],
    ] as const)('offers no promotion for %s', (_name, who) => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', ...who}});
        openMenu();
        expect(screen.queryByTestId('participant-menu-role-toggle-p1')).not.toBeInTheDocument();
        expect(screen.getByTestId('participant-menu-mute-p1')).toBeInTheDocument();
    });

    it.each([
        ['a 0.35 guest', {role: 'user', kind: 'guest'}],
        ['a 3.0 guest', {role: 'guest', kind: 'guest'}],
    ] as const)('lets %s be kicked but not banned', (_name, who) => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', ...who}});
        openMenu();
        expect(screen.getByTestId('participant-menu-kick-p1')).toBeInTheDocument();
        expect(screen.queryByTestId('participant-menu-ban-p1')).not.toBeInTheDocument();
    });

    it('protects the room owner from role changes, kicks and bans', () => {
        renderMenu({}, {p1: {id: 'p1', displayName: 'Olga', role: 'moderator', kind: 'registered', isRoomOwner: true}});
        openMenu();
        expect(screen.queryByTestId('participant-menu-role-toggle-p1')).not.toBeInTheDocument();
        expect(screen.queryByTestId('participant-menu-kick-p1')).not.toBeInTheDocument();
        expect(screen.queryByTestId('participant-menu-ban-p1')).not.toBeInTheDocument();
        expect(screen.getByTestId('participant-menu-mute-p1')).toBeInTheDocument();
    });

    it('lets only the room owner kick another moderator', () => {
        const moderator: ParticipantInfo = {id: 'p1', displayName: 'Mo', role: 'moderator', kind: 'registered'};
        const {unmount} = renderMenu({isRoomOwner: false}, {p1: moderator});
        openMenu();
        expect(screen.queryByTestId('participant-menu-kick-p1')).not.toBeInTheDocument();
        unmount();

        renderMenu({isRoomOwner: true}, {p1: moderator});
        openMenu();
        expect(screen.getByTestId('participant-menu-kick-p1')).toBeInTheDocument();
    });
});

describe('ParticipantMenu placement', () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;

    function rect(partial: Partial<DOMRect>): DOMRect {
        return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            width: 0,
            height: 0,
            toJSON: () => ({}),
            ...partial,
        } as DOMRect;
    }

    function setViewport(width: number, height: number): void {
        Object.defineProperty(window, 'innerWidth', {configurable: true, writable: true, value: width});
        Object.defineProperty(window, 'innerHeight', {configurable: true, writable: true, value: height});
    }

    function renderInExpandedView() {
        render(
            <Provider store={makeStore({isHost: true}, {p1: {id: 'p1', displayName: 'Alice'}})}>
                <div className='ot-expanded-view'>
                    <div
                        data-testid='expanded-header'
                        className='ot-expanded-header'
                    />
                    <ParticipantMenu participantId='p1'/>
                </div>
            </Provider>,
        );
        const header = screen.getByTestId('expanded-header');
        jest.spyOn(header, 'getBoundingClientRect').mockReturnValue(rect({top: 0, bottom: 56, height: 56}));
    }

    function mockPlacement(menuWidth: number, triggerBounds: Partial<DOMRect>): void {
        jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
            if (this.classList.contains('ot-participant-menu')) {
                return rect({width: menuWidth, height: 240, right: menuWidth, bottom: 240});
            }
            if (this.dataset.testid === 'participant-menu-trigger-p1') {
                return rect(triggerBounds);
            }
            return rect({});
        });
    }

    afterEach(() => {
        setViewport(originalWidth, originalHeight);
        jest.restoreAllMocks();
    });

    it('opens upward below the expanded header and caps the height to the available space', () => {
        setViewport(600, 460);
        jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(240);
        renderInExpandedView();

        const trigger = screen.getByTestId('participant-menu-trigger-p1');
        jest.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(rect({top: 258, bottom: 282, left: 270, right: 294, width: 24, height: 24}));
        openMenu();

        const menu = screen.getByRole('menu');
        expect(menu.style.top).toBe('64px');
        expect(menu.style.maxHeight).toBe('190px');
        expect(parseFloat(menu.style.top)).toBeGreaterThanOrEqual(56);
        expect(parseFloat(menu.style.top) + parseFloat(menu.style.maxHeight)).toBeLessThanOrEqual(452);
    });

    it('opens downward when the menu fits below the trigger', () => {
        setViewport(600, 460);
        jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(240);
        renderInExpandedView();

        const trigger = screen.getByTestId('participant-menu-trigger-p1');
        jest.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(rect({top: 70, bottom: 94, left: 270, right: 294, width: 24, height: 24}));
        openMenu();

        const menu = screen.getByRole('menu');
        expect(menu.style.top).toBe('98px');
        expect(menu.style.maxHeight).toBe('240px');
    });

    it('clamps the menu within the viewport without an expanded header', () => {
        setViewport(600, 460);
        jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(240);
        renderMenu();

        const trigger = screen.getByTestId('participant-menu-trigger-p1');
        jest.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(rect({top: 430, bottom: 454, left: 270, right: 294, width: 24, height: 24}));
        openMenu();

        const menu = screen.getByRole('menu');
        expect(parseFloat(menu.style.top)).toBeGreaterThanOrEqual(8);
        expect(parseFloat(menu.style.top) + parseFloat(menu.style.maxHeight)).toBeLessThanOrEqual(452);
    });

    it.each([
        {locale: 'en', width: 202},
        {locale: 'de', width: 259},
    ])('keeps the leftmost tile menu inside the 600 px viewport ($locale, $width px)', ({locale, width}) => {
        setViewport(600, 460);
        jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(240);
        mockPlacement(width, {top: 120, bottom: 144, left: 148, right: 172, width: 24, height: 24});
        renderMenu({}, {p1: {id: 'p1', displayName: 'Alice', role: 'user', kind: 'registered', handRaised: true}}, locale);
        openMenu();

        const menu = screen.getByRole('menu');
        const left = parseFloat(menu.style.left);
        expect(left).toBe(148);
        expect(left).toBeGreaterThanOrEqual(8);
        expect(left + width).toBeLessThanOrEqual(600 - 8);
        expect(parseFloat(menu.style.top)).toBeGreaterThanOrEqual(56);
        expect(parseFloat(menu.style.top) + parseFloat(menu.style.maxHeight)).toBeLessThanOrEqual(460 - 8);
    });

    it.each([
        {edge: 'left', bounds: {left: 0, right: 24}, expectedLeft: 8},
        {edge: 'right', bounds: {left: 576, right: 600}, expectedLeft: 333},
    ])('clamps the menu to the 8 px margin at the $edge viewport edge', ({bounds, expectedLeft}) => {
        setViewport(600, 460);
        jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(240);
        mockPlacement(259, {top: 120, bottom: 144, width: 24, height: 24, ...bounds});
        renderMenu();
        openMenu();

        const menu = screen.getByRole('menu');
        const left = parseFloat(menu.style.left);
        expect(left).toBe(expectedLeft);
        expect(left).toBeGreaterThanOrEqual(8);
        expect(left + 259).toBeLessThanOrEqual(600 - 8);
    });
});
