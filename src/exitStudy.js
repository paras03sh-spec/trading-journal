// Exit study: one row per planned setup, written by the end-of-day sync into
// the exit_tracking table (context at entry, the path to the stop or 16:00,
// the real exits, and what other exit plans would have made). The app only
// reads it; the one thing it writes is Paras's own comfort score and note.
import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from './supabase';

export const EXIT_SETS = [
  ['actual', 'Actual'],
  ['3/4/6', '3/4/6'],
  ['4/6/8', '4/6/8'],
  ['2/4/6', '2/4/6'],
  ['1@2R+4/6/8', '1 at 2R, then 4/6/8'],
  ['all 3R', 'All at 3R'],
  ['all 6R', 'All at 6R'],
  ['zone comfort (1 at next zone, rest 4/6/8)', '1 at next zone, rest 4/6/8'],
];

const R_LEVELS = [1, 2, 3, 4, 6, 8];

// Why each part was closed (exits.parts[].kind, set by the sync from what Paras said).
export const EXIT_KINDS = {
  plan_target: 'Target order (plan)',
  structure_target: 'Target order moved to structure',
  size_fix: 'Size correction',
  stress: 'Stress / reversal',
  doubt: 'Doubt (unsure it continues)',
  time: 'Time (had to leave / late)',
  stop: 'Stop',
  unknown: 'Not recorded',
};
export const DEVIATION_TYPES = {
  size: 'Size', breakeven: 'Stop to breakeven', stop_moved: 'Stop moved', manual_exit: 'Manual exit', entry: 'Entry', other: 'Other',
};

// Per exit kind: how many parts, their average R, and what the plan exits
// made on the same trades (per contract), so "gave up vs plan" is visible.
export function exitKindStats(rows) {
  const by = {};
  rows.forEach(r => (r.exits?.parts || []).forEach(x => {
    const k = x.kind || 'unknown';
    if (k === 'stop') return;
    const g = (by[k] = by[k] || { kind: k, parts: 0, contracts: 0, sumR: 0, plan346: [], plan468: [] });
    const q = Number(x.qty) || 1;
    g.parts += 1; g.contracts += q; g.sumR += (Number(x.R) || 0) * q;
    const a = cf(r, '3/4/6'), b = cf(r, '4/6/8');
    if (a !== null) g.plan346.push(a);
    if (b !== null) g.plan468.push(b);
  }));
  const avg = xs => xs.length ? xs.reduce((t, v) => t + v, 0) / xs.length : null;
  return Object.values(by).map(g => ({
    kind: g.kind, label: EXIT_KINDS[g.kind] || g.kind, parts: g.parts, contracts: g.contracts,
    avgR: g.contracts ? g.sumR / g.contracts : null, plan346: avg(g.plan346), plan468: avg(g.plan468),
  })).sort((p, q) => q.contracts - p.contracts);
}

function statusGroup(s) {
  if (s === 'live' || s === 'taken') return 'Taken';
  if (s === 'paper') return 'Paper';
  return 'Not taken (missed / skipped)';
}
function band(v, cuts, labels, none = 'n/a') {
  if (v === null || v === undefined || v === '') return none;
  for (let i = 0; i < cuts.length; i++) if (v < cuts[i]) return labels[i];
  return labels[labels.length - 1];
}

export const EXIT_DIMS = {
  setup: ['Setup', r => r.setup || 'n/a'],
  side: ['Side', r => r.direction || 'n/a'],
  setupSide: ['Setup + side', r => `${r.setup || 'n/a'} ${r.direction || ''}`.trim()],
  status: ['Taken or not', r => statusGroup(r.status)],
  time: ['Entry time', r => r.context?.time_bucket || 'n/a'],
  ib: ['First hour (IB)', r => r.context?.ib || 'n/a'],
  openType: ['Open type', r => r.context?.open_type || 'n/a'],
  openLoc: ['Open location', r => r.context?.open_loc || 'n/a'],
  overnight: ['Overnight inventory', r => {
    const c = r.context || {};
    if (c.overnight_lopsided === undefined) return 'n/a';
    return `${c.overnight_lopsided ? 'lopsided' : 'normal'}, trade ${c.trade_vs_overnight || '?'} it`;
  }],
  adr: ['ADR used (RTH)', r => band(r.context?.rth_adr_used_pct, [50, 80], ['under 50%', '50-80%', '80%+'])],
  drift: ['AR net drift', r => r.context?.net_drift ? `${r.context.net_drift} drift` : 'not scored'],
  nextZone: ['Next zone distance', r => {
    const d = r.next_zone?.dist_R;
    return d === undefined || d === null ? 'no next zone' : band(d, [2, 4], ['under 2R', '2-4R', 'over 4R']);
  }],
  speed: ['Speed to 1R', r => {
    const m = r.path?.min_to_R?.['1'];
    return m === undefined ? 'never reached 1R' : band(m, [11, 31], ['10 min or less', '11-30 min', 'over 30 min']);
  }],
  firstLeg: ['First leg size', r => band(r.path?.first_leg_R, [2, 3], ['1-2R', '2-3R', '3R+'], 'no 1R leg')],
  deviation: ['Plan deviations', r => (r.deviations || []).length ? 'with a deviation' : 'by the plan'],
  dayType: ['Day type at close', r => r.context?.day_type_close || 'n/a'],
};

