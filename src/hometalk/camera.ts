import type { Camera } from '../replay/timeline';

export type HomeCamera = {
  rate: number;
  pitch: number[];
  position: number[];
  yaw: number;
  focalLength: number;
  actorPosition: number[];
  actorYaw: number;
  scale: Record<string, number>;
};

// The room and the actor use the same physical lens. The actor rig is sampled
// at the origin, so its view must undo the room placement and rotation.
export function talkCamera(track: HomeCamera, actor: string, seconds: number) {
  const scale = track.scale[actor] ?? 1;
  const [x, y, z] = track.actorPosition;
  const [dx, dy, dz] = track.position.map((v, i) => (v - track.actorPosition[i]) * scale);
  const theta = (track.actorYaw * Math.PI) / 180;
  const t = Math.min(track.pitch.length - 1, Math.max(0, seconds * track.rate));
  const a = Math.floor(t);
  const pitch = track.pitch[a] + (track.pitch[Math.ceil(t)] - track.pitch[a]) * (t - a);
  function lens(x: number, y: number, z: number, yaw: number): Camera {
    return {
      focalLength: track.focalLength,
      transform: {
        position: { x, y, z },
        rotation: { x: pitch, y: yaw, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
    };
  }
  return {
    capture: lens(x + dx, y + dy, z + dz, track.yaw),
    camera: lens(
      dx * Math.cos(theta) - dz * Math.sin(theta),
      dy,
      dx * Math.sin(theta) + dz * Math.cos(theta),
      track.yaw - track.actorYaw
    ),
  };
}
