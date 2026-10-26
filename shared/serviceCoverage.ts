/** Application-owned geographic contract. Coordinates are GeoJSON [longitude, latitude].
 * Closed outer rings only, no holes/antimeridian wrapping. Edges are included;
 * a shared city border is ambiguous, never assigned by iteration order. */
export type CoverageGeometry = { type: "MultiPolygon"; coordinates: number[][][][] };
export type CoveragePoint = { lat: number; lng: number };
export type CoverageCity = { id: string; name: string; nameEs?: string | null; timezone?: string | null; geometry: CoverageGeometry };
export type CoverageCode = "COVERAGE_OUTSIDE" | "COVERAGE_INTERCITY_DISABLED" | "COVERAGE_AMBIGUOUS"
  | "COVERAGE_SETUP_UNAVAILABLE" | "COVERAGE_UNRESOLVED" | "COVERAGE_PROVIDER_UNAVAILABLE";
export class CoverageError extends Error {
  constructor(readonly code: CoverageCode, readonly details?: Record<string, unknown>) {
    super(code); this.name = "CoverageError";
  }
}
const EPS = 1e-10;
type XY = number[];
const cross = (a: XY, b: XY, c: XY) => (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const equal = (a: XY, b: XY) => a[0] === b[0] && a[1] === b[1];
function onSegment(a: XY, b: XY, p: XY) {
  return Math.abs(cross(a,b,p)) <= EPS && p[0] >= Math.min(a[0],b[0])-EPS && p[0] <= Math.max(a[0],b[0])+EPS
    && p[1] >= Math.min(a[1],b[1])-EPS && p[1] <= Math.max(a[1],b[1])+EPS;
}
function intersects(a: XY,b: XY,c: XY,d: XY, proper = false) {
  const x = cross(a,b,c), y = cross(a,b,d), z = cross(c,d,a), w = cross(c,d,b);
  const strict = ((x > EPS && y < -EPS)||(x < -EPS && y > EPS)) && ((z > EPS && w < -EPS)||(z < -EPS && w > EPS));
  return strict || (!proper && (onSegment(a,b,c)||onSegment(a,b,d)||onSegment(c,d,a)||onSegment(c,d,b)));
}
export function validCoveragePoint(p: unknown): p is CoveragePoint {
  const v = p as CoveragePoint;
  return !!v && typeof v.lat === "number" && typeof v.lng === "number" && Number.isFinite(v.lat) && Number.isFinite(v.lng)
    && Math.abs(v.lat) <= 90 && Math.abs(v.lng) <= 180;
}
/** 0 outside, 1 interior, 2 edge/vertex. */
export function ringContainment(ring: number[][], point: CoveragePoint): 0|1|2 {
  const p = [point.lng,point.lat]; let inside = false;
  for (let i=0; i<ring.length-1; i++) {
    const a=ring[i], b=ring[i+1];
    if (onSegment(a,b,p)) return 2;
    if ((a[1]>p[1]) !== (b[1]>p[1]) && p[0] < (b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0]) inside=!inside;
  }
  return inside ? 1 : 0;
}
export function geometryContains(geometry: CoverageGeometry, point: CoveragePoint) {
  return validCoveragePoint(point) && geometry.coordinates.some(p => ringContainment(p[0],point) !== 0);
}
/** Interior overlap includes coincident boundaries enclosing the same region. */
export function geometriesOverlap(a: CoverageGeometry,b: CoverageGeometry): boolean {
  for (const pa of a.coordinates) for (const pb of b.coordinates) {
    const ra=pa[0], rb=pb[0];
    for (let i=0;i<ra.length-1;i++) for(let j=0;j<rb.length-1;j++)
      if (intersects(ra[i],ra[i+1],rb[j],rb[j+1],true)) return true;
    for (const [r,other] of [[ra,rb],[rb,ra]]) for(let i=0;i<r.length-1;i++) {
      // Midpoints detect identical polygons and partially collinear overlaps.
      for (const v of [r[i],[(r[i][0]+r[i+1][0])/2,(r[i][1]+r[i+1][1])/2]])
        if (ringContainment(other,{lng:v[0],lat:v[1]}) === 1) return true;
    }
    // All vertices on boundary: identical regions (possibly reverse order).
    if (ra.slice(0,-1).every(v=>ringContainment(rb,{lng:v[0],lat:v[1]})===2) &&
        rb.slice(0,-1).every(v=>ringContainment(ra,{lng:v[0],lat:v[1]})===2)) return true;
  }
  return false;
}
export function validateCoverageGeometry(value: unknown): CoverageGeometry {
  const g=value as CoverageGeometry;
  const invalid = (reason: string): never => { throw new Error(`Invalid service area: ${reason}`); };
  if (!g || g.type !== "MultiPolygon" || !Array.isArray(g.coordinates) || !g.coordinates.length || g.coordinates.length>20)
    return invalid("expected 1–20 polygons");
  let total=0;
  for(const polygon of g.coordinates) {
    if(!Array.isArray(polygon)||polygon.length!==1) return invalid("holes are not supported");
    const r=polygon[0];
    if(!Array.isArray(r)||r.length<4||r.length>501 || (total+=r.length)>2000) return invalid("vertex limit");
    for(const v of r) if(!Array.isArray(v)||v.length!==2||!validCoveragePoint({lng:v[0],lat:v[1]})) return invalid("coordinates");
    if(!equal(r[0],r[r.length-1])) return invalid("ring must be closed");
    if(Math.max(...r.map(v=>v[0]))-Math.min(...r.map(v=>v[0]))>180) return invalid("antimeridian wrapping unsupported");
    // Report collapsed edges before intersection checks on their neighbours.
    for(let i=0;i<r.length-1;i++) if(equal(r[i],r[i+1])) return invalid("duplicate vertex");
    let area=0;
    for(let i=0;i<r.length-1;i++) {
      area+=r[i][0]*r[i+1][1]-r[i+1][0]*r[i][1];
      for(let j=i+1;j<r.length-1;j++) {
        if(j===i+1 || (i===0&&j===r.length-2)) continue;
        if(intersects(r[i],r[i+1],r[j],r[j+1])) return invalid("self intersection");
      }
      // Adjacent collinear backtracking is invalid, straight continuation is fine.
      const prev=r[(i+r.length-2)%(r.length-1)],current=r[i],next=r[i+1];
      if(Math.abs(cross(prev,current,next))<=EPS &&
        (prev[0]-current[0])*(next[0]-current[0])+(prev[1]-current[1])*(next[1]-current[1])>EPS)
        return invalid("backtracking edge");
    }
    if(Math.abs(area)<1e-9) return invalid("degenerate ring");
  }
  for(let i=0;i<g.coordinates.length;i++) for(let j=i+1;j<g.coordinates.length;j++)
    if(geometriesOverlap({type:"MultiPolygon",coordinates:[g.coordinates[i]]},{type:"MultiPolygon",coordinates:[g.coordinates[j]]}))
      return invalid("overlapping disconnected areas");
  return JSON.parse(JSON.stringify(g));
}
export function cityForCoveragePoint(cities: CoverageCity[], point: CoveragePoint): CoverageCity {
  if(!validCoveragePoint(point)) throw new CoverageError("COVERAGE_UNRESOLVED");
  const matches=cities.filter(c=>geometryContains(c.geometry,point));
  if(matches.length>1) throw new CoverageError("COVERAGE_AMBIGUOUS");
  if(!matches.length) throw new CoverageError("COVERAGE_OUTSIDE");
  return matches[0];
}
export function evaluateCoveragePair(cities: CoverageCity[], from: CoveragePoint|undefined, to: CoveragePoint|undefined, allowIntercity=false) {
  if(!cities.length) throw new CoverageError("COVERAGE_SETUP_UNAVAILABLE");
  const evidence = (point: CoveragePoint|undefined) => {
    if(!point) return undefined;
    const city=cityForCoveragePoint(cities,point);
    return {point,cityId:city.id,cityName:city.name,timezone:city.timezone};
  };
  const origin=evidence(from), destination=evidence(to);
  if(origin && destination && origin.cityId!==destination.cityId && !allowIntercity)
    throw new CoverageError("COVERAGE_INTERCITY_DISABLED",{from:origin,to:destination});
  return {from:origin,to:destination};
}
