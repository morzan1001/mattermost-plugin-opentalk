// The toast renders in Mattermost's post-list slot when the host offers it; NoticeStack keeps the fallback otherwise.
let hosted = false;

export function setChannelToastHosted(hostedInSlot: boolean): void {
    hosted = hostedInSlot;
}

export function isChannelToastHosted(): boolean {
    return hosted;
}
