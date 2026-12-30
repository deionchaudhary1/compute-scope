const {test} = require("node:test");
const assert = require("node:assert/strict");
const {placeJobs, parsePlacement, compareWaits, hostOutages} = require("./placement");
const hosts = parsePlacement("H100,8\nH100,4\nA100,4", ["type","gpus"]);
const jobs = s => parsePlacement(s, ["submit","minutes","gpus","type"]);

test("a better average can hide a delay even with a protected head", () => {
  const fleet = hosts.slice(1);
  const input = jobs("0,10,4,H100\n0,9,1,A100\n1,5,4,H100\n2,1,4,A100\n3,11,3,A100");
  const a = placeJobs(input,fleet,"first"), b = placeJobs(input,fleet,"first",true);
  const diff = compareWaits(a.rows,b.rows);
  assert.ok(b.mean < a.mean);
  assert.deepEqual(diff.changes.map(c=>c.delta),[0,0,0,4,-8]);
  assert.deepEqual([diff.faster,diff.unchanged,diff.slower,diff.saved,diff.added],[1,3,1,8,4]);
  assert.deepEqual(diff.worst,{job:4,before:8,after:12,delta:4});
  assert.equal(compareWaits(a.rows,a.rows).worst,null);
  assert.equal(compareWaits(b.rows,a.rows).worst.job,5);
  assert.throws(()=>compareWaits(a.rows,[]));
  assert.throws(()=>compareWaits(a.rows,b.rows.slice().reverse()));
});

test("preserving an eight-GPU host avoids fragmentation and head blocking", () => {
  const input = jobs("0,30,4,H100\n1,15,8,H100\n2,20,4,A100");
  const first = placeJobs(input, hosts, "first"), best = placeJobs(input, hosts, "best");
  assert.deepEqual(first.rows.map(r => r.wait), [0,29,28]);
  assert.equal(first.fragmented,29);
  assert.equal(best.fragmented,0);
  assert.deepEqual(best.rows.map(r => r.host), [2,1,3]);
  assert.equal(best.p95,0);
});

test("incompatible free devices never count and simultaneous releases combine", () => {
  const r = placeJobs(jobs("0,5,6,H100\n0,5,2,H100\n1,2,8,H100\n5,1,4,*"),hosts,"first");
  assert.equal(r.rows[2].wait,4);
  assert.equal(r.rows[2].fragmented,0);
  assert.equal(r.rows[3].host,2);
});

test("invalid inputs and impossible single-host requests are rejected", () => {
  for (const s of ["0,1,9,H100","0,1,1,other","2,5,1,*\n1,1,1,*","0,0,2,A100","0,1,2,"]) {
    assert.throws(() => placeJobs(jobs(s),hosts,"best"));
  }
});

test("20,000 deterministic mixed jobs conserve capacity on each host", () => {
  const input = Array.from({length:20000},(_,i)=>({
    submit:Math.floor(i/5), minutes:1+(i*37)%23, type:["*","H100","A100"][i%3], gpus:1+i%4
  }));
  for (const policy of ["first","best"]) for (const fill of [false,true]) {
    const r = placeJobs(input,hosts,policy,fill);
    const events = hosts.map(()=>[]);
    for (const [i,row] of r.rows.entries()) {
      const job = input[i], node = row.host-1;
      assert.ok(job.type==="*" || job.type===hosts[node].type);
      assert.ok(row.wait>=row.fragmented && row.fragmented>=0);
      assert.equal(row.job, i+1);
      assert.ok(row.start>=job.submit);
      if (!fill) assert.ok(!i || row.start>=r.rows[i-1].start);
      if (row.aheadOf) {
        assert.ok(fill && row.aheadOf < row.job);
        const head = input[row.aheadOf-1];
        assert.ok(row.start>=head.submit && row.start<r.rows[row.aheadOf-1].start);
        if ((head.type==="*" || head.type===hosts[node].type) && head.gpus<=hosts[node].gpus)
          assert.ok(row.end<=r.rows[row.aheadOf-1].start);
      }
      events[node].push([row.start,job.gpus],[row.end,-job.gpus]);
    }
    events.forEach((list,n)=>{
      let used=0;
      for(const [,delta] of list.sort(([a,x],[b,y])=>a-b||x-y)) {
        used+=delta;
        assert.ok(used>=0 && used<=hosts[n].gpus);
      }
      assert.equal(used,0);
    });
  }
});

