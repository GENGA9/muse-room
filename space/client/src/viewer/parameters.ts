// @ts-nocheck
export const PARAMETER_RANGES = {
  ParamAngleX: [-30, 30, 0],
  ParamAngleY: [-30, 30, 0],
  ParamAngleZ: [-30, 30, 0],
  ParamBodyAngleX: [-10, 10, 0],
  ParamBodyAngleY: [-10, 10, 0],
  ParamBodyAngleZ: [-10, 10, 0],
  ParamBreath: [0, 1, 0],
  ParamEyeLOpen: [0, 1, 1],
  ParamEyeROpen: [0, 1, 1],
  ParamEyeLSmile: [0, 1, 0],
  ParamEyeRSmile: [0, 1, 0],
  ParamEyeBallX: [-1, 1, 0],
  ParamEyeBallY: [-1, 1, 0],
  ParamBrowLY: [-1, 1, 0],
  ParamBrowRY: [-1, 1, 0],
  ParamBrowLAngle: [-1, 1, 0],
  ParamBrowRAngle: [-1, 1, 0],
  ParamMouthOpenY: [0, 1, 0],
  ParamMouthForm: [-1, 1, 0],
  ParamMouthFrown: [0, 1, 0],
  ParamMouthSurprised: [0, 1, 0],
  ParamCheek: [0, 1, 0],
  ParamSweat: [0, 1, 0],
  ParamEyeEmotion: [-1, 1, 0],
  ParamMouthPout: [0, 1, 0],
  ParamHairSwayX: [-20, 20, 0],
  ParamHairSwayZ: [-20, 20, 0],
  ParamHairBackSway: [-20, 20, 0],
  ParamBangsLagX: [-1, 1, 0],
  ParamBangsLagY: [-1, 1, 0],
  ParamBustX: [-1, 1, 0],
  ParamBustY: [-1, 1, 0],
  ParamAmbientSway: [-1, 1, 0],
  ParamStrandR1: [-1, 1, 0],
  ParamStrandL1: [-1, 1, 0],
  ParamStrandR2: [-1, 1, 0],
  ParamStrandL2: [-1, 1, 0],
  ParamStrandR3: [-1, 1, 0],
  ParamStrandL3: [-1, 1, 0],
  ParamBangsR: [-1, 1, 0],
  ParamBangsC: [-1, 1, 0],
  ParamBangsL: [-1, 1, 0],
  ParamBangsSideR: [-1, 1, 0],
  ParamBangsSideL: [-1, 1, 0],
  ParamArmShoulderR: [-8, 8, 0],
  ParamArmElbowR: [-8, 8, 0],
  ParamArmShoulderL: [-8, 8, 0],
  ParamArmElbowL: [-8, 8, 0],
} as const satisfies Record<string, readonly [number, number, number]>;

export type ParameterId = keyof typeof PARAMETER_RANGES;

export const PARAMETER_IDS = Object.keys(PARAMETER_RANGES) as ParameterId[];

export function isParameterId(id: string): id is ParameterId {
  return Object.hasOwn(PARAMETER_RANGES, id);
}
