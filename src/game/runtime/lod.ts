export interface LodLevel<T>{ distance:number; asset:T; }
/** Selects the coarsest level whose threshold is not greater than camera distance. */
export function selectLod<T>(levels:readonly LodLevel<T>[],distance:number):T{if(!levels.length)throw new RangeError('LOD needs at least one level');let chosen=levels[0]!;for(const level of levels){if(level.distance<0)throw new RangeError('LOD distances must be non-negative');if(distance>=level.distance&&level.distance>=chosen.distance)chosen=level;}return chosen.asset;}
export class LodHysteresis<T>{private last?:T;constructor(readonly levels:readonly LodLevel<T>[],readonly hysteresis=0.1){} select(distance:number):T{const base=selectLod(this.levels,distance);if(this.last===undefined){this.last=base;return base;}const currentIndex=this.levels.findIndex(x=>x.asset===this.last),nextIndex=this.levels.findIndex(x=>x.asset===base);if(currentIndex<0||nextIndex<0||currentIndex===nextIndex){this.last=base;return base;}const boundary=this.levels[Math.max(currentIndex,nextIndex)]!.distance;const margin=boundary*this.hysteresis;if(nextIndex>currentIndex&&distance<boundary+margin)return this.last;if(nextIndex<currentIndex&&distance>boundary-margin)return this.last;this.last=base;return base;}}

/**
 * Index of the LOD level to draw for a camera distance, given ascending switch distances
 * (as returned by lodThresholds). Distance below thresholds[0] gives 0, at or above
 * thresholds[n-1] gives n. An empty list always gives 0.
 */
export function lodIndex(thresholds: readonly number[], distance: number): number {
  if (!(distance >= 0)) throw new RangeError("distance must be a non-negative number");
  let i = 0;
  while (i < thresholds.length && distance >= thresholds[i]!) i++;
  return i;
}
