import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOffseasonDecision, decisionVersion } from './offseasonDecision.js';
import { buildPlayerOffseasonMode } from './playerOffseason.js';
import { offseasonCoverageFacts } from './offseasonCoverageStudio.js';
import { splitCareerStateForStorage, hydrateCareerStateFromArchives } from './careerStorage.js';

const career = () => ({
  currentSeason:4, currentWeek:20, careerStage:'College', careerPhase:'Player',
  player:{name:'Example QB', college:'Oregon', school:'Oregon'},
  gameLogs:[{season:4,week:19,opponent:'Alabama',result:'L',weekLabel:'CFP Semifinal'}],
  newsroomIssues:[{season:4,week:19,id:'semifinal'}], podcastEpisodes:[{season:4,week:19,id:'audio'}],
  offseasonEditions:[{season:4,id:'retrospective'}],
  playerRecruiting:{transfer:{status:'inactive', decisions:[], targets:[]}},
});
const act = (s, kind, details={}) => applyOffseasonDecision(s, {kind, season:4, confirmed:true, ...details}, decisionVersion(s));

test('pending can return directly, never opens a board and blocks a late announcement',()=>{
  const original = career();
  const saved = act(original, 'stay');
  assert.equal(buildPlayerOffseasonMode(saved).decision.state,'stay');
  assert.equal(saved.playerRecruiting.transfer.openedSeason,null);
  assert.equal(original.playerRecruiting.transfer.decisions.length,0);
  assert.throws(()=>act(saved,'enter'),/saved/);
  assert.throws(()=>offseasonCoverageFacts(saved,'portal-entry',{portalConfirmed:true}),/final decision/);
  assert.equal(offseasonCoverageFacts(saved,'season-review').school,'Oregon');
});

test('board actions survive reload, keep entry coverage separate and archive targets on commitment',()=>{
  const s = career();
  const opened = act(s,'enter');
  assert.equal(buildPlayerOffseasonMode(opened).decision.state,'exploring');
  const added = act(opened,'add',{name:'  Michigan  ',projectedRole:'QB2'});
  const id = added.playerRecruiting.transfer.targets[0].id;
  assert.throws(()=>act(added,'add',{name:'miCHigan'}),/already/);
  assert.throws(()=>act(added,'add',{name:'Oregon'}),/Return/);
  assert.throws(()=>act(added,'commit',{id:'other'}),/Choose/);
  const edited = act(added,'edit',{id,name:'Michigan',projectedRole:'QB1',offered:true,fit:'Spread'});
  const split = splitCareerStateForStorage(edited);
  const reloaded = hydrateCareerStateFromArchives(split.mainState,split.archives);
  assert.equal(reloaded.playerRecruiting.transfer.targets[0].fit,'Spread');
  const facts = offseasonCoverageFacts(reloaded,'portal-entry');
  assert.deepEqual(facts.portal.offers,[]);
  assert.equal(facts.portal.destinationConfirmed,false);
  const result = act(reloaded,'commit',{id});
  const model = buildPlayerOffseasonMode(result);
  assert.equal(model.decision.destination,'Michigan');
  assert.equal(model.decision.latestDecision.targets[0].offered,true);
  assert.equal(model.decision.latestDecision.targets[0].projectedRole,'QB1');
  assert.equal(result.playerRecruiting.transfer.targets.length,0);
  for (const field of ['currentSeason','currentWeek','player','gameLogs','offseasonEditions','newsroomIssues','podcastEpisodes'])
    assert.deepEqual(result[field],reloaded[field]);
  assert.throws(()=>act(result,'stay'),/saved/);
  assert.throws(()=>offseasonCoverageFacts(result,'portal-entry',{portalConfirmed:true}),/final decision/);
});

test('live schedules, stale tabs, unconfirmed decisions and different seasons cannot write',()=>{
  const s=career();
  assert.throws(()=>act({...s,gameLogs:[]},'enter'),/complete/);
  assert.throws(()=>act(s,'enter',{confirmed:false}),/Confirm/);
  assert.throws(()=>act(s,'enter',{season:3}),/current season/);
  assert.throws(()=>act(s,'add',{name:'Michigan'}),/entry first/);
  const open=act(s,'enter');
  const changed=act(open,'add',{name:'Notre Dame'});
  assert.throws(()=>applyOffseasonDecision(changed,{kind:'stay',season:4,confirmed:true},decisionVersion(open)),/changed/);
  const id=changed.playerRecruiting.transfer.targets[0].id;
  assert.throws(()=>act(changed,'remove',{id,confirmed:false}),/Confirm/);
  assert.equal(act(changed,'remove',{id}).playerRecruiting.transfer.targets.length,0);
  assert.equal(act(changed,'stay').playerRecruiting.transfer.decisions[0].targets.length,1);
  open.playerRecruiting.transfer.openedSeason=3;
  assert.equal(buildPlayerOffseasonMode(open).decision.state,'pending');
  assert.throws(()=>act(open,'enter'),/another season/);
  assert.throws(()=>offseasonCoverageFacts(open,'portal-entry'),/different season/);
});
