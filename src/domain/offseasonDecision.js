import { buildPlayerOffseasonMode } from './playerOffseason.js';
import {
  addTransferTarget, closeTransferRecruiting, normalizePlayerRecruiting,
  openTransferRecruiting, removeTransferTarget, updateTransferTarget,
} from './playerRecruiting.js';

const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ');
const key = value => clean(value).toLowerCase();
const boardOf = state => normalizePlayerRecruiting(state.playerRecruiting).transfer;

// Capture the board the owner actually reviewed. Ignore unrelated weekly media edits.
export function decisionVersion(state) {
  const board = boardOf(state);
  return JSON.stringify([
    Number(state.currentSeason), Number(state.currentWeek), state.player?.name,
    state.player?.college || state.player?.school, board.status, board.openedSeason,
    board.decisions.length,
    board.targets.map(t => [t.id, t.name, t.projectedRole, t.fit, t.offered]),
  ]);
}

export function decisionLock(model, season, board) {
  if (Number(season) !== model.season) return 'Select the current season to edit your career decision.';
  if (!model.isCollegePlayer || !model.seasonComplete) return 'Career decisions open when your college season is complete.';
  if (model.decision.complete) return 'Your decision is saved for next season.';
  if (board?.status === 'exploring' && model.decision.state !== 'exploring')
    return 'An open transfer board belongs to another season. Your saved schools are preserved.';
  return '';
}

export function applyOffseasonDecision(state, action, expectedVersion) {
  if (expectedVersion !== decisionVersion(state)) throw new Error('Your board changed. Review the latest schools and try again.');
  const model = buildPlayerOffseasonMode(state);
  const board = boardOf(state);
  const lock = decisionLock(model, action.season, board);
  if (lock) throw new Error(lock);
  const exploring = model.decision.state === 'exploring';
  if (['stay','enter','commit','remove'].includes(action.kind) && action.confirmed !== true)
    throw new Error('Confirm this action before saving.');
  if (action.kind === 'stay') return closeTransferRecruiting(state, 'stay');
  if (action.kind === 'enter' && !exploring) return openTransferRecruiting(state);
  if (!exploring) throw new Error('Record your in-game portal entry first.');
  const target = board.targets.find(t => t.id === action.id && action.id);
  if (action.kind !== 'add' && !target) throw new Error('Choose a school on the current transfer board.');
  if (action.kind === 'remove') return removeTransferTarget(state, target.id);
  if (action.kind === 'commit') {
    if (!clean(target.name) || key(target.name) === key(model.school))
      throw new Error('Use Return to stay at your current school.');
    return closeTransferRecruiting(state, 'transfer', target.name);
  }
  if (!['add','edit'].includes(action.kind)) throw new Error('Unknown transfer action.');
  const name = clean(action.name);
  if (!name || name.length > 100 || !/[\p{L}]/u.test(name)) throw new Error('Enter a school name.');
  if (key(name) === key(model.school)) throw new Error('Use Return to stay at your current school.');
  if (board.targets.some(t => (action.kind === 'add' || t.id !== target.id) && key(t.name) === key(name)))
    throw new Error('This school is already on your board.');
  let next = action.kind === 'add' ? addTransferTarget(state, name) : state;
  const id = action.kind === 'add' ? next.playerRecruiting.transfer.targets.at(-1).id : target.id;
  const fields = {name, projectedRole:clean(action.projectedRole).slice(0,60),
    fit:clean(action.fit).slice(0,160), offered:action.offered === true};
  for (const [field, value] of Object.entries(fields))
    next = updateTransferTarget(next, id, field, value);
  return next;
}
