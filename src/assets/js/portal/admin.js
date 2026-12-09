// VFL organiser board.
import {
  startPage, signOut, html, raw, toast, friendly, config,
  fmtDate, fmtDateTime, countryName, positionLabel,
  logoUrl, initials, toCsv, download, kitLabel, shirtSvg,
  footLabel, photoUrls, removePhotos, makeZip, safeFileName, fmtBytes, departmentLabel, DEPARTMENTS, flagImg,
} from "./lib.js";
import { positionsLong, availabilityLabel, styleLabel, FA_PHASES, phaseInfo } from "./agents.js";

const root = document.getElementById("admin");

startPage(root, {
  title: "Organiser board",
  intro: "Sign in with an organiser email address.",
  onReady: (sb, user) => load(sb, user),
});

let S = null;

async function load(sb, user, seasonId) {
  root.innerHTML = `<div class="portal-loading" aria-busy="true">Loading…</div>`;
  try {
    const email = (user.email || "").toLowerCase();
    // 'admin' (organiser), 'viewer' (read-only organiser) or null
    const { data: role, error } = await sb.rpc("my_board_role");
    if (error) throw error;
    if (!role) return renderNotAdmin(sb, email);

    const [{ data: seasons, error: e2 }, { data: viewers, error: e3 }] = await Promise.all([
      sb.from("seasons").select("*").order("id", { ascending: false }),
      sb.from("vfl_viewers").select("email, created_at").order("email"),
    ]);
    if (e2) throw e2;
    if (e3) throw e3;
    S = { sb, user, email, role, ro: role !== "admin", viewers, seasons, season: null, teams: [], players: [], agents: [], interest: [] };
    const pick = seasonId || seasons.find((s) => s.is_current)?.id || seasons[0]?.id;
    if (!pick) return S.ro ? renderNoSeasonReadOnly() : renderNoSeason();
    await openSeason(pick);
  } catch (err) {
    root.innerHTML = html`<div class="panel portal-auth"><h2>Couldn't load the board</h2><p class="muted">${friendly(err)}</p></div>`;
  }
}

async function openSeason(id) {
  const { sb } = S;
  const { data: teams, error } = await sb.from("teams").select("*").eq("season_id", id).order("name");
  if (error) throw error;
  let players = [];
  if (teams.length) {
    const { data, error: e2 } = await sb.from("players").select("*").in("team_id", teams.map((t) => t.id));
    if (e2) throw e2;
    players = data;
  }
  const { data: agents, error: e3 } = await sb.from("free_agents").select("*").eq("season_id", id).order("created_at");
  if (e3) throw e3;
  let interest = [];
  if (agents.length) {
    const { data, error: e4 } = await sb.from("free_agent_interest").select("*").in("agent_id", agents.map((a) => a.id));
    if (e4) throw e4;
    interest = data;
  }
  // where each team stands in the pool's phases (squad size, Phase 2 signings)
  const { data: faBoard, error: e5 } = await sb.rpc("fa_board", { p_season: id });
  if (e5) throw e5;
  S.faBoard = faBoard || [];
  S.season = S.seasons.find((s) => s.id === id);
  S.teams = teams;
  S.players = players;
  S.agents = agents;
  S.interest = interest;
  render();
}

// "FC ILM London/09 Leo Wing.jpg": the same name in the zip and in the CSV.
function photoFileNames() {
  const byId = Object.fromEntries(S.teams.map((t) => [t.id, t]));
  const used = new Set();
  const names = {};
  for (const p of S.players.filter((x) => x.photo_path)) {
    const team = safeFileName(byId[p.team_id]?.name);
    const num = p.shirt_number != null ? String(p.shirt_number).padStart(2, "0") + " " : "";
    let base = `${team}/${num}${safeFileName(p.full_name)}`, name = `${base}.jpg`, i = 2;
    while (used.has(name.toLowerCase())) name = `${base} (${i++}).jpg`;
    used.add(name.toLowerCase());
    names[p.id] = name;
  }
  return names;
}

const portalUrl = () => `${(config.siteUrl || location.origin).replace(/\/$/, "")}/portal/`;
const squadOf = (teamId) => S.players.filter((p) => p.team_id === teamId);

// ---------------------------------------------------------------- views
function bar() {
  return html`
    <div class="portal-bar">
      <span class="portal-bar__who">${S.ro ? "Viewer (read-only)" : "Organiser"} · <strong>${S.email}</strong></span>
      <span class="portal-bar__actions">
        <button class="btn btn--ghost btn--sm" type="button" data-signout>Sign out</button>
      </span>
    </div>`;
}

function renderNotAdmin(sb, email) {
  S = { sb, email };
  root.innerHTML = html`
    ${raw(bar())}
    <div class="panel portal-auth">
      <div class="eyebrow eyebrow--plain">Organisers only</div>
      <h2>This page is for the organisers</h2>
      <p class="muted"><strong>${email}</strong> isn't on the organiser list. If you run a team, your squad is in the team portal.</p>
      <div class="btn-row"><a class="btn" href="/portal/">Go to the team portal</a></div>
    </div>`;
  wire();
}

function renderNoSeason() {
  root.innerHTML = html`${raw(bar())}<div class="panel">${raw(newSeasonForm(true))}</div>`;
  wire();
}

function renderNoSeasonReadOnly() {
  root.innerHTML = html`${raw(bar())}<div class="panel"><p class="muted empty">There are no seasons yet. An organiser needs to create one.</p></div>`;
  wire();
}

const readOnlyFlag = () =>
  `<div class="portal-flag portal-flag--lock"><strong>Read-only</strong> You can see and export everything here, but not change it. Ask an organiser if something needs updating.</div>`;

// Read-only organisers ("viewers"): organisers manage the list, viewers just see it.
function viewersPanel() {
  const list = S.viewers || [];
  return html`
    <details class="panel admin-more" id="board-viewers">
      <summary>Read-only access <span class="count">${list.length}</span></summary>
      <p class="muted">People on this list can sign in here and see everything on this board, including squads, photos and free agents, and download the exports. They can't change anything. They see players' personal details, so only add people who help run the league.</p>
      ${list.length ? raw(html`
        <ul class="viewer-list" role="list">
          ${list.map((v) => raw(html`
            <li class="viewer-list__row">
              <span><strong>${v.email}</strong> <span class="dim nowrap">· added ${fmtDate(v.created_at)}</span></span>
              ${S.ro ? "" : raw(html`<button class="btn btn--ghost btn--sm btn--danger" type="button" data-viewer-remove="${v.email}" aria-label="Remove read-only access for ${v.email}">Remove</button>`)}
            </li>`))}
        </ul>`) : raw(`<p class="muted empty">Nobody yet.</p>`)}
      ${S.ro ? "" : raw(html`
        <form class="form form--inline" data-form="viewer">
          <div class="field--2">
            <div class="field"><label for="v-email">Email address</label><input id="v-email" name="email" type="email" required placeholder="helper@studio.com" autocomplete="off"></div>
            <div class="field field--end"><button class="btn btn--sm" type="submit">Give read-only access</button></div>
          </div>
          <p class="form-note">They sign in at <strong>/admin/</strong> with that address, using an emailed code. Adding them doesn't email them: tell them yourself.</p>
        </form>`)}
    </details>`;
}

