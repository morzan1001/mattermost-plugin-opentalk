import type {ReactElement} from 'react';
import {useSelector} from 'react-redux';

import './call_button.css';

import {callEntryBlockText, type CallEntryBlock} from './action';

import {useT} from '../../util/i18n';
import {isPopoutWindow} from '../../util/popouts';
import {
    selectCallEntry,
    selectChannelID,
    selectCurrentChannelActiveMeeting,
    selectCurrentChannelCallBlock,
    selectCurrentChannelId,
    selectSessionStatus,
} from '../../util/selectors';
import {Icon} from '../ui/icon';
import {Tooltip} from '../ui/tooltip';

type CallLabel = 'start' | 'join' | 'starting' | 'joining';

const LABELS: Record<CallLabel, {de: string; en: string}> = {
    start: {de: 'Anruf starten', en: 'Start call'},
    join: {de: 'Anruf beitreten', en: 'Join call'},
    starting: {de: 'Anruf starten…', en: 'Starting call…'},
    joining: {de: 'Anruf beitreten…', en: 'Joining call…'},
};

const MOBILE_LABELS: Record<CallLabel, {de: string; en: string}> = {
    start: {de: 'Anruf starten · OpenTalk', en: 'Start call · OpenTalk'},
    join: {de: 'Anruf beitreten · OpenTalk', en: 'Join call · OpenTalk'},
    starting: {de: 'Anruf starten… · OpenTalk', en: 'Starting call… · OpenTalk'},
    joining: {de: 'Anruf beitreten… · OpenTalk', en: 'Joining call… · OpenTalk'},
};

interface CallButtonView {
    visible: boolean;
    label: CallLabel;
    block: CallEntryBlock | null;
    busy: boolean;
}

function useCallButtonView(): CallButtonView {
    const channelID = useSelector(selectCurrentChannelId);
    const activeMeeting = useSelector(selectCurrentChannelActiveMeeting);
    const sessionStatus = useSelector(selectSessionStatus);
    const sessionChannelID = useSelector(selectChannelID);
    const pending = useSelector(selectCallEntry);
    const block = useSelector(selectCurrentChannelCallBlock);

    if (!channelID) {
        return {visible: false, label: 'start', block: null, busy: false};
    }
    const blockReason: CallEntryBlock | null = isPopoutWindow() ? 'popout' : block;
    const pendingHere = pending?.channelID === channelID ? pending : undefined;
    const sessionHere = sessionChannelID === channelID && sessionStatus !== 'idle';
    const busy = !blockReason && (pendingHere !== undefined || (sessionHere && sessionStatus !== 'connected'));
    const hasCall = Boolean(activeMeeting) || sessionHere;
    if (busy) {
        const joining = pendingHere ? pendingHere.joining : hasCall;
        return {visible: true, label: joining ? 'joining' : 'starting', block: null, busy: true};
    }
    return {visible: true, label: hasCall ? 'join' : 'start', block: blockReason, busy: false};
}

function withTooltip(button: ReactElement, reason: string | undefined): ReactElement {
    if (!reason) {
        return button;
    }
    return (
        <Tooltip
            title={reason}
            placement='bottom'
        >
            {button}
        </Tooltip>
    );
}

// Rendered inside the host call-button wrapper for a single registration; the wrapper's click runs the action.
function CallButton(): ReactElement | null {
    const view = useCallButtonView();
    const t = useT();
    if (!view.visible) {
        return null;
    }
    const reason = view.block ? t(callEntryBlockText(view.block)) : undefined;
    const classes = ['style--none', 'call-button', 'ot-call-button'];
    if (view.busy) {
        classes.push('ot-call-button--connecting');
    } else if (view.block) {
        classes.push('ot-call-button--blocked');
    }

    return withTooltip(
        <button
            type='button'
            data-testid='opentalk-call-button'
            className={classes.join(' ')}
            aria-disabled={view.block ? true : undefined}
            disabled={view.busy}
        >
            {view.busy ? (
                <span
                    className='ot-call-button__spinner'
                    aria-hidden='true'
                />
            ) : (
                <Icon
                    name='phone'
                    size={12}
                />
            )}
            <span className='call-button-label'>{t(LABELS[view.label])}</span>
        </button>,
        reason,
    );
}

// The menu entry when several plugins register a call button; the host runs the action on the menu item.
export function CallButtonDropdown(): ReactElement | null {
    const view = useCallButtonView();
    const t = useT();
    if (!view.visible) {
        return null;
    }
    const reason = view.block ? t(callEntryBlockText(view.block)) : undefined;
    const classes = ['style--none', 'call-button-dropdown'];
    if (view.busy) {
        classes.push('ot-call-button--connecting');
    } else if (view.block) {
        classes.push('ot-call-button--blocked');
    }

    return withTooltip(
        <button
            type='button'
            data-testid='opentalk-call-button-dropdown'
            className={classes.join(' ')}
            aria-disabled={view.block ? true : undefined}
            disabled={view.busy}
        >
            {view.busy ? (
                <span
                    className='ot-call-button__spinner'
                    aria-hidden='true'
                />
            ) : (
                <Icon
                    name='phone'
                    size={16}
                />
            )}
            <div>
                <span className='call-button-label'>{t(LABELS[view.label])}</span>
                <span className='call-button-dropdown-sublabel'>{t({de: 'In diesem Kanal · OpenTalk', en: 'In this channel · OpenTalk'})}</span>
            </div>
        </button>,
        reason,
    );
}

// Leads the mobile channel menu item; its text names the icon-only mobile header button too.
export function CallButtonIcon(): ReactElement | null {
    const view = useCallButtonView();
    const t = useT();
    if (!view.visible) {
        return null;
    }
    return (
        <>
            <Icon
                name='phone'
                size={16}
                className='ot-call-button-menu-icon'
            />
            <span className='ot-sr-only ot-call-button-icon-label'>{t(MOBILE_LABELS[view.label])}</span>
        </>
    );
}

export function CallButtonText(): ReactElement | null {
    const view = useCallButtonView();
    const t = useT();
    if (!view.visible) {
        return null;
    }
    return <>{t(MOBILE_LABELS[view.label])}</>;
}

export default CallButton;
