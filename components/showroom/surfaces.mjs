// Centre, width and height, rotation about Y (null for floors).
export const panels = {
  approach: { floor: [[0,.001,14],3.58,18,null] },
  foyer: { floor: [[0,.014,0],4,10,null], wall: [[1.355,1.69,-1.7],2.65,3.36,-Math.PI/2] },
  living: { floor: [[-6,.014,-.25],8,10.5,null], wall: [[-6,1.61,-4.946],4.8,3.22,0] },
  kitchen: { floor: [[6,.014,-.25],8,10.5,null], wall: [[6,1.374,-4.932],5.17,.81,0] },
  stairs: { wall: [[-1.354,2.56,-1.7],2.63,5.07,Math.PI/2] },
  bedroom: { floor: [[-5.75,3.608,-.25],8.5,10.5,null], wall: [[-6,5.25,4.651],5.19,3.28,Math.PI] },
  bath: { floor: [[5.75,3.608,-.25],8.5,10.5,null], wall: [[5.65,5.25,4.65],4.66,3.28,Math.PI] },
  terrace: { floor: [[0,3.612,-9.25],21,7.5,null], wall: [[-6,4.74,-12.54],4.4,2.27,0] },
}

export const markers = {
  approach: { floor: [0,.02,8.3] },
  foyer: { floor: [.78,.04,1.72], wall: [1.32,2.1,-1.26] },
  living: { floor: [-4.7,.04,1.78], wall: [-5.52,2.05,-4.87] },
  kitchen: { floor: [5.27,.05,1.56], wall: [6.54,1.47,-4.9] },
  stairs: { wall: [-1.31,2.9,-1.42] },
  bedroom: { floor: [-4.65,3.64,-.84], wall: [-6.57,5.89,4.62] },
  bath: { floor: [5.22,3.65,.14], wall: [7.08,5.68,4.6], basin: [5.12,4.47,4.02] },
  terrace: { floor: [1,3.66,-7.22], wall: [-5.46,5.15,-12.4] },
}
