// Popout windows load the plugin in their own JS realm with a second store, so they must not host call surfaces.
export function isPopoutWindow(): boolean {
    const popouts = window.WebappUtils?.popouts;
    return typeof popouts?.isPopoutWindow === 'function' && popouts.isPopoutWindow();
}