test("arrivals during a block can use idle hosts or finish exactly at the release", () => {
  const input = jobs("0,10,4,H100\n1,4,8,H100\n2,20,4,A100\n3,7,3,H100\n4,30,4,H100\n5,6,1,H100");
  const result = placeJobs(input,hosts,"first",true);
  assert.deepEqual(result.rows.map(r=>r.start), [0,10,2,3,4,14]);
  assert.deepEqual(result.rows.map(r=>r.aheadOf), [null,null,2,2,2,null]);
  assert.equal(result.backfilled,3);
  assert.equal(result.headBlocked,13);
  assert.equal(result.fragmented,2);
});

test("a wildcard head protects every large enough host and only looks ahead 32 positions", () => {
  const input = jobs("0,10,4,H100\n1,3,8,*\n2,9,4,H100");
  assert.equal(placeJobs(input,[hosts[0]],"first",true).backfilled,0);
  const more = Array.from({length:32},()=>({submit:2,minutes:9,gpus:8,type:"H100"}));
  const last = {submit:2,minutes:1,gpus:1,type:"A100"};
  const result = placeJobs([...input.slice(0,2),...more,last],hosts,"first",true);
  assert.equal(result.rows.at(-1).start,10);
  assert.equal(result.rows.at(-1).aheadOf,3);
});

test("outages preserve host numbers and distinguish missing capacity from delay", () => {
  const input = jobs("0,30,4,H100\n1,15,8,H100\n2,20,4,A100\n5,10,2,*\n19,12,4,H100");
  for (const policy of ["first","best"]) for (const fill of [false,true]) {
    const base = placeJobs(input,hosts,policy,fill);
    const result = [...hostOutages(input,hosts,base)];
    assert.deepEqual(result.map(r=>[r.host,r.blocked,r.firstBlocked]),[[1,1,2],[2,0,null],[3,1,3]]);
    assert.equal(result[0].p95,undefined);
    const replay = placeJobs(input,[hosts[0],hosts[2]],policy,fill);
    const changes = compareWaits(base.rows,replay.rows);
    assert.deepEqual(result[1],{host:2,blocked:0,firstBlocked:null,p95:replay.p95,
      p95Delta:replay.p95-base.p95,finish:replay.finish,finishDelta:replay.finish-base.finish,
      slower:changes.slower,worst:changes.worst});
  }
});

test("one host and wildcard jobs count every impossible placement", () => {
  const input = jobs("0,1,8,*\n0,1,4,*\n1,1,8,H100");
  const single = hosts.slice(0,1);
  assert.deepEqual([...hostOutages(input,single,placeJobs(input,single,"best"))],
    [{host:1,blocked:3,firstBlocked:1}]);
  const [first] = hostOutages(input,hosts,placeJobs(input,hosts,"first"));
  assert.equal(first.blocked,2);
});

test("adjacent identical hosts have equal summaries with distinct identities", () => {
  const fleet = [hosts[1],hosts[1],hosts[1]];
  const input = jobs("0,10,4,*\n0,3,4,*\n0,2,4,*");
  const result = [...hostOutages(input,fleet,placeJobs(input,fleet,"first"))];
  assert.deepEqual(result.map(r=>r.host),[1,2,3]);
  for (const row of result) {
    assert.equal(row.worst.job,3);
    assert.equal(row.p95Delta,3);
    assert.equal(row.finishDelta,0);
  }
});

test("separated duplicate hosts can change wildcard tie breaking", () => {
  const fleet = [hosts[1],hosts[2],hosts[1]];
  const input = jobs("0,10,4,*\n0,3,4,H100");
  const rows = [...hostOutages(input,fleet,placeJobs(input,fleet,"first"))];
  assert.equal(rows[0].slower,0);
  assert.equal(rows[2].worst.delta,10);
});

test("full input limits return one compact summary per identical host", () => {
  const fleet = Array(256).fill(hosts[0]);
  const input = Array.from({length:20000},(_,submit)=>({submit,minutes:10,gpus:1,type:"*"}));
  const results = [...hostOutages(input,fleet,placeJobs(input,fleet,"best",true))];
  assert.equal(results.length,256);
  assert.equal(results.at(-1).host,256);
  assert.ok(results.every(row=>row.slower === 0 && !("rows" in row) && !("changes" in row)));
});