const median = xs => {
  const a = xs.filter(x => typeof x === 'number').sort((p, q) => p - q);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const reached = (r, k) => r.path?.min_to_R && r.path.min_to_R[String(k)] !== undefined;
const cf = (r, k) => {
  if (k === 'actual') return typeof r.exits?.actual_R === 'number' ? r.exits.actual_R : null;
  const v = r.counterfactual?.[k];
  return typeof v === 'number' ? v : null;
};

export function groupStats(rows) {
  const n = rows.length;
  const sum = k => rows.reduce((t, r) => t + (cf(r, k) ?? 0), 0);
  return {
    n,
    winners: rows.filter(r => (cf(r, '4/6/8') ?? 0) > 0).length,
    reach: Object.fromEntries(R_LEVELS.map(k => [k, rows.filter(r => reached(r, k)).length])),
    avg346: n ? sum('3/4/6') / n : 0,
    avg468: n ? sum('4/6/8') / n : 0,
    medBest: median(rows.map(r => r.path?.mfe_R)),
  };
}

const fmtR = v => (v === null || v === undefined) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`;

export function ExitStudy({ userId, C, isMobile, onJumpToDate }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [dim, setDim] = useState('setupSide');
  const [f, setF] = useState({ setup: 'all', side: 'all', status: 'all' });
  const [withPartial, setWithPartial] = useState(false);
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    setErr('');
    const { data, error } = await supabase.from('exit_tracking').select('*')
      .eq('user_id', userId).order('trade_date', { ascending: false }).order('entry_time', { ascending: false });
    if (error) { setErr(error.message || String(error)); setRows([]); return; }
    setRows(data || []);
  }, [userId]);
  useEffect(() => { load(); }, [load]);

  const saveMine = async (row, patch) => {
    setRows(rs => rs.map(x => x.id === row.id ? { ...x, ...patch } : x));
    const { error } = await supabase.from('exit_tracking').update(patch).eq('id', row.id).eq('user_id', userId);
    if (error) setErr('Could not save: ' + (error.message || error));
  };

  if (rows === null) return <div style={{ color: C.textMut, padding: '40px 0', textAlign: 'center', fontSize: 13 }}>Loading the exit study...</div>;

  const card = { background: C.surface, border: `1px solid ${C.border}`, borderRadius: 14, padding: '16px 18px', marginBottom: 14 };
  const th = { textAlign: 'left', padding: '6px 8px', fontSize: 10, color: C.textMut, textTransform: 'uppercase', letterSpacing: '0.06em', borderBottom: `1px solid ${C.border}`, whiteSpace: 'nowrap' };
  const td = { padding: '6px 8px', fontSize: 12, color: C.text, borderBottom: `1px solid ${C.border}`, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
  const sel = { padding: '5px 8px', borderRadius: 8, border: `1.5px solid ${C.border}`, background: C.bg, color: C.text, fontSize: 12, fontFamily: 'inherit' };
  const rCol = v => v === null || v === undefined ? C.textMut : v > 0 ? C.green : v < 0 ? C.red : C.textSub;

  const opts = k => ['all', ...Array.from(new Set(rows.map(r => k === 'status' ? statusGroup(r.status) : r[k === 'side' ? 'direction' : k]).filter(Boolean))).sort()];
  const filtered = rows.filter(r =>
    (f.setup === 'all' || r.setup === f.setup) &&
    (f.side === 'all' || r.direction === f.side) &&
    (f.status === 'all' || statusGroup(r.status) === f.status));
  const scored = filtered.filter(r => withPartial || !r.partial);
  const partialCount = filtered.filter(r => r.partial).length;
  const all = groupStats(scored);

  const setRows_ = EXIT_SETS.map(([k, label]) => {
    const have = scored.filter(r => cf(r, k) !== null);
    const tot = have.reduce((t, r) => t + cf(r, k), 0);
    return { k, label, n: have.length, tot, avg: have.length ? tot / have.length : null, win: have.filter(r => cf(r, k) > 0).length };
  });

  const kindRows = exitKindStats(scored);

  const groups = {};
  scored.forEach(r => { const g = EXIT_DIMS[dim][1](r); (groups[g] = groups[g] || []).push(r); });
  const groupRows = Object.entries(groups).map(([g, rs]) => ({ g, ...groupStats(rs) })).sort((a, b) => b.n - a.n);

  return (
    <div>
      <div style={{ ...card, borderLeft: `3px solid ${C.teal}` }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: C.text }}>Exit study</div>
        <div style={{ fontSize: 11, color: C.textMut, marginTop: 4, lineHeight: 1.5 }}>
          Every planned setup (taken, missed, skipped, paper), written by the end-of-day sync. Same entry and stop for every exit plan;
          the path is followed to the original stop or 16:00. Context is measured only from bars before the entry.
          {partialCount > 0 && <> {partialCount} row{partialCount > 1 ? 's are' : ' is'} still open (day not finished) and {withPartial ? 'included' : 'left out of the stats'}.</>}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
          {[['setup', 'Setup'], ['side', 'Side'], ['status', 'Taken or not']].map(([k, l]) => (
            <label key={k} style={{ fontSize: 11, color: C.textMut, display: 'flex', gap: 4, alignItems: 'center' }}>{l}
              <select value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} style={sel}>
                {opts(k).map(o => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
          ))}
          <label style={{ fontSize: 11, color: C.textMut, display: 'flex', gap: 4, alignItems: 'center' }}>
            <input type="checkbox" checked={withPartial} onChange={e => setWithPartial(e.target.checked)} /> include open rows
          </label>
          <button onClick={load} style={{ fontSize: 11, color: C.teal, background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'underline' }}>refresh</button>
        </div>
        {err && <div style={{ color: C.red, fontSize: 12, marginTop: 8 }}>{err}</div>}
      </div>

      {scored.length === 0 ? (
        <div style={{ color: C.textMut, padding: '30px 0', textAlign: 'center', fontSize: 13 }}>No rows match.</div>
      ) : (<>
        <div style={card}>
          <div style={{ fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 2 }}>How far they ran ({all.n} setups)</div>
          <div style={{ fontSize: 11, color: C.textMut, marginBottom: 10 }}>Reached before the original stop. Median best {all.medBest === null ? '—' : all.medBest.toFixed(1) + 'R'}.</div>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${isMobile ? 3 : 6},1fr)`, gap: 8 }}>
            {R_LEVELS.map(k => (
              <div key={k} style={{ background: C.surface2, borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ fontSize: 10, color: C.textMut }}>{k}R</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: C.text }}>{all.n ? Math.round(all.reach[k] / all.n * 100) : 0}%</div>
                <div style={{ fontSize: 10, color: C.textMut }}>{all.reach[k]} of {all.n}</div>
              </div>
            ))}
          </div>
        </div>

        <div style={card}>
          <div style={{ fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 2 }}>Exit plans on the same setups</div>
          <div style={{ fontSize: 11, color: C.textMut, marginBottom: 10 }}>Thirds, bigger parts first (4 MES = 2/1/1). "Actual" only covers trades taken since the study started.</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%' }}>
              <thead><tr>{['Exit plan', 'Setups', 'Total', 'Per setup', 'Winners'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>{setRows_.map(s => (
                <tr key={s.k}>
                  <td style={{ ...td, fontWeight: s.k === '3/4/6' || s.k === 'actual' ? 700 : 400 }}>{s.label}</td>
                  <td style={td}>{s.n}</td>
                  <td style={{ ...td, color: rCol(s.n ? s.tot : null) }}>{s.n ? fmtR(s.tot) : '—'}</td>
                  <td style={{ ...td, color: rCol(s.avg) }}>{fmtR(s.avg)}</td>
                  <td style={td}>{s.n ? `${s.win} of ${s.n}` : '—'}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </div>

        {kindRows.length > 0 && <div style={card}>
          <div style={{ fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 2 }}>Why parts were closed</div>
          <div style={{ fontSize: 11, color: C.textMut, marginBottom: 10 }}>Each closed part (stops left out) by its reason. "Plan on those trades" = what 3/4/6 and 4/6/8 made per contract on the same trades, so you can see what each kind of exit gave up or saved.</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%' }}>
              <thead><tr>{['Reason', 'Parts', 'Contracts', 'Avg R of the part', '3/4/6 on those trades', '4/6/8 on those trades'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>{kindRows.map(k => (
                <tr key={k.kind}>
                  <td style={{ ...td, fontWeight: 600 }}>{k.label}</td>
                  <td style={td}>{k.parts}</td>
                  <td style={td}>{k.contracts}</td>
                  <td style={{ ...td, color: rCol(k.avgR) }}>{fmtR(k.avgR)}</td>
                  <td style={{ ...td, color: rCol(k.plan346) }}>{fmtR(k.plan346)}</td>
                  <td style={{ ...td, color: rCol(k.plan468) }}>{fmtR(k.plan468)}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </div>}

        <div style={card}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: C.text }}>Split by</div>
              <div style={{ fontSize: 11, color: C.textMut }}>Small groups (under ~10) are leads, not rules.</div>
            </div>
            <select value={dim} onChange={e => setDim(e.target.value)} style={sel}>
              {Object.entries(EXIT_DIMS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%' }}>
              <thead><tr>{['Group', 'n', 'Winners', '1R', '4R', '6R', '8R', '3/4/6 per setup', '4/6/8 per setup', 'Median best'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>{groupRows.map(g => (
                <tr key={g.g} style={{ opacity: g.n < 5 ? 0.6 : 1 }}>
                  <td style={{ ...td, fontWeight: 600 }}>{g.g}</td>
                  <td style={td}>{g.n}</td>
                  <td style={td}>{g.winners}</td>
                  {[1, 4, 6, 8].map(k => <td key={k} style={td}>{g.reach[k]}</td>)}
                  <td style={{ ...td, color: rCol(g.avg346) }}>{fmtR(g.avg346)}</td>
                  <td style={{ ...td, color: rCol(g.avg468) }}>{fmtR(g.avg468)}</td>
                  <td style={td}>{g.medBest === null ? '—' : g.medBest.toFixed(1) + 'R'}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </div>
      </>)}

      <div style={card}>
        <div style={{ fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 2 }}>Every setup ({filtered.length})</div>
        <div style={{ fontSize: 11, color: C.textMut, marginBottom: 10 }}>Tap a row for the path and exits. Comfort (1-5) and your note are the only fields you edit here; the sync never overwrites them.</div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr>{['Date', 'Time', 'Setup', 'Side', 'Status', '1R pts', 'Best', 'Min to 1R / 4R', 'First leg', 'Actual', '3/4/6', '4/6/8', 'Comfort'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>{filtered.map(r => {
              const p = r.path || {}; const m = p.min_to_R || {};
              const isOpen = open === r.id;
              return (<React.Fragment key={r.id}>
                <tr onClick={() => setOpen(isOpen ? null : r.id)} style={{ cursor: 'pointer', background: isOpen ? C.surface2 : 'transparent' }}>
                  <td style={td}>
                    <span onClick={e => { e.stopPropagation(); onJumpToDate && onJumpToDate(r.trade_date); }} style={{ color: C.teal, textDecoration: 'underline' }}>{r.trade_date}</span>
                    {r.partial && <span style={{ marginLeft: 6, fontSize: 9, color: C.yellow, border: `1px solid ${C.yellow}`, borderRadius: 8, padding: '0 5px' }}>open</span>}
                  </td>
                  <td style={td}>{r.entry_time}</td>
                  <td style={td}>{r.setup}</td>
                  <td style={{ ...td, color: r.direction === 'short' ? C.red : C.green }}>{r.direction}</td>
                  <td style={td}>{r.status}{(r.deviations || []).length > 0 && <span title={(r.deviations || []).map(d => d.detail || d.type).join('\n')} style={{ marginLeft: 6, fontSize: 9, color: C.yellow, border: `1px solid ${C.yellow}`, borderRadius: 8, padding: '0 5px' }}>{r.deviations.length} dev</span>}</td>
                  <td style={td}>{r.r_pts}</td>
                  <td style={td}>{typeof p.mfe_R === 'number' ? p.mfe_R.toFixed(2) + 'R' : '—'}</td>
                  <td style={td}>{m['1'] ?? '—'} / {m['4'] ?? '—'}</td>
                  <td style={td}>{typeof p.first_leg_R === 'number' ? p.first_leg_R.toFixed(2) + 'R' : '—'}</td>
                  <td style={{ ...td, color: rCol(cf(r, 'actual')) }}>{fmtR(cf(r, 'actual'))}</td>
                  <td style={{ ...td, color: rCol(cf(r, '3/4/6')) }}>{fmtR(cf(r, '3/4/6'))}</td>
                  <td style={{ ...td, color: rCol(cf(r, '4/6/8')) }}>{fmtR(cf(r, '4/6/8'))}</td>
                  <td style={td} onClick={e => e.stopPropagation()}>
                    <select value={r.comfort || ''} onChange={e => saveMine(r, { comfort: e.target.value ? parseInt(e.target.value, 10) : null })} style={{ ...sel, padding: '2px 4px' }}>
                      <option value="">—</option>{[1, 2, 3, 4, 5].map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </td>
                </tr>
                {isOpen && (
                  <tr><td colSpan={13} style={{ ...td, whiteSpace: 'normal', background: C.surface2 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr 1fr', gap: 14, fontSize: 12, lineHeight: 1.6 }}>
                      <div>
                        <div style={{ fontWeight: 700, marginBottom: 4 }}>At entry</div>
                        <div>Entry {r.entry} · stop {r.stop} {r.contract ? `· ${r.contract}` : ''}</div>
                        <div>{r.context?.time_bucket} · {r.context?.ib}</div>
                        <div>Open {r.context?.open_type}, {r.context?.open_loc}</div>
                        <div>Overnight {r.context?.overnight_pct_above_prior_close}% above prior close ({r.context?.overnight_lopsided ? 'lopsided' : 'normal'}), trade {r.context?.trade_vs_overnight} it</div>
                        <div>ADR used {r.context?.rth_adr_used_pct}% (RTH ADR10 {r.context?.rth_adr10})</div>
                        {r.context?.net_drift && <div>AR drift: {r.context.net_drift}</div>}
                        {r.notes && <div style={{ color: C.textMut }}>{r.notes}</div>}
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, marginBottom: 4 }}>Path (to the stop or 16:00)</div>
                        <div>Minutes to {R_LEVELS.map(k => `${k}R ${m[String(k)] ?? '—'}`).join(' · ')}</div>
                        <div>Best {p.mfe_R}R at {p.best_time || '—'} · against before 1R {p.mae_before_1R}R</div>
                        <div>First leg {p.first_leg_R ?? '—'}R at {p.first_leg_time || '—'}, pullback {p.pullback_after_first_leg_R ?? '—'}R, went past it: {p.went_past_first_leg ? 'yes' : 'no'}</div>
                        {r.next_zone?.zone && <div>Next zone {r.next_zone.zone.join('-')} ({r.next_zone.dist_R}R): {r.next_zone.reached ? `reached ${r.next_zone.reached} (${r.next_zone.minutes} min), went ${r.next_zone.past_far_edge_R}R past it` : 'not reached'}</div>}
                        {p.stopped_at && <div>Stopped {p.stopped_at}</div>}
                        <div style={{ color: C.textMut }}>Data to {p.data_end}{r.context?.day_type_close ? ` · day type ${r.context.day_type_close}` : ''}</div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, marginBottom: 4 }}>Exits</div>
                        {(r.exits?.parts || []).map((x, i) => <div key={i}>{x.qty} @ {x.price} · {x.R >= 0 ? '+' : ''}{x.R}R · {x.time} · <b>{EXIT_KINDS[x.kind] || x.reason}</b>{x.kind && x.reason ? ` · ${x.reason}` : ''}{x.note ? ` (${x.note})` : ''}</div>)}
                        {(r.deviations || []).length > 0 && <div style={{ marginTop: 6, color: C.yellow }}>Deviations from the plan: {r.deviations.map(d => `${DEVIATION_TYPES[d.type] || d.type}${d.time ? ' ' + d.time : ''}${d.detail ? ' (' + d.detail + ')' : ''}`).join('; ')}</div>}
                        {!r.exits?.parts?.length && <div style={{ color: C.textMut }}>Not taken: exit plans scored only.</div>}
                        <div style={{ marginTop: 6 }}>{EXIT_SETS.filter(([k]) => k !== 'actual' && cf(r, k) !== null).map(([k, l]) => `${l} ${fmtR(cf(r, k))}`).join(' · ')}</div>
                        <textarea defaultValue={r.my_note || ''} placeholder="Your note: why you held or got out, how it felt" rows={3}
                          onBlur={e => { if ((e.target.value || '') !== (r.my_note || '')) saveMine(r, { my_note: e.target.value || null }); }}
                          style={{ width: '100%', marginTop: 8, padding: 8, borderRadius: 8, border: `1.5px solid ${C.border}`, background: C.bg, color: C.text, fontSize: 12, fontFamily: 'inherit', boxSizing: 'border-box' }} />
                      </div>
                    </div>
                  </td></tr>
                )}
              </React.Fragment>);
            })}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
