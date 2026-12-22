const JOIN_CLAIM_STORAGE_KEY = 'opentalk:join-claim:v2';

const CLAIM_SETTLE_MS = 80;

// Covers a throttled tab processing the same broadcast after the winner already joined.
const CLAIM_LEASE_MS = 30 * 1000;

interface StoredLease {
    nonce: string;
    at: number;
}

interface ClaimHandle {
    release: () => void;
}

const activeClaims = new Map<string, ClaimHandle>();

export function joinRequestKey(channelID: string, roomID: string): string {
    return `${channelID}:${roomID}`;
}

export function joinClaimStorageKey(key: string): string {
    return `${JOIN_CLAIM_STORAGE_KEY}:${key}`;
}

function readLease(storage: Storage, storageKey: string): StoredLease | null {
    try {
        const raw = storage.getItem(storageKey);
        if (!raw) {
            return null;
        }
        const value = JSON.parse(raw) as Partial<StoredLease>;
        if (typeof value?.nonce !== 'string' || typeof value?.at !== 'number') {
            return null;
        }
        return {nonce: value.nonce, at: value.at};
    } catch {
        return null;
    }
}

function newNonce(): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(16))).
        map((b) => b.toString(16).padStart(2, '0')).
        join('');
}

function acquireWebLock(key: string, locks: LockManager): Promise<ClaimHandle | null> {
    return new Promise((resolve) => {
        let settled = false;
        const settle = (handle: ClaimHandle | null) => {
            if (!settled) {
                settled = true;
                resolve(handle);
            }
        };
        locks.request(joinClaimStorageKey(key), {ifAvailable: true}, (lock) => {
            if (!lock) {
                settle(null);
                return Promise.resolve();
            }
            let releaseLock!: () => void;
            const held = new Promise<void>((done) => {
                releaseLock = done;
            });
            let released = false;
            const release = () => {
                if (released) {
                    return;
                }
                released = true;
                clearTimeout(timer);
                releaseLock();
            };
            const timer = setTimeout(release, CLAIM_LEASE_MS);
            settle({release});
            return held;
        }).catch(() => settle(null));
    });
}

// Without Web Locks the claim is a localStorage lease kept for the same window.
async function acquireLease(key: string, storage: Storage): Promise<ClaimHandle | null> {
    const storageKey = joinClaimStorageKey(key);
    const now = Date.now();
    const existing = readLease(storage, storageKey);
    if (existing && now - existing.at < CLAIM_LEASE_MS) {
        return null;
    }
    const mine: StoredLease = {nonce: newNonce(), at: now};
    try {
        storage.setItem(storageKey, JSON.stringify(mine));
    } catch {
        return null;
    }
    await new Promise<void>((resolve) => {
        window.setTimeout(resolve, CLAIM_SETTLE_MS);
    });

    // Own nonce still present means no contender replaced it, even if a throttled timer overshot the stale window.
    const winner = readLease(storage, storageKey);
    if (!winner || winner.nonce !== mine.nonce) {
        return null;
    }
    return {
        release: () => {
            try {
                const current = readLease(storage, storageKey);
                if (current?.nonce === mine.nonce) {
                    storage.removeItem(storageKey);
                }
            } catch {
                // The lease expires on its own.
            }
        },
    };
}

// Every tab receives the request, so the claim is keyed by the requested room/channel and
// held for a lease that covers late delivery; a newer command uses its own key.
export async function claimJoinRequest(key: string, storage: Storage = window.localStorage): Promise<boolean> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    const handle = locks ? await acquireWebLock(key, locks) : await acquireLease(key, storage);
    if (!handle) {
        return false;
    }
    const previous = activeClaims.get(key);
    if (previous) {
        previous.release();
    }
    activeClaims.set(key, handle);
    return true;
}

export function releaseJoinClaim(key: string): void {
    const claim = activeClaims.get(key);
    if (!claim) {
        return;
    }
    activeClaims.delete(key);
    claim.release();
}