// What a viewer gets instead of the Edit dialog: the same details, nothing to change.
function viewTeam(t) {
  const dlg = root.querySelector("[data-dialog]");
  dlg.innerHTML = html`
    <div class="form">
      <div class="player-dialog__head"><h2>${t.name}</h2><button class="dialog-close" type="button" data-close aria-label="Close">×</button></div>
      <dl class="team-facts">
        <div><dt>Contact</dt><dd>${t.contact_name || "—"} · <a href="mailto:${t.contact_email}">${t.contact_email}</a></dd></div>
        <div><dt>Fee</dt><dd>${t.paid ? `Paid${t.paid_at ? ` ${fmtDate(t.paid_at)}` : ""}` : "Not paid yet"}${t.paid_note ? ` · ${t.paid_note}` : ""}</dd></div>
        <div><dt>Their notes</dt><dd>${t.team_notes ? raw(html`<span class="note-full">${t.team_notes}</span>`) : raw(`<span class="dim">None</span>`)}</dd></div>
        <div><dt>Organiser notes</dt><dd>${t.admin_notes ? raw(html`<span class="note-full">${t.admin_notes}</span>`) : raw(`<span class="dim">None</span>`)}</dd></div>
      </dl>
      <div class="btn-row"><a class="btn btn--sm" href="/portal/?team=${t.id}">Open squad</a><button class="btn btn--ghost btn--sm" type="button" data-close>Close</button></div>
    </div>`;
  dlg.onclick = (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); };
  dlg.showModal();
}

function newSeasonForm(first) {
  return html`
    <form class="form form--inline" data-form="season">
      <h2 class="portal-h">${first ? "Create the first season" : "New season"}</h2>
      <div class="field--3">
        <div class="field"><label for="s-id">Season id</label><input id="s-id" name="id" required pattern="[A-Za-z0-9_-]{1,20}" placeholder="2028"></div>
        <div class="field"><label for="s-name">Name</label><input id="s-name" name="name" required placeholder="Season 2028"></div>
        <div class="field field--end"><label class="check"><input type="checkbox" name="current" checked><span>Make it the current season</span></label></div>
      </div>
      <div class="btn-row"><button class="btn btn--sm" type="submit">Create season</button></div>
    </form>`;
}

function stats() {
  const t = S.teams;
  const complete = t.filter((x) => { const sq = squadOf(x.id); return sq.length && sq.filter((p) => p.is_captain).length === 1; }).length;
  return [
    ["Teams", t.length],
    ["Paid", `${t.filter((x) => x.paid).length}/${t.length}`],
    ["Logos", `${t.filter((x) => x.logo_path).length}/${t.length}`],
    ["Squads complete", `${complete}/${t.length}`],
    ["Signed off", `${t.filter((x) => x.signed_off_at).length}/${t.length}`],
    ["Players", S.players.length],
  ];
}

function render() {
  const s = S.season;
  // Keep each fold as the organiser left it across re-renders; first time, the defaults.
  const was = Object.fromEntries([...root.querySelectorAll("details.admin-more[id]")].map((d) => [d.id, d.open]));
  const open = (id, byDefault = false) => ((was[id] ?? byDefault) ? "open" : "");
  root.innerHTML = html`
    ${raw(bar())}
    ${S.ro ? raw(readOnlyFlag()) : ""}

    <section class="admin-season">
      <div>
        <div class="eyebrow">Season</div>
        <div class="admin-season__row">
          <select data-season aria-label="Season">
            ${S.seasons.map((x) => raw(html`<option value="${x.id}" ${x.id === s.id ? "selected" : ""}>${x.name}${x.is_current ? " (current)" : ""}</option>`))}
          </select>
          ${s.locked ? raw(`<span class="pill pill--warn">Locked</span>`) : raw(`<span class="pill pill--ok">Open for edits</span>`)}
        </div>
      </div>
      ${S.ro ? "" : raw(html`
      <div class="btn-row">
        ${!s.is_current ? raw(`<button class="btn btn--ghost btn--sm" type="button" data-make-current>Make current</button>`) : ""}
        <button class="btn btn--sm ${s.locked ? "" : "btn--ghost"}" type="button" data-lock>${s.locked ? "Unlock squads" : "Lock squads"}</button>
      </div>`)}
    </section>

    <div class="stat-strip stat-strip--6">
      ${stats().map(([l, v]) => raw(html`<div class="stat"><div class="stat__num">${v}</div><div class="stat__label">${l}</div></div>`))}
    </div>

    <details class="panel admin-more" id="board-teams" ${open("board-teams", true)}>
      <summary>Teams <span class="count">${S.teams.length}</span></summary>
      <div class="portal-section-head">
        <div class="btn-row">
          <button class="btn btn--ghost btn--sm" type="button" data-export="teams" ${S.teams.length ? "" : "disabled"}>Export teams CSV</button>
          <button class="btn btn--ghost btn--sm" type="button" data-photos-zip ${S.players.some((p) => p.photo_path) ? "" : "disabled"}>Download photos (.zip)</button>
          <button class="btn btn--sm" type="button" data-export="players" ${S.players.length ? "" : "disabled"}>Export players CSV</button>
        </div>
      </div>
      ${S.teams.length ? raw(teamCards()) : raw(`<p class="muted empty">No teams invited for this season yet.</p>`)}
    </details>

    <details class="panel admin-more" id="board-departments" ${open("board-departments")}>
      <summary>Players by department</summary>
      <div class="portal-section-head">
        <div class="btn-row">
          <button class="btn btn--ghost btn--sm" type="button" data-dept-toggle ${S.players.length ? "" : "disabled"}>Expand all</button>
          <button class="btn btn--ghost btn--sm" type="button" data-export="departments" ${S.players.length ? "" : "disabled"}>Export departments CSV</button>
        </div>
      </div>
      ${S.players.length ? raw(departmentGroups()) : raw(`<p class="muted empty">No players yet.</p>`)}
    </details>

    <details class="panel admin-more" id="board-free-agents" ${open("board-free-agents", true)}>
      <summary>Free agents <span class="count">${S.agents.length}</span> <span class="count count--ok">${S.agents.filter((a) => a.status === "available").length} available</span></summary>
      <div class="portal-section-head">
        <div class="btn-row">
          <a class="btn btn--ghost btn--sm" href="/free-agents/" target="_blank" rel="noopener">Public page</a>
          <button class="btn btn--ghost btn--sm" type="button" data-export="agents" ${S.agents.length ? "" : "disabled"}>Export free agents CSV</button>
        </div>
      </div>
      ${raw(phasePanel())}
      ${S.agents.length ? raw(agentCards()) : raw(`<p class="muted empty">Nobody has signed up yet. Players join from the free agents page; share it in studio channels.</p>`)}
    </details>

    ${S.ro ? "" : raw(html`
    <details class="panel admin-more" id="board-add-team" ${open("board-add-team")}>
      <summary>Add a team</summary>
      <form class="form" data-form="invite">
        <p class="muted">Adds the team and lets that email address sign in to the portal. <strong>It doesn't email them</strong> — you'll get a message to send them yourself.</p>
        <div class="field--3">
          <div class="field"><label for="i-name">Team name</label><input id="i-name" name="name" required maxlength="80" placeholder="FC Studio London"></div>
          <div class="field"><label for="i-email">Contact email</label><input id="i-email" name="email" type="email" required placeholder="captain@studio.com"></div>
          <div class="field"><label for="i-contact">Contact name <span class="opt">optional</span></label><input id="i-contact" name="contact_name" maxlength="80"></div>
        </div>
        <div class="btn-row"><button class="btn btn--sm" type="submit">Add team</button></div>
        <div data-invite-result></div>
      </form>
    </details>`)}

    ${raw(viewersPanel())}

    ${S.ro ? "" : raw(html`
    <details class="panel admin-more" id="board-seasons">
      <summary>Seasons and data retention</summary>
      ${raw(newSeasonForm(false))}
      <hr>
      <form class="form" data-form="purge">
        <h2 class="portal-h">Delete this season's players</h2>
        <p class="muted">Once the season is over and exported, remove every player's personal details and photo for <strong>${s.name}</strong>, and every free-agent profile. Teams, logos and payment records stay. This can't be undone.</p>
        <div class="field"><label for="purge">Type <strong>${s.id}</strong> to confirm</label><input id="purge" name="confirm" autocomplete="off"></div>
        <div class="btn-row"><button class="btn btn--sm btn--danger" type="submit">Delete ${S.players.length} players${S.agents.length ? ` and ${S.agents.length} free agents` : ""}</button></div>
      </form>
    </details>`)}

    <dialog class="player-dialog" data-dialog></dialog>`;
  wire();
}

