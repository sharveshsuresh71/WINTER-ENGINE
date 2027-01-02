export type Vec3={x:number;y:number;z:number};
export interface NavPolygon { id:number; center:Vec3; vertices:Vec3[]; neighbors:number[]; area?:number; flags?:number }
export interface QueryFilter { includeFlags?:number; excludeFlags?:number; areaCosts?:Record<number,number> }
export interface PathResult { success:boolean; polygonPath:number[]; points:Vec3[]; cost:number }
const dist=(a:Vec3,b:Vec3)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
// Distance from a point to a polygon's surface. Zero when the point projects inside it (XZ),
// otherwise the distance to the nearest edge. Ranking by surface distance, not centre distance,
// keeps a query near an edge on the polygon it actually sits on.
function distToPolygon(p:Vec3,poly:NavPolygon):number{
 const v=poly.vertices;if(v.length===0)return dist(p,poly.center);
 if(v.length>=3){for(let i=1;i+1<v.length;i++){if(inTriXZ(p,v[0]!,v[i]!,v[i+1]!))return Math.abs(p.y-poly.center.y);}}
 let best=Infinity;for(let i=0;i<v.length;i++){const d=segDist(p,v[i]!,v[(i+1)%v.length]!);if(d<best)best=d;}return best;}
function inTriXZ(p:Vec3,a:Vec3,b:Vec3,c:Vec3):boolean{const s=(u:Vec3,w:Vec3)=>(p.x-w.x)*(u.z-w.z)-(u.x-w.x)*(p.z-w.z);const d1=s(a,b),d2=s(b,c),d3=s(c,a);const neg=d1<0||d2<0||d3<0,pos=d1>0||d2>0||d3>0;return!(neg&&pos);}
function segDist(p:Vec3,a:Vec3,b:Vec3):number{const abx=b.x-a.x,aby=b.y-a.y,abz=b.z-a.z;const l2=abx*abx+aby*aby+abz*abz;let t=l2?((p.x-a.x)*abx+(p.y-a.y)*aby+(p.z-a.z)*abz)/l2:0;t=Math.max(0,Math.min(1,t));return dist(p,{x:a.x+abx*t,y:a.y+aby*t,z:a.z+abz*t});}
export class NavMesh {
 private polys=new Map<number,NavPolygon>();
 addPolygon(p:NavPolygon){if(this.polys.has(p.id))throw new Error(`Duplicate polygon ${p.id}`);this.polys.set(p.id,{...p,vertices:p.vertices.map(v=>({...v})),neighbors:[...p.neighbors]});}
 getPolygon(id:number){return this.polys.get(id);}
 polygons(){return [...this.polys.values()];}
 nearest(point:Vec3,maxDistance=Infinity,filter:QueryFilter={}):NavPolygon|undefined {let best:NavPolygon|undefined,score=maxDistance;for(const p of this.polys.values()){if(!allowed(p,filter))continue;const d=distToPolygon(point,p);if(d<score){score=d;best=p;}}return best;}
 findPath(start:Vec3,end:Vec3,filter:QueryFilter={}):PathResult {const s=this.nearest(start,Infinity,filter),g=this.nearest(end,Infinity,filter);if(!s||!g)return{success:false,polygonPath:[],points:[],cost:Infinity};const open=new Set([s.id]),came=new Map<number,number>(),gScore=new Map<number,number>([[s.id,0]]),fScore=new Map<number,number>([[s.id,dist(s.center,g.center)]]);while(open.size){let current=-1,best=Infinity;for(const id of open){const f=fScore.get(id)??Infinity;if(f<best){best=f;current=id;}}if(current===g.id){const ids=[current];while(came.has(ids[0]!))ids.unshift(came.get(ids[0]!)!);const centers=ids.map(id=>this.polys.get(id)!.center);const points:Vec3[]=centers.length===1?[start,end]:[start,...centers.slice(1,-1),end];return{success:true,polygonPath:ids,points,cost:gScore.get(g.id)!};}open.delete(current);const p=this.polys.get(current)!;for(const nid of p.neighbors){const n=this.polys.get(nid);if(!n||!allowed(n,filter))continue;const areaCost=filter.areaCosts?.[n.area??0]??1;const tentative=(gScore.get(current)??Infinity)+dist(p.center,n.center)*areaCost;if(tentative<(gScore.get(nid)??Infinity)){came.set(nid,current);gScore.set(nid,tentative);fScore.set(nid,tentative+dist(n.center,g.center));open.add(nid);}}}return{success:false,polygonPath:[],points:[],cost:Infinity};}
}
function allowed(p:NavPolygon,f:QueryFilter){const flags=p.flags??0xffff;if(f.includeFlags!==undefined&&(flags&f.includeFlags)===0)return false;if(f.excludeFlags!==undefined&&(flags&f.excludeFlags)!==0)return false;return true;}

