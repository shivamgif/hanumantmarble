import { CatmullRomCurve3, Matrix4, Quaternion, Vector3 } from 'three'
import { rooms } from './catalog.mjs'

// Metres, Y up. The front door faces +Z. Each shot records eye and gaze.
// Repeated poses give visitors a stationary interval to inspect a surface.
const shots = [
  [0, [-11,4.1,21], [0,3,1]],
  [.032, [-9,3.55,19.5], [0,2.85,1]],
  [.085, [-.8,1.72,11], [0,2,2]],
  [.125, [0,1.62,5.2], [0,2.1,-2]],
  [.153, [-.42,1.44,4.46], [1.76,1.51,.6]],
  [.185, [-.42,1.44,4.46], [1.76,1.51,.6]],
  [.222, [-.6,1.54,3.15], [-5.6,1.26,1]],
  [.269, [-3.92,1.46,3.3], [-6.16,1.15,-2.65]],
  [.312, [-3.92,1.46,3.3], [-6.16,1.15,-2.65]],
  [.354, [-1,1.55,2.98], [5.4,1.28,.35]],
  [.398, [3.66,1.55,3.42], [6.1,1.13,-2.48]],
  [.441, [3.66,1.55,3.42], [6.1,1.13,-2.48]],
  [.478, [2.65,1.56,3.1], [-.3,1.85,.2]],
  [.507, [0,1.6,2.24], [0,3.6,-4.1]],
  [.525, [0,1.6,2.24], [0,3.6,-4.1]],
  [.566, [0,3.43,-1.14], [0,5.14,-5.6]],
  [.602, [0,5.15,-4.37], [-3,4.95,-4.42]],
  [.625, [-2.1,5.18,-4.4], [-6.4,4.85,-1.1]],
  [.648, [-3.68,5.04,-3.35], [-6.25,4.74,2.46]],
  [.689, [-3.68,5.04,-3.35], [-6.25,4.74,2.46]],
  [.722, [-2.1,5.11,-4.31], [3.8,4.94,-4.4]],
  [.745, [1.32,5.11,-4.38], [6.1,4.78,-2.2]],
  [.773, [4.02,5.04,-2.69], [6.1,4.83,3.2]],
  [.816, [4.02,5.04,-2.69], [6.1,4.83,3.2]],
  [.838, [5.05,5.15,-2.4], [9,4.84,-2.9]],
  [.872, [5.6,5.19,-5.1], [4.16,4.7,-10.6]],
  [.9, [4.3,5.06,-6.42], [-1.65,4.37,-9.9]],
  [.935, [4.3,5.06,-6.42], [-1.65,4.37,-9.9]],
  [.961, [2.3,6.85,-11.2], [-4,4.24,-7]],
  [1, [8.5,8,-22], [0,4.3,-5.5]],
]
const up = new Vector3(0, 1, 0)
const eyes = shots.map(([, p]) => new Vector3(...p))
const route = new CatmullRomCurve3(eyes)
const rotations = shots.map(([, , target], i) => new Quaternion().setFromRotationMatrix(
  new Matrix4().lookAt(eyes[i], new Vector3(...target), up)
))

export function pose(camera, progress) {
  const t = Math.min(1, Math.max(0, progress))
  const i = shots.findLastIndex(([time], n) => time <= t && n < shots.length - 1)
  const u = (t - shots[i][0]) / (shots[i + 1][0] - shots[i][0])
  const eased = u * u * (3 - 2 * u)
  if (eyes[i].equals(eyes[i + 1])) camera.position.copy(eyes[i])
  else route.getPoint((i + u) / (shots.length - 1), camera.position)
  camera.quaternion.slerpQuaternions(rotations[i], rotations[i + 1], eased)
}

export function nearestRoom(progress) {
  return rooms.reduce((best, next) => Math.abs(next.stop - progress) < Math.abs(best.stop - progress) ? next : best)
}

// The editor uses fixed details of the same physical surfaces as the tour.
const details = {
  approach: { floor: [[-1.1,1.85,13.7],[0,0,10.84]] },
  foyer: { floor: [[-.68,1.76,4.7],[.63,.05,2.52]], wall: [[-.8,1.63,2.8],[1.35,1.64,-.87]] },
  living: { floor: [[-3.14,1.59,4.57],[-4.39,0,2.46]], wall: [[-5.32,1.62,-.42],[-6,1.85,-4.94]] },
  kitchen: { floor: [[3.51,1.67,4.3],[5.55,0,1.86]], wall: [[5.5,1.41,-2.45],[6,1.42,-4.9]] },
  stairs: { wall: [[.62,2.5,.05],[-1.35,2.86,-1.6]] },
  bedroom: { floor: [[-4.8,5.1,-3.53],[-5.8,3.61,-1.19]], wall: [[-5.4,5.24,.4],[-6.15,5.55,4.62]] },
  bath: {
    floor: [[4.2,5.2,-2.55],[5.87,3.61,.02]],
    wall: [[6.8,5.2,.46],[5.55,5.21,4.61]],
    basin: [[4.68,4.93,3.21],[5.13,4.49,4.02]],
    mixer: [[5.62,4.88,3.55],[5.13,4.56,4.12]],
  },
  terrace: { floor: [[3.94,5.22,-6], [1.53,3.61,-7.48]], wall: [[-4.9,5.16,-8.04],[-6,4.97,-12.53]] },
}

export function detailPose(camera, room, key) {
  const shot = details[room]?.[key]
  if (!shot) return false
  camera.position.set(...shot[0])
  camera.lookAt(...shot[1])
  return true
}