// ---------------------------------------------------------------- free agents
const teamName = (id) => S.teams.find((t) => t.id === id)?.name || "";

// The pool's phases: which one it's in, the two numbers that drive them, and
// where every team stands. Organisers move it on by hand.
function phasePanel() {
  const s = S.season;
  const phase = s.fa_phase || "not_open";
  const target = s.fa_squad_target ?? 13, cap = s.fa_phase2_cap ?? 4;
  const left = S.agents.filter((a) => a.status === "available").length;
  const under = S.faBoard.filter((r) => r.squad < target).length;
  const nudge = phase === "phase1"
    ? (under ? `${under} team${under === 1 ? " is" : "s are"} still under ${target} players.` : `Every team has ${target} or more players: time for Phase 2.`)
    : (phase === "phase2" || phase === "phase3") && !left ? "Nobody's left in the pool: you can close it."
    : phase === "phase2" ? `${left} player${left === 1 ? "" : "s"} still in the pool. If any are left once teams are done, open Phase 3.`
    : "";
  return html`
    <div class="fa-phases" data-fa-phases>
      <div class="fa-phases__head">
        <h3 class="fa-phases__title">Pool phase</h3>
        <span class="dim">${phaseInfo(phase, target, cap).hint}</span>
      </div>
      <div class="fa-phases__steps" role="group" aria-label="Pool phase">
        ${FA_PHASES.map((p, i) => raw(html`
          <button type="button" class="fa-phases__step" data-fa-phase="${p.value}" aria-pressed="${p.value === phase}" ${S.ro || !s.is_current ? "disabled" : ""}>
            <span class="fa-phases__n">${i}</span>${p.label}</button>`))}
      </div>
      ${nudge ? raw(html`<p class="fa-phases__nudge">${nudge}</p>`) : ""}
      <form class="fa-phases__numbers" data-form="fa-numbers">
        <label>Phase 1 is for teams under <input type="number" name="target" min="1" max="40" value="${target}" ${S.ro ? "disabled" : ""}> players</label>
        <label>Phase 2 cap <input type="number" name="cap" min="0" max="20" value="${cap}" ${S.ro ? "disabled" : ""}> signings per team</label>
        ${S.ro ? "" : raw(`<button class="btn btn--ghost btn--sm" type="submit">Save</button>`)}
      </form>
      ${S.faBoard.length ? raw(html`
        <div class="table-scroll">
          <table class="fa-phases__table">
            <thead><tr><th scope="col">Team</th><th scope="col">Squad</th><th scope="col">Phase 2 signings</th><th scope="col">Can sign now</th></tr></thead>
            <tbody>
              ${S.faBoard.map((r) => raw(html`
                <tr>
                  <td>${teamName(r.team_id)}</td>
                  <td class="${r.squad < target ? "" : "dim"}">${r.squad}${r.squad < target ? raw(html` <span class="dim">/ ${target}</span>`) : ""}</td>
                  <td>${r.phase2_signed} <span class="dim">/ ${cap}</span></td>
                  <td>${r.can_sign ? raw(`<span class="pill pill--ok">Yes</span>`) : raw(html`<span class="pill">No</span>`)}</td>
                </tr>`))}
            </tbody>
          </table>
        </div>`) : ""}
    </div>`;
}

function agentStatus(a) {
  if (a.status === "signed") {
    const inSquad = S.players.some((p) => p.free_agent_id === a.id);
    // label: CSV and text; pill + team: the board (a long team name in a
    // one-line pill would push the table wider than the panel)
    return { label: `Joined ${teamName(a.signed_team_id)}`, pill: "Joined", team: teamName(a.signed_team_id), kind: "ok", inSquad,
      note: inSquad ? "In the squad" : "Not in the squad yet" };
  }
  if (a.status === "withdrawn") return { label: "On a break", kind: "warn" };
  return { label: "In the pool", kind: "" };
}

// One card per profile (the same card as the captains' pool), two to a row on
// wide screens. A table needed seven columns and scrolled sideways.
function agentCards() {
  const phaseLabel = { phase1: "Phase 1", phase2: "Phase 2", phase3: "Phase 3" };
  return html`
    <div class="agents board-agents">
      ${S.agents.map((a) => {
        const st = agentStatus(a);
        const int = S.interest.filter((i) => i.agent_id === a.id);
        const offers = a.status === "available" ? int.filter((i) => i.offered_at) : [];
        return raw(html`
          <article class="agent board-agent ${a.status === "signed" ? "is-signed" : ""}" data-agent-row="${a.id}">
            <header class="agent__head">
              <span class="agent__avatar">${initials(a.full_name)}</span>
              <div class="agent__who">
                <h3 class="agent__name">${a.full_name}</h3>
                <div class="agent__pos">${positionsLong(a.positions)}</div>
              </div>
              <span class="pill ${st.kind ? `pill--${st.kind}` : ""}">${st.pill || st.label}</span>
            </header>
            <dl class="agent__facts">
              ${st.team ? raw(html`<div><dt>Joined</dt><dd><strong class="agent-joined">${st.team}</strong>${a.signed_phase ? ` · ${phaseLabel[a.signed_phase]}` : ""}<br><span class="dim">${st.note}</span></dd></div>`) : ""}
              <div><dt>Plays</dt><dd>${styleLabel(a.play_style)} · ${availabilityLabel(a.availability)}${a.availability_note ? raw(html`<br><span class="dim">${a.availability_note}</span>`) : ""}</dd></div>
              <div><dt>Current team</dt><dd>${a.current_team_id ? raw(html`${teamName(a.current_team_id)} <span class="pill pill--loan">Loan</span>`) : a.current_team_other || raw(`<span class="dim">None</span>`)}</dd></div>
              ${a.previous_teams ? raw(html`<div><dt>Previously</dt><dd>${a.previous_teams}</dd></div>`) : ""}
              <div><dt>Contact</dt><dd><a href="mailto:${a.email}">${a.email}</a>${a.phone ? raw(html`<br><a href="tel:${a.phone}" class="nowrap">${a.phone}</a>`) : ""}
                ${S.ro ? "" : raw(html`<br><button class="text-btn" type="button" data-agent-email="${a.id}" aria-label="Change ${a.full_name}'s email">Change email</button>`)}</dd></div>
              <div><dt>Teams</dt><dd>${int.length} interested${offers.length ? ` · ${offers.length} offer${offers.length === 1 ? "" : "s"} open` : ""}
                ${int.length ? raw(html`<br><span class="dim">${int.map((i) => teamName(i.team_id)).join(", ")}</span>`) : ""}</dd></div>
            </dl>
            ${a.about ? raw(html`<p class="agent__about">${a.about}</p>`) : ""}
            <footer class="agent__foot">
              <span class="dim agent__interest">Signed up ${fmtDate(a.created_at)}</span>
              ${S.ro ? "" : raw(html`<span class="agent__actions">
                ${a.status === "signed" && !st.inSquad ? raw(html`<button class="btn btn--ghost btn--sm" type="button" data-agent-release="${a.id}">Return to pool</button>`) : ""}
                <button class="btn btn--ghost btn--sm btn--danger" type="button" data-agent-remove="${a.id}" aria-label="Remove ${a.full_name}">Remove</button></span>`)}
            </footer>
          </article>`);
      })}
    </div>`;
}