// Builds walkable navmesh polygons from raw triangles (the input a Recast voxel
// pipeline produces). Triangles steeper than maxSlopeDegrees are dropped. Two
// triangles are neighbours when they share an edge, matched by quantised vertex
// position so that independently generated meshes still stitch together.
export interface TriangleNavOptions { maxSlopeDegrees?: number; area?: number; flags?: number }

// Winding: triangles must be counter-clockwise seen from above (+Y up), so the normal points up.
// Downward-facing triangles are dropped as non-walkable.
export function buildNavPolygonsFromTriangles(triangles: Vec3[][], options: TriangleNavOptions = {}): NavPolygon[] {
  const maxSlope = options.maxSlopeDegrees ?? 45;
  const cosLimit = Math.cos(maxSlope * Math.PI / 180);
  const key = (v: Vec3) => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
  const walkable: { tri: Vec3[]; normalY: number }[] = [];
  for (const tri of triangles) {
    if (tri.length !== 3) throw new RangeError('each triangle needs exactly 3 vertices');
    const [a, b, c] = tri as [Vec3, Vec3, Vec3];
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len === 0) continue; // degenerate
    const normalY = Math.abs(ny) / len;
    if (ny / len < 0 || normalY < cosLimit) continue; // facing down or too steep
    walkable.push({ tri, normalY });
  }
  const edgeOwners = new Map<string, number[]>();
  walkable.forEach(({ tri }, id) => {
    for (let i = 0; i < 3; i++) {
      const ka = key(tri[i]!), kb = key(tri[(i + 1) % 3]!);
      const edge = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const owners = edgeOwners.get(edge) ?? [];
      owners.push(id);
      edgeOwners.set(edge, owners);
    }
  });
  const neighbors: number[][] = walkable.map(() => []);
  for (const owners of edgeOwners.values()) {
    if (owners.length !== 2) continue;
    const [p, q] = owners as [number, number];
    neighbors[p]!.push(q);
    neighbors[q]!.push(p);
  }
  return walkable.map(({ tri }, id) => {
    const center = {
      x: (tri[0].x + tri[1].x + tri[2].x) / 3,
      y: (tri[0].y + tri[1].y + tri[2].y) / 3,
      z: (tri[0].z + tri[1].z + tri[2].z) / 3,
    };
    return {
      id,
      center,
      vertices: tri.map(v => ({ ...v })),
      neighbors: neighbors[id]!,
      area: options.area ?? 0,
      flags: options.flags ?? 0xffff,
    };
  });
}

// Convenience: a NavMesh filled from triangles in one call.
export function navMeshFromTriangles(triangles: Vec3[][], options?: TriangleNavOptions): NavMesh {
  const mesh = new NavMesh();
  for (const p of buildNavPolygonsFromTriangles(triangles, options)) mesh.addPolygon(p);
  return mesh;
}

// Production Recast/Detour runtime and editor-scene baking helpers.
export { RecastRuntime, NavError, BuildStatus } from './native.js';
export type { NavBuildParams, Vec3Tuple } from './native.js';
export { bakeNavigationFromScene, collectNavigationGeometry } from './scene-bake.js';
export type { NavigationSourceMesh, BakedNavigationGeometry } from './scene-bake.js';
export { NavigationAgent } from './navigation-agent.js';
export type { NavigationAgentOptions, NavigationAgentState, NavigationObstacle } from './navigation-agent.js';

// Validation and authoring tools
export * from './validation.js';
