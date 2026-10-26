import test from "node:test";
import assert from "node:assert/strict";
import { validateCoverageGeometry, geometriesOverlap, geometryContains, cityForCoveragePoint, evaluateCoveragePair, type CoverageGeometry } from "./serviceCoverage";
const square=(x=0,y=0,size=2):CoverageGeometry=>({type:"MultiPolygon",coordinates:[[[[x,y],[x+size,y],[x+size,y+size],[x,y+size],[x,y]]]]});
test("coverage includes edges and vertices, disjoint islands, never the space between",()=>{
  const g=validateCoverageGeometry({...square(),coordinates:[...square().coordinates,...square(5,5).coordinates]});
  for(const p of [{lng:0,lat:0},{lng:2,lat:1},{lng:1,lat:1},{lng:6,lat:6}]) assert.equal(geometryContains(g,p),true);
  assert.equal(geometryContains(g,{lng:3,lat:3}),false);
  assert.equal(geometryContains(g,{lng:NaN,lat:1}),false);
});
test("invalid geometry fails explicitly, including holes and complexity",()=>{
  const invalid:unknown[]=[
    null,{type:"Polygon",coordinates:square().coordinates}, {...square(),coordinates:[]},
    {...square(),coordinates:[[square().coordinates[0][0],square().coordinates[0][0]]]},
    {...square(),coordinates:[[[[0,0],[1,1],[0,1],[1,0],[0,0]]]]},
    {...square(),coordinates:[[[[0,0],[1,0],[2,0],[0,0]]]]},
    {...square(),coordinates:[[[[0,0],[2,0],[2,2],[0,2]]]]},
    {...square(),coordinates:[[[[0,0],[NaN,0],[2,2],[0,2],[0,0]]]]},
    {...square(),coordinates:[[[[0,0],[200,0],[2,2],[0,2],[0,0]]]]},
    {...square(),coordinates:[[[[0,0],[2,0],[2,2],[0,2],[0,2],[0,0]]]]},
    {...square(),coordinates:Array(21).fill(square().coordinates[0])},
    {...square(),coordinates:[...square().coordinates,...square(1,1).coordinates]},
  ];
  for(const g of invalid) assert.throws(()=>validateCoverageGeometry(g));
});
test("city interiors cannot overlap; shared borders are explicitly ambiguous",()=>{
  const a=square(), b=square(2,0), c=square(1,1);
  assert.equal(geometriesOverlap(a,b),false);
  assert.equal(geometriesOverlap(a,c),true);
  assert.equal(geometriesOverlap(a,a),true);
  assert.equal(geometriesOverlap(a,square(.5,.5,.1)),true);
  const cities=[{id:"a",name:"A",geometry:a},{id:"b",name:"B",geometry:b}];
  assert.throws(()=>cityForCoveragePoint(cities,{lng:2,lat:1}),{code:"COVERAGE_AMBIGUOUS"});
  assert.equal(cityForCoveragePoint(cities,{lng:1,lat:1}).id,"a");
});
test("a collapsed closing edge is rejected rather than normalized away",()=>{
  const g=square();
  const ring=g.coordinates[0][0];
  ring[ring.length-2]=[...ring[0]];
  assert.throws(()=>validateCoverageGeometry(g),/duplicate vertex/);
});
test("same city default, opt-in intercity never allows uncovered coordinates",()=>{
  const cities=[{id:"a",name:"A",geometry:square()},{id:"b",name:"B",geometry:square(5,5)}];
  assert.throws(()=>evaluateCoveragePair(cities,{lng:1,lat:1},{lng:6,lat:6}),{code:"COVERAGE_INTERCITY_DISABLED"});
  assert.equal(evaluateCoveragePair(cities,{lng:1,lat:1},{lng:6,lat:6},true).to?.cityId,"b");
  assert.throws(()=>evaluateCoveragePair(cities,{lng:1,lat:1},{lng:4,lat:4},true),{code:"COVERAGE_OUTSIDE"});
  assert.throws(()=>evaluateCoveragePair([],{lng:1,lat:1},undefined),{code:"COVERAGE_SETUP_UNAVAILABLE"});
});
