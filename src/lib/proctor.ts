// Rules for the proctored mock exam.
// Based on Marwadi University's online proctor guidelines (MU/Exam-ODL/Notification/2025/2 and /3):
// camera on, face visible, no other person, no looking away, no app switching, no copy.
// Thresholds below are estimates. Tune them on your own camera and room.

export type ViolationKind =
  | "tab_switch"
  | "fullscreen_exit"
  | "copy_paste"
  | "face_missing"
  | "multi_face"
  | "looking_away";

export const EXAM_MINUTES = 120; // University: "duration of 2 hours"
export const MAX_VIOLATIONS = 5; // mock ends here (university: "the exam shall be stopped")
export const COOLDOWN_MS = 3000; // same violation kind is not counted again within this time
export const SNAPSHOT_EVERY_MS = 60_000; // "Exam session captures photos at regular intervals"

// Head pose limits (from face landmarks). yaw = left/right turn, pitch = up/down.
export const YAW_LIMIT = 0.33;
export const PITCH_MIN = 0.38;
export const PITCH_MAX = 0.7;

export const VIOLATION_INFO: Record<ViolationKind, { label: string; hint: string; ufm: string; graceMs: number }> = {
  tab_switch: {
    label: "Tab / app switch",
    hint: "Exam app se bahar gaye: tab badla, app switch kiya, ya window ka focus gaya.",
    ufm: "Code of conduct: 'Navigating from application'. UFM committee penalty decide karegi (Cat. 5).",
    graceMs: 0,
  },
  fullscreen_exit: {
    label: "Fullscreen se bahar",
    hint: "Fullscreen band hua ya Esc dabaya gaya.",
    ufm: "Code of conduct: app se bahar jaana. UFM committee decide karegi (Cat. 5).",
    graceMs: 0,
  },
  copy_paste: {
    label: "Copy / paste / blocked key",
    hint: "Copy, paste, cut, devtools ya screenshot wali key dabayi gayi.",
    ufm: "Cat. 2(d): copy ya search ki koshish.",
    graceMs: 0,
  },
  face_missing: {
    label: "Chehra camera mein nahi",
    hint: "3 second se zyada chehra nahi dikha: seat chhodi, chehra chhupaya, ya camera se bahar.",
    ufm: "Cat. 1(f) / 1(g): chehra chhupana ya seat par na hona.",
    graceMs: 3000,
  },
  multi_face: {
    label: "Ek se zyada chehre",
    hint: "Camera mein doosra vyakti dikha.",
    ufm: "Cat. 1(c): room mein doosre vyakti ki upasthiti.",
    graceMs: 1500,
  },
  looking_away: {
    label: "Screen se nazar hati",
    hint: "2.5 second se zyada screen ki taraf nahi dekha.",
    ufm: "Code of conduct: 'Not looking at the device screen'. Ishara samjha gaya to Cat. 1(e).",
    graceMs: 2500,
  },
};

// Episode = a condition that lasts a while (no face, two faces, looking away).
// It counts once when it has lasted `graceMs`, and again only after it stops and starts again.
export type Episode = { since: number | null; fired: boolean };

export const freshEpisode = (): Episode => ({ since: null, fired: false });

export function stepEpisode(
  ep: Episode,
  active: boolean,
  now: number,
  graceMs: number,
): { ep: Episode; fire: boolean } {
  if (!active) return { ep: freshEpisode(), fire: false };
  const since = ep.since ?? now;
  const fire = !ep.fired && now - since >= graceMs;
  return { ep: { since, fired: ep.fired || fire }, fire };
}

// Integrity: starts at 100%, each violation takes off an equal share until MAX_VIOLATIONS.
export function integrityPercent(violations: number): number {
  return Math.max(0, Math.round((1 - violations / MAX_VIOLATIONS) * 100));
}

// Attention: share of monitored time that one face was seen looking at the screen.
// Returns null when the camera was not monitoring (nothing to measure).
export function attentionPercent(attentiveSec: number, monitoredSec: number): number | null {
  return monitoredSec > 0 ? Math.round((attentiveSec / monitoredSec) * 100) : null;
}

export function formatTime(totalSec: number): string {
  const m = Math.floor(totalSec / 60).toString().padStart(2, "0");
  const s = (totalSec % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}
