import assert from 'node:assert/strict';
import test from 'node:test';
import {componentPowers,sampledEnergy} from './pulse-model.mjs';
const discharge={Present:true,AcOnline:false,Discharging:true,Charging:false,RateW:-36};
const read=row=>componentPowers(row,'system');
const point=(time,power=discharge)=>({time,interval:2,power,cpuPackagePowerW:20,cpuCorePowerW:14});
test('system power is current battery-only draw',()=>{
 assert.equal(read(point(0)),36);
 for(const power of [null,{...discharge,AcOnline:true},{...discharge,Charging:true},{...discharge,RateW:36}])assert.equal(read(point(0,power)),null);
 assert.equal(read({...point(0),stale:true}),null);
});
test('measured energy clips to the interval without spanning missing time',()=>{
 const rows=[point(0),point(2000),point(4000,null),point(6000),point(12000),point(14000)];
 assert.deepEqual(sampledEnergy(rows,1000,13000,read),{wh:.02,coveredMs:2000});
 assert.deepEqual(sampledEnergy(rows,3000,11000,read),{wh:null,coveredMs:0});
 const ramp=[point(0),point(2000,{...discharge,RateW:-72})];
 assert.deepEqual(sampledEnergy(ramp,1000,2000,read),{wh:.0175,coveredMs:1000});
});