function exportAgents() {
  const cols = [
    { label: "Season", get: () => S.season.id },
    { label: "Name", get: "full_name" },
    { label: "Email", get: "email" },
    { label: "Phone", get: (a) => a.phone || "" },
    { label: "Positions", get: (a) => positionsLong(a.positions) },
    { label: "Style", get: (a) => styleLabel(a.play_style) },
    { label: "Availability", get: (a) => availabilityLabel(a.availability) },
    { label: "Availability note", get: (a) => a.availability_note || "" },
    { label: "Current team", get: (a) => (a.current_team_id ? teamName(a.current_team_id) : a.current_team_other || "") },
    { label: "Loan", get: (a) => (a.current_team_id ? "Yes" : "") },
    { label: "Previous teams", get: (a) => a.previous_teams || "" },
    { label: "Date of birth", get: (a) => a.date_of_birth || "" },
    { label: "Nationality", get: (a) => countryName(a.nationality) },
    { label: "Preferred foot", get: (a) => footLabel(a.preferred_foot) },
    { label: "Height (cm)", get: (a) => a.height_cm ?? "" },
    { label: "Department", get: (a) => departmentLabel(a.department) },
    { label: "Supervisor", get: (a) => (a.is_supervisor ? "Yes" : "") },
    { label: "Photo", get: (a) => (a.photo_path ? "Yes" : "") },
    { label: "About", get: (a) => a.about || "" },
    { label: "Status", get: (a) => agentStatus(a).label },
    { label: "Teams interested", get: (a) => S.interest.filter((i) => i.agent_id === a.id).map((i) => teamName(i.team_id)).join("; ") },
    { label: "Signed up", get: (a) => a.created_at.slice(0, 10) },
  ];
  download(`vfl-${S.season.id}-free-agents.csv`, toCsv(cols, S.agents));
  toast(`Exported ${S.agents.length} free agents.`);
}

// One card per team (the same card as the free agents), two to a row on wide
// screens: a table needed eight columns and scrolled sideways.
function teamCards() {
  return html`
    <div class="agents team-cards">
      ${S.teams.map((t) => {
        const sq = squadOf(t.id);
        const caps = sq.filter((p) => p.is_captain).length;
        const gks = sq.filter((p) => p.position === "goalkeeper").length;
        const pics = sq.filter((p) => p.photo_path).length;
        const onSofa = sq.filter((p) => p.on_sofascore).length;
        const logo = logoUrl(S.sb, t.logo_path);
        const sub = [t.short_name, t.studio && t.studio !== t.name ? t.studio : ""].filter(Boolean).join(" · ");
        return raw(html`
          <article class="agent team-card" data-team-row="${t.id}">
            <header class="agent__head">
              ${logo
                ? raw(html`<a href="${logo}" target="_blank" rel="noopener" title="Open logo"><img class="team__logo" src="${logo}" alt="" width="40" height="40" loading="lazy"></a>`)
                : raw(html`<span class="team__badge">${initials(t.name)}</span>`)}
              <div class="agent__who">
                <h3 class="agent__name">${t.name}</h3>
                ${sub ? raw(html`<div class="dim team-card__sub">${sub}</div>`) : ""}
              </div>
              <span class="admin-kits">${raw(shirtSvg(t.kit_primary, { size: 40, onLight: true, label: `Primary: ${kitLabel(t.kit_primary) || "not set"}` }))}${raw(shirtSvg(t.kit_secondary, { size: 40, onLight: true, label: `Secondary: ${kitLabel(t.kit_secondary) || "not set"}` }))}</span>
            </header>
            <dl class="agent__facts">
              <div><dt>Contact</dt><dd>${t.contact_name || raw(`<span class="dim">—</span>`)}<br><span class="dim mono-sm">${t.contact_email}</span></dd></div>
              <div><dt>Squad</dt><dd>${sq.length} player${sq.length === 1 ? "" : "s"} ·
                <span class="${caps === 1 ? "ok" : "warn"}">${caps === 1 ? "Captain ✓" : caps ? "2+ captains" : "No captain"}</span>
                <span class="dim nowrap">· ${gks} GK</span>${sq.length ? raw(html`<br><span class="dim nowrap">${pics}/${sq.length} photos</span> ·
                <span class="${onSofa === sq.length ? "ok" : "dim"} nowrap" data-sofa-count>${onSofa}/${sq.length} on Sofascore</span>`) : ""}</dd></div>
              <div><dt>Fee</dt><dd>
                ${S.ro
                  ? raw(html`<span class="pill ${t.paid ? "pill--ok" : ""}">${t.paid ? "Paid" : "Unpaid"}</span>`)
                  : raw(html`<label class="check check--sm"><input type="checkbox" data-paid="${t.id}" ${t.paid ? "checked" : ""}><span>${t.paid ? "Paid" : "Unpaid"}</span></label>`)}
                ${t.paid && (t.paid_at || t.paid_note) ? raw(html`<br><span class="dim">${t.paid_at ? fmtDate(t.paid_at) : ""}${t.paid_note ? ` · ${t.paid_note}` : ""}</span>`) : ""}</dd></div>
              <div><dt>Signed off</dt><dd>${t.signed_off_at ? raw(html`<span class="ok">✓ ${fmtDate(t.signed_off_at)}</span>`) : raw(`<span class="dim">Not yet</span>`)}</dd></div>
            </dl>
            ${t.team_notes ? raw(html`<p class="agent__about team-note" title="${t.team_notes}">${t.team_notes.slice(0, 200)}${t.team_notes.length > 200 ? "…" : ""}</p>`) : ""}
            ${t.admin_notes ? raw(html`<p class="agent__about note" title="${t.admin_notes}">📝 ${t.admin_notes.slice(0, 120)}${t.admin_notes.length > 120 ? "…" : ""}</p>`) : ""}
            <footer class="agent__foot">
              <span></span>
              <span class="agent__actions">
                <a class="btn btn--ghost btn--sm" href="/portal/?team=${t.id}">Open</a>
                ${S.ro
                  ? raw(html`<button class="btn btn--ghost btn--sm" type="button" data-view-team="${t.id}">Details</button>`)
                  : raw(html`<button class="btn btn--ghost btn--sm" type="button" data-edit-team="${t.id}">Edit</button>`)}
              </span>
            </footer>
          </article>`);
      })}
    </div>`;
}

