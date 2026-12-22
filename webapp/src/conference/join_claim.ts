export interface JoinClaimHandle {
    release: () => void;
}

const activeClaims = new Map<string, JoinClaimHandle>();

export function joinRequestKey(channelID: string, roomID: string): string {
    return `${channelID}:${roomID}`;
}

export function holdJoinClaim(key: string, handle: JoinClaimHandle): void {
    const previous = activeClaims.get(key);
    if (previous) {
        previous.release();
    }
    activeClaims.set(key, handle);
}

export function releaseJoinClaim(key: string): void {
    const claim = activeClaims.get(key);
    if (!claim) {
        return;
    }
    activeClaims.delete(key);
    claim.release();
}
