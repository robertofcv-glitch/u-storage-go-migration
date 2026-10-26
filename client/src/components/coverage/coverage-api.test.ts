import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { checkCoverage } from "./coverage-api";

test("coverage lookup is optional; known denials and access failures are not bypassed",async()=>{
  const fetchMock=mock.method(globalThis,"fetch");
  try {
    for(const response of [
      Response.json({code:"COVERAGE_SETUP_UNAVAILABLE"},{status:503}),
      Response.json({code:"COVERAGE_PROVIDER_UNAVAILABLE"},{status:503}),
      Response.json({code:"COVERAGE_UNRESOLVED"},{status:422}),
      new Response("broken",{status:200}),
      Response.json({}),
    ]) {
      fetchMock.mock.mockImplementation(async()=>response);
      const result=await checkCoverage({fromAddress:"Synthetic address"});
      assert.equal(result.ok,true);
      assert.equal(result.reviewRequired,true);
      assert.equal(result.enabled,false);
      assert.equal(result.from,undefined);
    }
    fetchMock.mock.mockImplementation(async()=>{throw new TypeError("Network unavailable");});
    assert.equal((await checkCoverage({})).reviewRequired,true);
    fetchMock.mock.mockImplementation(async()=>Response.json({ok:true,enabled:false,revision:3}));
    assert.deepEqual(await checkCoverage({}),{ok:true,enabled:false,revision:3});
    for(const code of ["COVERAGE_OUTSIDE","COVERAGE_INTERCITY_DISABLED","COVERAGE_AMBIGUOUS"]) {
      fetchMock.mock.mockImplementation(async()=>Response.json({code},{status:422}));
      await assert.rejects(checkCoverage({}),{code});
    }
    for(const status of [401,403,429]) {
      fetchMock.mock.mockImplementation(async()=>new Response("Unavailable",{status}));
      await assert.rejects(checkCoverage({}));
    }
  } finally {fetchMock.mock.restore();}
});
