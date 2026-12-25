// @ts-nocheck
const VISITS_KEY = "muse.home.visits";

export function countRoomVisit(): number | null {
  try {
    const visits = (Number(sessionStorage.getItem(VISITS_KEY)) || 0) + 1;
    sessionStorage.setItem(VISITS_KEY, String(visits));
    return visits;
  } catch {
    return null;
  }
}
