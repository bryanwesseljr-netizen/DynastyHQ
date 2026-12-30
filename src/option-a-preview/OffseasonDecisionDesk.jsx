import React, { useRef, useState } from 'react';
import { doc, runTransaction } from 'firebase/firestore';
import { Check, ShieldCheck, Target } from 'lucide-react';
import { auth, db, productionAppId } from '../firebase.js';
import { readHydratedCareerInTransaction } from '../services/careerStorageFirestore.js';
import { estimatedJsonBytes } from '../domain/careerStorage.js';
import { detectDestructiveCareerRegression } from '../domain/saveProtection.js';
import { applyOffseasonDecision, decisionLock, decisionVersion } from '../domain/offseasonDecision.js';
import './offseason-decision.css';

async function saveDecision(action, version, owner) {
  if (!owner || owner !== auth.currentUser?.uid) throw new Error('Reconnect to your career before saving.');
  const backupId = 'decision-before-' + action.season + '-' + Date.now();
  await runTransaction(db, async transaction => {
    const loaded = await readHydratedCareerInTransaction({transaction, db, appId:productionAppId, userId:owner});
    if (!loaded) throw new Error('Your career could not be loaded. Reconnect and try again.');
    const {state, rawMain, mainRef} = loaded;
    const next = applyOffseasonDecision(state, action, version);
    if (detectDestructiveCareerRegression(state, next).blocked)
      throw new Error('Save protection stopped this change. Your career is unchanged.');
    const transfer = next.playerRecruiting.transfer;
    if (estimatedJsonBytes({...rawMain, playerRecruiting:{...rawMain.playerRecruiting, transfer}}) >= 940*1024)
      throw new Error('Your career is too large to update safely. No decision was recorded.');
    if (['enter','stay','commit','remove'].includes(action.kind)) {
      transaction.set(doc(db,'artifacts',productionAppId,'users',owner,'hq_data',backupId), {
        id:backupId, season:action.season, type:action.kind, createdAt:new Date().toISOString(),
        priorTransfer:state.playerRecruiting?.transfer || null,
      });
    }
    // The board lives in main. Weekly archives, school and season never need rewriting.
    transaction.update(mainRef, {'playerRecruiting.transfer':transfer});
  });
}

