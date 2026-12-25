// @ts-nocheck
export interface Pose {
  get(id: string): number;
  set(id: string, value: number): void;
  add(id: string, value: number): void;
}
