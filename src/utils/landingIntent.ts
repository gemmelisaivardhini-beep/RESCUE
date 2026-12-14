export type MemberLandingView = "dashboard" | "safewalk" | "contacts";

const key = "rescue_member_landing_view";

export function rememberLandingView(view: MemberLandingView) {
  try { window.sessionStorage.setItem(key, view); } catch { /* The in-page selection still works. */ }
}

export function consumeLandingView(): MemberLandingView | undefined {
  try {
    const view = window.sessionStorage.getItem(key);
    window.sessionStorage.removeItem(key);
    return view === "dashboard" || view === "safewalk" || view === "contacts" ? view : undefined;
  } catch { return undefined; }
}
