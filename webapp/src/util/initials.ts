export function initialsOf(name: string | undefined): string {
    const safe = (name ?? '').trim();
    if (!safe) {
        return '';
    }
    const parts = safe.split(/\s+/);
    if (parts.length >= 2) {
        return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return (parts[0]?.slice(0, 2) ?? '').toUpperCase();
}