export default function OffseasonDecisionDesk({data, notify, onAnnouncement, Logo}) {
  const {state, offseason:model, season} = data;
  const {school, decision} = model;
  const board = state.playerRecruiting?.transfer;
  const lock = decisionLock(model, season, board);
  const active = decision.state === 'exploring';
  const targets = decision.complete ? decision.latestDecision?.targets || [] : active ? board.targets || [] : [];
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const panel = useRef(null);
  const owner = auth.currentUser?.uid;
  const start = (kind, target = {}) => {
    setError('');
    setPending({kind, target, version:decisionVersion(state), owner});
    requestAnimationFrame(() => {
      panel.current?.scrollIntoView({block:'nearest'});
      panel.current?.querySelector('input, button')?.focus({preventScroll:true});
    });
  };
  const cancel = () => {setPending(null); setError('');};
  const submit = async event => {
    event.preventDefault();
    if (busy || !pending || lock) return;
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await saveDecision({
        kind:pending.kind, season, id:pending.target.id, confirmed:true,
        name:values.get('name'), projectedRole:values.get('role'),
        fit:values.get('fit'), offered:values.has('offered'),
      }, pending.version, pending.owner);
      notify?.(({enter:'Portal entry saved. Add schools or prepare the announcement.',
        stay:'Return recorded for next season.', commit:'Destination saved for next season.'})[pending.kind] || 'Transfer board saved.');
      cancel();
    } catch (e) { setError(e.message || 'Could not save this change. Please try again.'); }
    finally { setBusy(false); }
  };
  const editing = ['edit','add'].includes(pending?.kind);
  const selected = pending?.target || {};
  const confirmation = {
    enter:['Entered the transfer portal in CFB 27?', 'This opens your board. You can publish the announcement separately.', 'Confirm portal entry'],
    stay:['Return to ' + school + '?', 'Confirm your final in-game decision. This closes the board and saves your return for next season.', 'Confirm return'],
    commit:['Committed to ' + selected.name + '?', 'Only confirm a completed in-game commitment. This closes your board and records your next school. Season ' + season + ' stays with ' + school + '.', 'Confirm commitment'],
    remove:['Remove ' + selected.name + '?', 'Only this school will be removed from the board.', 'Remove school'],
  }[pending?.kind];
  const disabled = !!pending || busy;
  return <section id="career-decision" className="offseason-section offseason-decision decision-desk" aria-label="Career decision">
    <div className="offseason-section-head">
      <div><span>02 · CAREER DECISION · SEASON {model.season}</span>
        <h2>{active ? 'Transfer board' : decision.headline}</h2>
      </div><Target/>
    </div>
    <div className="decision-banner" role="status">
      <div><small>{decision.complete ? 'FINAL DECISION' : active ? 'IN THE PORTAL' : lock ? 'LOCKED' : 'CURRENT PROGRAM'}</small>
        <strong>{decision.complete ? decision.destination : school}</strong>
        <p>{lock || (active ? 'Destination undecided. Add the schools you see in CFB 27.' : 'Record the choice you made in CFB 27. You can return directly or open your transfer board.')}</p>
      </div>
      {!lock && <div className="decision-actions">
        <button type="button" disabled={disabled} onClick={()=>start('stay')}>Return to {school}</button>
        {active ? <button type="button" className="accent" disabled={disabled} onClick={()=>start('add')}>+ Add school</button>
          : <button type="button" className="accent" disabled={disabled} onClick={()=>start('enter')}>Enter transfer portal</button>}
      </div>}
    </div>
    {(active || targets.length > 0) && <div className="decision-schools">
      <div className="decision-row"><b>{decision.complete ? 'Archived board' : 'My schools'} · {targets.length}</b>
        {active && !lock && <button type="button" disabled={disabled} onClick={onAnnouncement}>Portal announcement →</button>}
      </div>
      {targets.map(target=><article key={target.id} className="decision-row">
        <div className="decision-team"><Logo team={target.name}/><div>
          <strong>{target.name}</strong>
          <p>{target.projectedRole || 'Role unknown'} · {target.offered ? 'Offer confirmed' : 'Offer unconfirmed'}</p>
          {target.fit && <p>{target.fit}</p>}
        </div></div>
        {!lock && <div className="decision-actions">
          <button disabled={disabled} type="button" onClick={()=>start('edit',target)}>Edit</button>
          <button disabled={disabled} type="button" onClick={()=>start('remove',target)}>Remove</button>
          <button disabled={disabled} type="button" className="primary" onClick={()=>start('commit',target)}>Record commitment</button>
        </div>}
      </article>)}
    </div>}
    {pending && !lock && <form ref={panel} key={pending.kind} onSubmit={submit}>
      {editing ? <>
        <strong>{pending.kind === 'edit' ? 'Edit school' : 'Add a school'}</strong>
        <div className="decision-fields">
          <label>School<input name="name" required maxLength={100} defaultValue={selected.name} placeholder="Program name"/></label>
          <label>Projected role<input name="role" maxLength={60} defaultValue={selected.projectedRole} placeholder="QB1, backup…"/></label>
          <label>Fit or notes<input name="fit" maxLength={160} defaultValue={selected.fit} placeholder="Scheme, playing time…"/></label>
        </div>
        <label className="decision-offer"><input type="checkbox" name="offered" defaultChecked={selected.offered}/>Offer confirmed in CFB 27</label>
      </> : <><strong>{confirmation[0]}</strong><p>{confirmation[1]}</p></>}
      {error && <p className="decision-error" role="alert">{error}</p>}
      <div className="decision-actions">
        <button type="button" onClick={cancel} disabled={busy}>Cancel</button>
        <button type="submit" className="primary" disabled={busy}><Check size={15}/>{busy ? 'Saving…' : editing ? 'Save school' : confirmation[2]}</button>
      </div>
    </form>}
    <p className="decision-note"><ShieldCheck size={16}/>Saved changes sync to your career. Your current school and week stay the same.</p>
  </section>;
}
