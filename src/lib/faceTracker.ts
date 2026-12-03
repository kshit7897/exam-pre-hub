// Face tracking for the proctored mock exam. Runs in the browser only; no video leaves the device.
//
// Preferred: MediaPipe FaceLandmarker (counts faces and estimates head turn/tilt).
// Fallback: the browser's FaceDetector API (counts faces only, Chrome/Edge on some systems).
// If neither loads, loadTracker() returns null and the exam still checks tab, fullscreen and copy.

export type FrameReading = {
  faces: number;
  yaw: number | null; // left/right turn, 0 = straight at the screen
  pitch: number | null; // up/down, roughly 0.5 = straight
};

export type Tracker = {
  source: "mediapipe" | "facedetector";
  read: (video: HTMLVideoElement, ts: number) => Promise<FrameReading>;
};

const VISION_BASE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

type Pt = { x: number; y: number };
type LandmarkerLike = {
  detectForVideo: (video: HTMLVideoElement, ts: number) => { faceLandmarks?: Pt[][] };
};
type VisionModule = {
  FilesetResolver: { forVisionTasks: (base: string) => Promise<unknown> };
  FaceLandmarker: {
    createFromOptions: (fileset: unknown, options: Record<string, unknown>) => Promise<LandmarkerLike>;
  };
};
type FaceDetectorCtor = new (opts: { maxDetectedFaces: number; fastMode: boolean }) => {
  detect: (video: HTMLVideoElement) => Promise<unknown[]>;
};

// Landmark ids: 33 / 263 = outer eye corners, 1 = nose tip, 10 = forehead top, 152 = chin.
function pose(l: Pt[]): { yaw: number; pitch: number } {
  const leftEye = l[33];
  const rightEye = l[263];
  const nose = l[1];
  const forehead = l[10];
  const chin = l[152];
  const eyeSpan = Math.abs(rightEye.x - leftEye.x) || 1;
  const yaw = (nose.x - (leftEye.x + rightEye.x) / 2) / eyeSpan;
  const faceHeight = Math.abs(chin.y - forehead.y) || 1;
  const pitch = (nose.y - forehead.y) / faceHeight;
  return { yaw, pitch };
}

export async function loadTracker(): Promise<Tracker | null> {
  try {
    const vision = (await import(
      /* webpackIgnore: true */ /* turbopackIgnore: true */ `${VISION_BASE}/vision_bundle.mjs`
    )) as VisionModule;
    const fileset = await vision.FilesetResolver.forVisionTasks(`${VISION_BASE}/wasm`);
    const base = { runningMode: "VIDEO", numFaces: 3 };
    let landmarker: LandmarkerLike;
    try {
      landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
        ...base,
        baseOptions: { modelAssetPath: FACE_MODEL, delegate: "GPU" },
      });
    } catch {
      // Some PCs refuse the GPU delegate. CPU is slower but works.
      landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
        ...base,
        baseOptions: { modelAssetPath: FACE_MODEL, delegate: "CPU" },
      });
    }
    return {
      source: "mediapipe",
      read: async (video, ts) => {
        const faces = landmarker.detectForVideo(video, ts).faceLandmarks ?? [];
        if (faces.length === 0) return { faces: 0, yaw: null, pitch: null };
        return { faces: faces.length, ...pose(faces[0]) };
      },
    };
  } catch {
    // MediaPipe could not load (offline, blocked CDN). Try the browser API below.
  }

  const FD = (window as unknown as { FaceDetector?: FaceDetectorCtor }).FaceDetector;
  if (!FD) return null;
  const detector = new FD({ maxDetectedFaces: 3, fastMode: true });
  return {
    source: "facedetector",
    read: async (video) => ({
      faces: (await detector.detect(video)).length,
      yaw: null,
      pitch: null,
    }),
  };
}
