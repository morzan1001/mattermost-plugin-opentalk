interface UserProfile {
    nickname?: string;
    first_name?: string;
    last_name?: string;
    username?: string;
}

// Nickname > first and last name > username.
export function displayNameOf(profile: UserProfile | undefined): string | undefined {
    if (!profile) {
        return undefined;
    }
    const nick = (profile.nickname ?? '').trim();
    if (nick) {
        return nick;
    }
    const full = `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim();
    return full || profile.username || undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function selectCurrentDisplayName(state: any): string {
    const id = state?.entities?.users?.currentUserId;
    return (id ? displayNameOf(state?.entities?.users?.profiles?.[id]) : undefined) ?? '';
}