// ---------------------------------------------------------------- dialogs
function dialog(inner, onSubmit) {
  const dlg = root.querySelector("[data-dialog]");
  dlg.innerHTML = inner;
  const form = dlg.querySelector("form");
  dlg.onclick = (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true;
    // onSubmit may return a function to run once this dialog has closed
    // (e.g. to open the next one).
    try { const next = await onSubmit(new FormData(form), e.submitter); dlg.close(); if (typeof next === "function") next(); }
    catch (err) {
      const st = form.querySelector("[data-status]");
      st.className = "form-status form-status--err is-visible";
      st.textContent = friendly(err);
    } finally { btn.disabled = false; }
  };
  dlg.showModal();
  dlg.querySelector("input, textarea")?.focus();
}

function editTeam(t) {
  dialog(html`
    <form class="form" novalidate>
      <div class="player-dialog__head"><h2>Edit ${t.name}</h2><button class="dialog-close" type="button" data-close aria-label="Close">×</button></div>
      <div class="field"><label for="e-name">Team name</label><input id="e-name" name="name" required maxlength="80" value="${t.name}"></div>
      <div class="field--2">
        <div class="field"><label for="e-email">Contact email <span class="opt">the address that signs in</span></label><input id="e-email" name="contact_email" type="email" required value="${t.contact_email}"></div>
        <div class="field"><label for="e-cname">Contact name</label><input id="e-cname" name="contact_name" maxlength="80" value="${t.contact_name || ""}"></div>
      </div>
      ${t.team_notes ? raw(html`<div class="field"><span class="mono dim">Their notes</span><p class="note-full">${t.team_notes}</p></div>`) : ""}
      <div class="field"><label for="e-pnote">Payment note <span class="opt">e.g. "Bank transfer 3 Dec"</span></label><input id="e-pnote" name="paid_note" maxlength="200" value="${t.paid_note || ""}"></div>
      <div class="field"><label for="e-notes">Organiser notes <span class="opt">only organisers see these</span></label><textarea id="e-notes" name="admin_notes" maxlength="2000" rows="3">${t.admin_notes || ""}</textarea></div>
      <div class="form-status" data-status role="status"></div>
      <div class="btn-row">
        <button class="btn" type="submit" value="save">Save</button>
        <button class="btn btn--ghost" type="button" data-close>Cancel</button>
        <button class="btn btn--ghost btn--danger btn--push" type="submit" value="delete" formnovalidate>Delete team</button>
      </div>
    </form>`, async (fd, submitter) => {
    if (submitter?.value === "delete") {
      const n = squadOf(t.id).length;
      if (!confirm(`Delete ${t.name}${n ? ` and its ${n} players` : ""}? This can't be undone.`)) throw new Error("Cancelled.");
      const { error } = await S.sb.from("teams").delete().eq("id", t.id);
      if (error) throw error;
      if (t.logo_path) await S.sb.storage.from("team-logos").remove([t.logo_path]);
      await removePhotos(S.sb, squadOf(t.id).map((p) => p.photo_path));
      toast(`${t.name} deleted.`);
      return openSeason(S.season.id);
    }
    const email = String(fd.get("contact_email") || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid contact email.");
    const patch = {
      name: String(fd.get("name") || "").trim(),
      contact_email: email,
      contact_name: String(fd.get("contact_name") || "").trim() || null,
      paid_note: String(fd.get("paid_note") || "").trim() || null,
      admin_notes: String(fd.get("admin_notes") || "").trim() || null,
    };
    const { error } = await S.sb.from("teams").update(patch).eq("id", t.id);
    if (error) throw error;
    toast("Team saved.");
    await openSeason(S.season.id);
    if (email !== t.contact_email) {
      const name = patch.name || t.name;
      return () => emailChanged({
        what: `${name}'s contact`,
        oldEmail: t.contact_email, newEmail: email,
        old: {
          subject: `${name}: VFL contact email changed`,
          body: `Hi${first(t.contact_name)},\n\nJust to let you know, the contact email for ${name} in the VFL team portal has changed from ${t.contact_email} to ${email}.\n\nFrom now on, ${email} signs in to manage the team and squad. This address can't sign in to the team any more.\n\nIf you weren't expecting this, reply to this email and we'll sort it out.\n\nThanks!`,
        },
        new: {
          subject: `${name}: you're now the VFL team contact`,
          body: `Hi${first(patch.contact_name)},\n\nYou're now the contact for ${name} in the ${S.season.name} VFX Football League. Manage the team details, logo and squad here:\n\n${portalUrl()}\n\nSign in with ${email}: you'll get a link and a code by email, no password needed.\n\nThanks!`,
        },
      });
    }
  });
}

function editAgentEmail(a) {
  dialog(html`
    <form class="form" novalidate>
      <div class="player-dialog__head"><h2>Change ${a.full_name}'s email</h2><button class="dialog-close" type="button" data-close aria-label="Close">×</button></div>
      <p class="muted">Now: <strong>${a.email}</strong></p>
      <div class="field"><label for="fa-email">New email</label><input id="fa-email" name="email" type="email" required autocomplete="off"></div>
      <p class="form-note">They'll sign in with the new address from now on, and the old one won't reach their profile. Teams that marked them as interested will see the new address.</p>
      <div class="form-status" data-status role="status"></div>
      <div class="btn-row">
        <button class="btn" type="submit">Change email</button>
        <button class="btn btn--ghost" type="button" data-close>Cancel</button>
      </div>
    </form>`, async (fd) => {
    const email = String(fd.get("email") || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid email address.");
    if (email === a.email) throw new Error("That's already their email.");
    const taken = () => new Error(`${email} already has a free-agent profile this season.`);
    if (S.agents.some((x) => x.email === email)) throw taken();
    const { error } = await S.sb.from("free_agents").update({ email }).eq("id", a.id);
    if (error) throw /free_agents_one_per_season/.test(`${error.message} ${error.details || ""}`) ? taken() : error;
    toast(`${a.full_name}'s email changed.`);
    await openSeason(S.season.id);
    const url = `${portalUrl()}?view=agent`;
    return () => emailChanged({
      what: `${a.full_name}'s free-agent profile`,
      oldEmail: a.email, newEmail: email,
      old: {
        subject: "Your VFL free-agent profile has a new email",
        body: `Hi${first(a.full_name)},\n\nJust to let you know, your ${S.season.name} VFL free-agent profile has moved from ${a.email} to ${email}.\n\nFrom now on, sign in with ${email} to see your profile and any offers:\n\n${url}\n\nTeams that have marked you as interested will see the new address. This address can't sign in to your profile any more.\n\nIf you didn't ask for this, reply to this email and we'll sort it out.\n\nThanks!`,
      },
      new: {
        subject: "Your VFL free-agent profile",
        body: `Hi${first(a.full_name)},\n\nYour ${S.season.name} VFL free-agent profile is now under this address. Sign in here to see it and any offers:\n\n${url}\n\nSign in with ${email}: you'll get a link and a code by email, no password needed.\n\nThanks!`,
      },
    });
  });
}

const first = (name) => (name ? " " + String(name).trim().split(/\s+/)[0] : "");
const mailtoHref = (to, m) => `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`;

// After an email change: the system sends nothing, so give the organiser a
// message for the old address (and one for the new), like a team invite.
function emailChanged(c) {
  const block = (label, to, m, key) => html`
    <div class="email-change__msg" data-email-msg="${key}">
      <p class="mono dim email-change__to">${label}: ${to}</p>
      <pre class="invite-msg">${m.body}</pre>
      <div class="btn-row">
        <a class="btn btn--sm" href="${mailtoHref(to, m)}" data-mailto>Open in my email app</a>
        <button class="btn btn--ghost btn--sm" type="button" data-copy="${m.body}">Copy message</button>
      </div>
    </div>`;
  dialog(html`
    <form class="form email-change">
      <div class="player-dialog__head"><h2>Email changed</h2><button class="dialog-close" type="button" data-close aria-label="Close">×</button></div>
      <p><span class="pill pill--ok">Saved</span> ${c.what} is now <strong>${c.newEmail}</strong>.
        <strong>No email has been sent.</strong> Let the old address know (and the new one, if they don't already):</p>
      ${raw(block("To the old address", c.oldEmail, c.old, "old"))}
      ${raw(block("To the new address", c.newEmail, c.new, "new"))}
      <div class="form-status" data-status role="status"></div>
      <div class="btn-row"><button class="btn btn--ghost" type="submit">Done</button></div>
    </form>`, async () => {});
}

function markPaid(t, input) {
  dialog(html`
    <form class="form">
      <div class="player-dialog__head"><h2>Mark ${t.name} as paid</h2><button class="dialog-close" type="button" data-close aria-label="Close">×</button></div>
      <div class="field"><label for="m-note">Note <span class="opt">optional</span></label><input id="m-note" name="paid_note" maxlength="200" value="${t.paid_note || ""}" placeholder="e.g. Bank transfer 3 Dec"></div>
      <div class="form-status" data-status role="status"></div>
      <div class="btn-row"><button class="btn" type="submit">Mark as paid</button><button class="btn btn--ghost" type="button" data-close>Cancel</button></div>
    </form>`, async (fd) => {
    const { error } = await S.sb.from("teams").update({ paid: true, paid_note: String(fd.get("paid_note") || "").trim() || null }).eq("id", t.id);
    if (error) throw error;
    toast(`${t.name} marked as paid.`);
    await openSeason(S.season.id);
  });
  // closing without confirming leaves it unticked
  root.querySelector("[data-dialog]").addEventListener("close", () => { if (!t.paid) input.checked = false; }, { once: true });
}

// ---------------------------------------------------------------- csv
// Squad players grouped by department (list order, then "Not given"), supervisors first, teammates together.
function byDepartment() {
  const team = (p) => S.teams.find((t) => t.id === p.team_id)?.name || "";
  const groups = [...DEPARTMENTS, { value: null, label: "Not given" }].map((d) => ({
    ...d,
    players: S.players.filter((p) => (p.department || null) === d.value)
      .sort((a, b) => b.is_supervisor - a.is_supervisor || team(a).localeCompare(team(b)) || a.full_name.localeCompare(b.full_name)),
  }));
  return { team, groups: groups.filter((g) => g.players.length) };
}

function departmentGroups() {
  const { team, groups } = byDepartment();
  return groups.map((g) => html`
    <details class="dept">
      <summary><span class="dept__name">${g.label}</span><span class="dept__count">${g.players.length} player${g.players.length === 1 ? "" : "s"}</span></summary>
      <div class="table-scroll">
        <table class="fa-phases__table">
          <thead><tr><th scope="col">Team</th><th scope="col">Player</th><th scope="col"><span class="visually-hidden">Supervisor</span></th><th scope="col">Position</th><th scope="col">Nationality</th></tr></thead>
          <tbody>
            ${g.players.map((p) => raw(html`<tr>
              <td>${team(p)}</td>
              <td>${p.full_name}${p.is_captain ? raw(` <span class="pill pill--accent" title="Captain">C</span>`) : ""}${p.joined_as ? raw(html` <span class="pill pill--loan">${p.joined_as === "loan" ? "Loan" : "Free agent"}</span>`) : ""}</td>
              <td>${p.is_supervisor ? raw(`<span class="pill pill--accent" title="Supervisor">S</span>`) : ""}</td>
              <td>${positionLabel(p.position)}</td>
              <td>${raw(flagImg(p.nationality))}${countryName(p.nationality)}</td>
            </tr>`))}
          </tbody>
        </table>
      </div>
    </details>`).join("");
}

function exportDepartments() {
  const { team, groups } = byDepartment();
  const cols = [
    { label: "Season", get: () => S.season.id },
    { label: "Department", get: (p) => p._dept },
    { label: "Team", get: team },
    { label: "Player", get: "full_name" },
    { label: "Supervisor", get: (p) => (p.is_supervisor ? "Yes" : "") },
    { label: "Position", get: (p) => positionLabel(p.position) },
    { label: "Nationality", get: (p) => countryName(p.nationality) },
    { label: "Captain", get: (p) => (p.is_captain ? "Yes" : "") },
    { label: "Joined as", get: (p) => (p.joined_as === "loan" ? `Loan from ${p.loan_from || "another team"}` : p.joined_as === "free_agent" ? "Free agent" : "") },
  ];
  const rows = groups.flatMap((g) => g.players.map((p) => ({ ...p, _dept: g.label })));
  download(`vfl-${S.season.id}-players-by-department.csv`, toCsv(cols, rows));
  toast(`Exported ${rows.length} players.`);
}

function exportPlayers() {
  const names = photoFileNames();
  const byId = Object.fromEntries(S.teams.map((t) => [t.id, t]));
  const rows = [...S.players].sort((a, b) =>
    byId[a.team_id].name.localeCompare(byId[b.team_id].name) ||
    (b.is_captain - a.is_captain) ||
    ((a.shirt_number ?? 999) - (b.shirt_number ?? 999)) ||
    a.full_name.localeCompare(b.full_name));
  const cols = [
    { label: "Season", get: () => S.season.id },
    { label: "Team", get: (p) => byId[p.team_id].name },
    { label: "Team short name", get: (p) => byId[p.team_id].short_name || "" },
    { label: "Player", get: "full_name" },
    { label: "Date of birth", get: "date_of_birth" },
    { label: "Shirt number", get: (p) => p.shirt_number ?? "" },
    { label: "Position", get: (p) => positionLabel(p.position) },
    { label: "Nationality", get: (p) => countryName(p.nationality) },
    { label: "Nationality code", get: "nationality" },
    { label: "Height (cm)", get: (p) => p.height_cm ?? "" },
    { label: "Captain", get: (p) => (p.is_captain ? "Yes" : "") },
    { label: "Preferred foot", get: (p) => footLabel(p.preferred_foot) },
    { label: "Department", get: (p) => departmentLabel(p.department) },
    { label: "Supervisor", get: (p) => (p.is_supervisor ? "Yes" : "") },
    { label: "Photo file", get: (p) => names[p.id] || "" },
    { label: "Joined as", get: (p) => (p.joined_as === "loan" ? `Loan from ${p.loan_from || "another team"}` : p.joined_as === "free_agent" ? "Free agent" : "") },
    { label: "On Sofascore", get: (p) => (p.on_sofascore ? "Yes" : "") },
    { label: "Added to Sofascore", get: (p) => (p.on_sofascore && p.sofascore_at ? p.sofascore_at.slice(0, 10) : "") },
  ];
  download(`vfl-${S.season.id}-players.csv`, toCsv(cols, rows));
  toast(`Exported ${rows.length} players.`);
}

function exportTeams() {
  const cols = [
    { label: "Season", get: () => S.season.id },
    { label: "Team", get: "name" },
    { label: "Short name", get: (t) => t.short_name || "" },
    { label: "Studio", get: (t) => t.studio || "" },
    { label: "Primary kit", get: (t) => kitLabel(t.kit_primary) },
    { label: "Primary kit hex", get: (t) => (t.kit_primary || []).join(" ") },
    { label: "Secondary kit", get: (t) => kitLabel(t.kit_secondary) },
    { label: "Secondary kit hex", get: (t) => (t.kit_secondary || []).join(" ") },
    { label: "Contact name", get: (t) => t.contact_name || "" },
    { label: "Contact email", get: "contact_email" },
    { label: "Paid", get: (t) => (t.paid ? "Yes" : "No") },
    { label: "Paid on", get: (t) => (t.paid_at ? t.paid_at.slice(0, 10) : "") },
    { label: "Payment note", get: (t) => t.paid_note || "" },
    { label: "Players", get: (t) => squadOf(t.id).length },
    { label: "Captain", get: (t) => squadOf(t.id).find((p) => p.is_captain)?.full_name || "" },
    { label: "Signed off", get: (t) => (t.signed_off_at ? t.signed_off_at.slice(0, 10) : "") },
    { label: "Signed off by", get: (t) => t.signed_off_by || "" },
    { label: "Logo URL", get: (t) => logoUrl(S.sb, t.logo_path) },
    { label: "Team notes", get: (t) => t.team_notes || "" },
  ];
  download(`vfl-${S.season.id}-teams.csv`, toCsv(cols, S.teams));
  toast(`Exported ${S.teams.length} teams.`);
}

// ---------------------------------------------------------------- photos zip
async function downloadPhotos(btn) {
  const names = photoFileNames();
  const withPhoto = S.players.filter((p) => p.photo_path);
  if (!withPhoto.length) return;
  btn.disabled = true;
  const label = btn.textContent;
  try {
    btn.textContent = "Preparing…";
    const urls = await photoUrls(S.sb, withPhoto.map((p) => p.photo_path));
    const files = [];
    let missing = 0, done = 0;
    // a few at a time: quick, without hammering the server
    const queue = [...withPhoto];
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const p = queue.shift();
        const url = urls[p.photo_path];
        try {
          if (!url) throw new Error("no link");
          const res = await fetch(url);
          if (!res.ok) throw new Error(String(res.status));
          files.push({ name: names[p.id], data: new Uint8Array(await res.arrayBuffer()) });
        } catch { missing++; }
        btn.textContent = `Downloading ${++done}/${withPhoto.length}…`;
      }
    }));
    files.sort((a, b) => a.name.localeCompare(b.name));
    const zip = makeZip(files);
    download(`vfl-${S.season.id}-player-photos.zip`, zip, "application/zip");
    toast(`${files.length} photos, ${fmtBytes(zip.size)}.${missing ? ` ${missing} couldn't be fetched.` : ""}`, missing ? "err" : "ok");
  } catch (err) {
    toast(friendly(err), "err");
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

// Redraw just the viewer list, keeping it open.
function redrawViewers() {
  const el = root.querySelector("#board-viewers");
  if (!el) return;
  el.outerHTML = viewersPanel();
  root.querySelector("#board-viewers").open = true;
}

// ---------------------------------------------------------------- events
function wire() {
  root.onclick = async (e) => {
    const t = e.target;
    if (t.closest("[data-signout]")) return signOut(S.sb);
    const zipBtn = t.closest("[data-photos-zip]");
    if (zipBtn) return downloadPhotos(zipBtn);
    const exp = t.closest("[data-export]");
    if (exp) return exp.dataset.export === "players" ? exportPlayers() : exp.dataset.export === "agents" ? exportAgents() : exp.dataset.export === "departments" ? exportDepartments() : exportTeams();
    const deptToggle = t.closest("[data-dept-toggle]");
    if (deptToggle) {
      // any closed: open them all; all open: close them all
      const folds = [...root.querySelectorAll("#board-departments details.dept")];
      const expand = folds.some((d) => !d.open);
      folds.forEach((d) => (d.open = expand));
      deptToggle.textContent = expand ? "Collapse all" : "Expand all";
      return;
    }
    const view = t.closest("[data-view-team]");
    if (view) return viewTeam(S.teams.find((x) => x.id === view.dataset.viewTeam));
    // Everything below changes data: never for viewers (the database refuses anyway).
    if (S.ro) return;
    const vrm = t.closest("[data-viewer-remove]");
    if (vrm) {
      const email = vrm.dataset.viewerRemove;
      if (!confirm(`Remove read-only access for ${email}?`)) return;
      const { error } = await S.sb.from("vfl_viewers").delete().eq("email", email);
      if (error) return toast(friendly(error), "err");
      S.viewers = S.viewers.filter((v) => v.email !== email);
      toast(`${email} no longer has access.`);
      return redrawViewers();
    }
    const ph = t.closest("[data-fa-phase]");
    if (ph) {
      const s = S.season;
      const to = ph.dataset.faPhase;
      if (to === s.fa_phase) return;
      const p = phaseInfo(to, s.fa_squad_target, s.fa_phase2_cap);
      if (!confirm(`Move the ${s.name} free-agent pool to "${p.label}"?

${p.hint}`)) return;
      const { error } = await S.sb.from("seasons").update({ fa_phase: to }).eq("id", s.id);
      if (error) return toast(friendly(error), "err");
      s.fa_phase = to;
      toast(`The pool is now: ${p.label}.`);
      return openSeason(s.id);
    }
    const rel = t.closest("[data-agent-release]");
    if (rel) {
      const a = S.agents.find((x) => x.id === rel.dataset.agentRelease);
      if (!confirm(`Undo ${a.full_name}'s move to ${teamName(a.signed_team_id)} and put them back in the pool?`)) return;
      const { error } = await S.sb.from("free_agents").update({ status: "available" }).eq("id", a.id);
      if (error) return toast(friendly(error), "err");
      toast(`${a.full_name} is back in the pool.`);
      return openSeason(S.season.id);
    }
    const rm = t.closest("[data-agent-remove]");
    if (rm) {
      const a = S.agents.find((x) => x.id === rm.dataset.agentRemove);
      if (!confirm(`Remove ${a.full_name}'s free-agent profile? Use this for spam or if they ask. It can't be undone.`)) return;
      if (a.photo_path) await removePhotos(S.sb, [a.photo_path]).catch(() => {});
      const { error } = await S.sb.from("free_agents").delete().eq("id", a.id);
      if (error) return toast(friendly(error), "err");
      toast(`${a.full_name}'s profile removed.`);
      return openSeason(S.season.id);
    }
    const fae = t.closest("[data-agent-email]");
    if (fae) return editAgentEmail(S.agents.find((x) => x.id === fae.dataset.agentEmail));
    const ed = t.closest("[data-edit-team]");
    if (ed) return editTeam(S.teams.find((x) => x.id === ed.dataset.editTeam));
    if (t.closest("[data-copy]")) {
      try { await navigator.clipboard.writeText(t.closest("[data-copy]").dataset.copy); toast("Copied."); }
      catch { toast("Couldn't copy — select the text and copy it manually.", "err"); }
      return;
    }
    if (t.closest("[data-lock]")) {
      const s = S.season;
      const msg = s.locked
        ? `Unlock ${s.name}? Captains will be able to edit their squads again.`
        : `Lock ${s.name}? Captains will no longer be able to change their team or squad. Do this before you export for Sofascore.`;
      if (!confirm(msg)) return;
      const { error } = await S.sb.from("seasons").update({ locked: !s.locked }).eq("id", s.id);
      if (error) return toast(friendly(error), "err");
      s.locked = !s.locked;
      toast(s.locked ? "Squads locked." : "Squads unlocked.");
      return render();
    }
    if (t.closest("[data-make-current]")) {
      const old = S.seasons.find((x) => x.is_current);
      if (old) { const { error } = await S.sb.from("seasons").update({ is_current: false }).eq("id", old.id); if (error) return toast(friendly(error), "err"); }
      const { error } = await S.sb.from("seasons").update({ is_current: true }).eq("id", S.season.id);
      if (error) return toast(friendly(error), "err");
      toast(`${S.season.name} is now the current season.`);
      return load(S.sb, S.user, S.season.id);
    }
  };

  root.onchange = async (e) => {
    if (e.target.matches("[data-season]")) return openSeason(e.target.value);
    if (S.ro) return;
    if (e.target.matches("[data-paid]")) {
      const team = S.teams.find((x) => x.id === e.target.dataset.paid);
      if (e.target.checked) return markPaid(team, e.target);
      if (!confirm(`Mark ${team.name} as unpaid?`)) { e.target.checked = true; return; }
      const { error } = await S.sb.from("teams").update({ paid: false }).eq("id", team.id);
      if (error) { e.target.checked = true; return toast(friendly(error), "err"); }
      toast(`${team.name} marked as unpaid.`);
      await openSeason(S.season.id);
    }
  };

  root.onsubmit = async (e) => {
    const form = e.target;
    const kind = form.dataset.form;
    if (!kind) return;
    e.preventDefault();
    if (S.ro) return;
    const fd = new FormData(form);
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true;
    try {
      if (kind === "fa-numbers") {
        const target = Number(fd.get("target")), cap = Number(fd.get("cap"));
        if (!Number.isInteger(target) || target < 1 || target > 40) throw new Error("The Phase 1 squad size must be a whole number from 1 to 40.");
        if (!Number.isInteger(cap) || cap < 0 || cap > 20) throw new Error("The Phase 2 cap must be a whole number from 0 to 20.");
        const { error } = await S.sb.from("seasons").update({ fa_squad_target: target, fa_phase2_cap: cap }).eq("id", S.season.id);
        if (error) throw error;
        Object.assign(S.season, { fa_squad_target: target, fa_phase2_cap: cap });
        toast("Pool numbers saved.");
        return await openSeason(S.season.id);
      }
      if (kind === "invite") {
        const name = String(fd.get("name") || "").trim();
        const email = String(fd.get("email") || "").trim().toLowerCase();
        const contact = String(fd.get("contact_name") || "").trim() || null;
        if (name.length < 2) throw new Error("Enter a team name.");
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid email address.");
        const { error } = await S.sb.from("teams").insert({ season_id: S.season.id, name, contact_email: email, contact_name: contact });
        if (error) throw error;
        const msg = `Hi${contact ? " " + contact.split(" ")[0] : ""},\n\n${name} is invited to the ${S.season.name} VFX Football League. Register your team details, logo and squad here:\n\n${portalUrl()}\n\nSign in with ${email} — you'll get a link and a code by email, no password needed.\n\nThanks!`;
        await openSeason(S.season.id);
        const subject = `${name}: register for the ${S.season.name} VFL`;
        const mailto = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(msg)}`;
        const out = root.querySelector("[data-invite-result]");
        out.innerHTML = html`
          <div class="invite-result">
            <p><span class="pill pill--ok">Added</span> <strong>No email has been sent yet.</strong> Send ${email} this message so they know to sign in:</p>
            <pre class="invite-msg">${msg}</pre>
            <div class="btn-row">
              <a class="btn btn--sm" href="${mailto}" data-mailto>Open in my email app</a>
              <button class="btn btn--ghost btn--sm" type="button" data-copy="${msg}">Copy message</button>
            </div>
          </div>`;
        out.scrollIntoView({ block: "nearest" });
        return;
      }
      if (kind === "viewer") {
        const email = String(fd.get("email") || "").trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid email address.");
        if (email === S.email) throw new Error("That's you: you already have full access.");
        if (S.viewers.some((v) => v.email === email)) throw new Error(`${email} already has read-only access.`);
        const { data, error } = await S.sb.from("vfl_viewers").insert({ email }).select("email, created_at");
        if (error) throw error;
        S.viewers = [...S.viewers, ...(data || [{ email, created_at: new Date().toISOString() }])]
          .sort((a, b) => a.email.localeCompare(b.email));
        toast(`${email} can now see the board (read-only). Let them know.`);
        return redrawViewers();
      }
      if (kind === "season") {
        const id = String(fd.get("id") || "").trim();
        const name = String(fd.get("name") || "").trim();
        if (!/^[A-Za-z0-9_-]{1,20}$/.test(id)) throw new Error("Season id: letters, numbers, - or _ only.");
        if (!name) throw new Error("Give the season a name.");
        const makeCurrent = fd.get("current") === "on";
        if (makeCurrent) {
          const old = (S.seasons || []).find((x) => x.is_current);
          if (old) { const { error } = await S.sb.from("seasons").update({ is_current: false }).eq("id", old.id); if (error) throw error; }
        }
        const { error } = await S.sb.from("seasons").insert({ id, name, is_current: makeCurrent });
        if (error) throw error;
        toast(`${name} created.`);
        return load(S.sb, S.user, id);
      }
      if (kind === "purge") {
        if (String(fd.get("confirm") || "").trim() !== S.season.id) throw new Error(`Type ${S.season.id} exactly to confirm.`);
        // Files first, through the Storage API (deleting rows in SQL would
        // leave the files behind), then the player records.
        await removePhotos(S.sb, [...S.players.map((p) => p.photo_path), ...S.agents.map((a) => a.photo_path)]);
        const { data, error } = await S.sb.rpc("purge_season_players", { p_season: S.season.id });
        if (error) throw error;
        toast(`Deleted ${data} players${S.agents.length ? ` and ${S.agents.length} free agents` : ""} from ${S.season.name}.`);
        return openSeason(S.season.id);
      }
    } catch (err) {
      toast(friendly(err), "err");
    } finally {
      const b = form.isConnected && form.querySelector("[type=submit]");
      if (b) b.disabled = false;
    }
  };
}
