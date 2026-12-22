/**
 * Team meetings on the Dashboard (Em, 2026-12-02). Replaces the single Team note.
 * - Topics for the next meeting: anyone adds one as soon as they think of it.
 * - Set a meeting: waiting topics become its agenda. Tick each one discussed.
 * - Minutes: typed after the meeting; saving marks the meeting Held and moves
 *   topics not discussed back to the next meeting.
 * - Tasks agreed: who, department, deadline, done tick. Open ones stay on the Dashboard.
 */
import type { D1Database } from "@cloudflare/workers-types";
import { randomUUID } from "node:crypto";
import { AdminError, type AdminUser } from "./security";
import { esc } from "./ui";
import { philippineToday } from "./finance-dates";

export const MEETING_DEPARTMENTS = [
  "Sales",
  "Operations",
  "Finance",
  "Marketing",
  "China / Ni Hao",
  "Customer Service",
  "Admin",
] as const;

type Meeting = {
  id: string;
  meeting_date: string;
  meeting_time: string;
  place: string;
  attendees: string;
  status: "Set" | "Held";
  minutes: string;
  minutes_by: string | null;
  updated_at: string;
};
type Topic = {
  id: string;
  meeting_id: string | null;
  topic: string;
  description: string;
  department: string;
  discussed: number;
  added_by: string | null;
};
type Task = {
  id: string;
  task: string;
  purpose: string;
  department: string;
  owner_name: string;
  deadline: string | null;
  priority: "Normal" | "High";
  done_at: string | null;
};

const MEETING_COLS = `m.id,m.meeting_date,m.meeting_time,m.place,m.attendees,m.status,m.minutes,m.updated_at,
  COALESCE(u.name,u.email) AS minutes_by`;

export async function readMeetings(db: D1Database) {
  const [next, last, held, topics, openTasks, doneTasks, people] = await Promise.all([
    db.prepare(`SELECT ${MEETING_COLS} FROM meetings m LEFT JOIN admin_users u ON u.id=m.minutes_by_admin_user_id
      WHERE m.status='Set' ORDER BY m.meeting_date,m.meeting_time,m.created_at LIMIT 1`).first<Meeting>(),
    db.prepare(`SELECT ${MEETING_COLS} FROM meetings m LEFT JOIN admin_users u ON u.id=m.minutes_by_admin_user_id
      WHERE m.status='Held' ORDER BY m.meeting_date DESC,m.meeting_time DESC,m.updated_at DESC LIMIT 1`).first<Meeting>(),
    db.prepare(`SELECT ${MEETING_COLS} FROM meetings m LEFT JOIN admin_users u ON u.id=m.minutes_by_admin_user_id
      WHERE m.status='Held' ORDER BY m.meeting_date DESC,m.meeting_time DESC,m.updated_at DESC LIMIT 12`).all<Meeting>(),
    db.prepare(`SELECT t.id,t.meeting_id,t.topic,t.description,t.department,t.discussed,COALESCE(u.name,u.email) AS added_by
      FROM meeting_topics t LEFT JOIN admin_users u ON u.id=t.added_by_admin_user_id
      ORDER BY t.created_at,t.id`).all<Topic>(),
    db.prepare(`SELECT id,task,purpose,department,owner_name,deadline,priority,done_at FROM meeting_tasks
      WHERE done_at IS NULL ORDER BY deadline IS NULL,deadline,created_at`).all<Task>(),
    db.prepare(`SELECT id,task,purpose,department,owner_name,deadline,priority,done_at FROM meeting_tasks
      WHERE done_at IS NOT NULL ORDER BY done_at DESC LIMIT 5`).all<Task>(),
    db.prepare(`SELECT name FROM admin_users WHERE role IN ('owner','admin','staff') ORDER BY name`).all<{ name: string }>(),
  ]);
  return {
    next,
    last,
    held: held.results,
    topics: topics.results,
    openTasks: openTasks.results,
    doneTasks: doneTasks.results,
    people: [...new Set(people.results.map((p) => p.name.trim()).filter(Boolean))],
  };
}

const longDate = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-PH", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
};
const time12 = (t: string) => {
  const m = /^(\d{2}):(\d{2})$/.exec(t);
  if (!m) return t;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
};
const meetingTitle = (m: Meeting) =>
  `${longDate(m.meeting_date)}${m.meeting_time ? ` · ${time12(m.meeting_time)}` : ""}`;

const deptTag = (d: string) => (d ? `<span class="mt-dept">${esc(d)}</span>` : "");
const deptOptions = (selected = "") =>
  `<option value="">—</option>${MEETING_DEPARTMENTS.map((d) => `<option${d === selected ? " selected" : ""}>${esc(d)}</option>`).join("")}`;

function hiddenFields(csrf: string, action: string, extra: Record<string, string> = {}) {
  return `<input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="action" value="${esc(action)}">${Object.entries(
    extra,
  )
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join("")}`;
}

export function meetingsPanel(
  data: Awaited<ReturnType<typeof readMeetings>>,
  csrf: string,
  canWrite: boolean,
  saved = "",
) {
  const today = philippineToday();
  const { next, last, held, topics, openTasks, doneTasks, people } = data;
  const agenda = topics.filter((t) => (next ? t.meeting_id === next.id : t.meeting_id === null));
  const waiting = next ? topics.filter((t) => t.meeting_id === null) : [];
  const lastAgenda = last ? topics.filter((t) => t.meeting_id === last.id) : [];

  const topicItem = (t: Topic, i: number, editable: boolean) => `
    <li class="mt-topic">
      <span class="mt-num">${i + 1}.</span>
      <div class="mt-topic-body">
        <div class="mt-topic-head"><strong>${esc(t.topic)}</strong>${deptTag(t.department)}${t.discussed ? '<span class="mt-done">✓ discussed</span>' : ""}</div>
        ${t.description ? `<p class="mt-desc">${esc(t.description)}</p>` : ""}
        <p class="mt-by">added by ${esc(t.added_by || "—")}</p>
      </div>
      ${
        editable && canWrite
          ? `<div class="mt-topic-actions">
              ${next ? `<form method="post" action="/admin/dashboard">${hiddenFields(csrf, "meeting_topic_discussed", { id: t.id })}<button class="mt-small${t.discussed ? " mt-ghost" : ""}">${t.discussed ? "Undo" : "✓ Discussed"}</button></form>` : ""}
              <form method="post" action="/admin/dashboard">${hiddenFields(csrf, "meeting_topic_remove", { id: t.id })}<button class="mt-small mt-ghost" title="Remove topic">Remove</button></form>
            </div>`
          : ""
      }
    </li>`;

  const addTopicForm = canWrite
    ? `<details class="mt-add mt-inline">
        <summary class="button mt-ghost">+ Add topic</summary>
        <form method="post" action="/admin/dashboard" class="mt-form mt-topic-form">
          ${hiddenFields(csrf, "meeting_topic_add")}
          <label>Topic<input name="topic" maxlength="160" required placeholder="e.g. Unpaid invoices: follow-up plan"></label>
          <label>Description<input name="description" maxlength="4000" placeholder="What needs to be decided or reported"></label>
          <label>Department<select name="department">${deptOptions()}</select></label>
          <div class="mt-form-actions"><button>Add topic</button></div>
        </form>
      </details>`
    : "";

  const setMeetingForm = canWrite && !next
    ? `<details class="mt-add mt-inline">
        <summary class="button">+ Set a meeting</summary>
        <form method="post" action="/admin/dashboard" class="mt-form">
          ${hiddenFields(csrf, "meeting_set")}
          <label>Date<input type="date" name="meeting_date" required value="${esc(today)}"></label>
          <label>Time<input type="time" name="meeting_time"></label>
          <label>Place<input name="place" maxlength="120" placeholder="e.g. Google Meet / Malabon"></label>
          <label>With<input name="attendees" maxlength="200" placeholder="e.g. ${esc(people.slice(0, 3).join(", ") || "Em, partner")}"></label>
          <div class="mt-form-actions"><button>Set meeting</button></div>
        </form>
      </details>`
    : "";

  const pastNotesForm = canWrite
    ? `<details class="mt-add mt-inline">
        <summary class="button mt-ghost">Notes of a past meeting</summary>
        <form method="post" action="/admin/dashboard" class="mt-form">
          ${hiddenFields(csrf, "meeting_past")}
          <label>Date<input type="date" name="meeting_date" required max="${esc(today)}" value="${esc(today)}"></label>
          <label>Time<input type="time" name="meeting_time"></label>
          <label>Place<input name="place" maxlength="120"></label>
          <label>With<input name="attendees" maxlength="200"></label>
          <label class="mt-wide">Minutes<textarea name="minutes" maxlength="8000" required placeholder="What was discussed and decided"></textarea></label>
          <div class="mt-form-actions"><button>Save notes</button></div>
        </form>
      </details>`
    : "";

  const nextHeader = next
    ? `<div class="mt-next-head">
        <div>
          <h3>Next meeting · ${esc(meetingTitle(next))}</h3>
          <p class="muted"><span class="mt-status">Set</span>${next.place ? ` · ${esc(next.place)}` : ""}${next.attendees ? ` · With ${esc(next.attendees)}` : ""}</p>
        </div>
        ${
          canWrite
            ? `<form method="post" action="/admin/dashboard">${hiddenFields(csrf, "meeting_cancel", { id: next.id })}<button class="mt-small mt-ghost" title="Topics go back to the waiting list">Cancel meeting</button></form>`
            : ""
        }
      </div>`
    : `<div class="mt-next-head"><div><h3>Topics for the next meeting</h3><p class="muted">Add anything to discuss as soon as you think of it. No meeting set yet. Set one and these become its agenda.</p></div></div>`;

  const minutesForm = next && canWrite
    ? `<details class="mt-add">
        <summary>Write minutes &amp; mark held</summary>
        <form method="post" action="/admin/dashboard" class="mt-form">
          ${hiddenFields(csrf, "meeting_minutes", { id: next.id })}
          <label class="mt-wide">Minutes<textarea name="minutes" maxlength="8000" required placeholder="1. What was discussed&#10;2. What was decided">${esc(next.minutes)}</textarea></label>
          <p class="muted mt-wide">Topics not ticked discussed move to the next meeting. Add the tasks agreed below.</p>
          <div class="mt-form-actions"><button>Save minutes</button></div>
        </form>
      </details>`
    : "";

  const isLate = (t: Task) => !!t.deadline && t.deadline < today;
  const taskItem = (t: Task) => `
    <li class="mt-task${t.done_at ? " mt-row-done" : ""}">
      ${
        canWrite
          ? `<form method="post" action="/admin/dashboard">${hiddenFields(csrf, "meeting_task_done", { id: t.id })}<button class="mt-box${t.done_at ? " mt-box-on" : ""}" aria-label="${t.done_at ? "Mark not done" : "Mark done"}" title="${t.done_at ? "Mark not done" : "Mark done"}">${t.done_at ? "✓" : ""}</button></form>`
          : t.done_at ? "<span>✓</span>" : ""
      }
      <div class="mt-task-body">
        <div class="mt-topic-head"><strong>${esc(t.task)}</strong>${t.priority === "High" ? '<span class="mt-high">High</span>' : ""}</div>
        ${t.purpose ? `<p class="mt-desc">${esc(t.purpose)}</p>` : ""}
        <p class="mt-task-meta">${deptTag(t.department)}<span>Who: <b>${esc(t.owner_name || "—")}</b></span><span class="${!t.done_at && isLate(t) ? "mt-late" : ""}">Deadline: ${t.deadline ? `${esc(longDate(t.deadline))}${!t.done_at && isLate(t) ? " · late" : ""}` : "—"}</span></p>
      </div>
      ${
        canWrite
          ? `<form method="post" action="/admin/dashboard">${hiddenFields(csrf, "meeting_task_remove", { id: t.id })}<button class="mt-small mt-ghost" title="Remove task">Remove</button></form>`
          : ""
      }
    </li>`;

  const addTaskForm = canWrite
    ? `<details class="mt-add">
        <summary>+ Add a task</summary>
        <form method="post" action="/admin/dashboard" class="mt-form">
          ${hiddenFields(csrf, "meeting_task_add")}
          <label>Task<input name="task" maxlength="160" required placeholder="e.g. Follow up 4 quiet quotations"></label>
          <label>What it's for<input name="purpose" maxlength="500" placeholder="Why / details"></label>
          <label>Department<select name="department">${deptOptions()}</select></label>
          <label>Who<select name="owner_name"><option value="">—</option>${people.map((p) => `<option>${esc(p)}</option>`).join("")}<option>Everyone</option></select></label>
          <label>Deadline<input type="date" name="deadline"></label>
          <label>Priority<select name="priority"><option>Normal</option><option>High</option></select></label>
          <div class="mt-form-actions"><button>Add task</button></div>
        </form>
      </details>`
    : "";

  const pastList = held.length
    ? `<details class="mt-add">
        <summary>All past meetings (${held.length})</summary>
        <ul class="mt-past">${held
          .map(
            (m) => `<li><details><summary><strong>${esc(meetingTitle(m))}</strong>${m.place ? ` · ${esc(m.place)}` : ""}${m.attendees ? ` · ${esc(m.attendees)}` : ""}</summary><div class="mt-minutes">${esc(m.minutes || "No minutes.")}</div></details></li>`,
          )
          .join("")}</ul>
      </details>`
    : "";

  // One line that says where things stand, so topics and minutes can stay folded (Em's mockup, 2026-12-22).
  // Tasks have their own card beside it, always open (Em, 2026-12-22).
  const late = openTasks.filter(isLate).length;
  const statusLine = [
    next ? `Next meeting: ${meetingTitle(next)}.` : "No meeting set.",
    last ? `Last meeting: ${longDate(last.meeting_date)}.` : "",
    agenda.length ? `${agenda.length} ${agenda.length === 1 ? "topic" : "topics"} ${next ? "on the agenda" : "waiting"}.` : "",
  ].filter(Boolean).join(" ");

  const notices: Record<string, string> = {
    meeting: "Meeting saved.",
    topic: "Topic saved.",
    minutes: "Minutes saved. The meeting is marked held.",
    task: "Task saved.",
  };

  const meetingNotice = saved === "task" ? "" : notices[saved];

  return `
    <div class="mt-pair">
    <section class="dashboard-panel mt-panel" id="meetings">
      <div class="dashboard-panel-header">
        <div>
          <h2>Meetings</h2>
          <p class="muted mt-sub">${esc(statusLine)}</p>
        </div>
      </div>
      ${meetingNotice ? `<p class="notice" role="status">${esc(meetingNotice)}</p>` : ""}
      ${canWrite ? `<div class="mt-head-actions">${setMeetingForm}${addTopicForm}${pastNotesForm}</div>` : ""}

      <details class="mt-all"${meetingNotice ? " open" : ""}>
      <summary><span class="mt-all-show">Show topics and minutes ▾</span><span class="mt-all-hide">Hide topics and minutes ▴</span></summary>

      <div class="mt-block mt-next">
        ${nextHeader}
        ${agenda.length ? `<ol class="mt-topics">${agenda.map((t, i) => topicItem(t, i, true)).join("")}</ol>` : '<p class="muted">No topics yet.</p>'}
        ${waiting.length ? `<p class="muted">Also waiting: ${waiting.map((t) => esc(t.topic)).join(", ")}</p>` : ""}
        ${minutesForm}
      </div>

      ${
        last
          ? `<div class="mt-block">
              <details class="mt-notes">
                <summary><h3>Minutes · ${esc(meetingTitle(last))}</h3><span class="mt-notes-hint">Show notes</span></summary>
                ${lastAgenda.length ? `<p class="muted">Agenda: ${lastAgenda.map((t) => `${esc(t.topic)}${t.discussed ? " ✓" : ""}`).join(" · ")}</p>` : ""}
                <div class="mt-minutes">${esc(last.minutes || "No minutes yet.")}</div>
                <p class="mt-by">${last.minutes_by ? `By ${esc(last.minutes_by)} · ` : ""}${esc(last.updated_at.slice(0, 10))}</p>
              </details>
              ${pastList}
            </div>`
          : ""
      }
      </details>
    </section>

    <section class="dashboard-panel mt-panel" id="meeting-tasks">
      <div class="dashboard-panel-header">
        <h2>Tasks <span class="mt-count">${openTasks.length} open${late ? `, ${late} late` : ""}</span></h2>
      </div>
      ${saved === "task" ? `<p class="notice" role="status">${esc(notices.task)}</p>` : ""}
      ${
        openTasks.length || doneTasks.length
          ? `<ul class="mt-tasks">${openTasks.map(taskItem).join("")}${doneTasks.map(taskItem).join("")}</ul>`
          : '<p class="muted">No tasks yet.</p>'
      }
      ${addTaskForm}
    </section>
    </div>`;
}

export const MEETINGS_CSS = `
  .mt-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start;margin-bottom:16px}
  .mt-pair .mt-form{grid-template-columns:repeat(2,minmax(0,1fr))}
  .mt-sub{margin:2px 0 0;font-size:.94rem}
  .mt-panel .dashboard-panel-header{align-items:flex-start;flex-wrap:wrap}
  .mt-head-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start}
  .mt-all{margin-top:14px}
  .mt-all>summary{cursor:pointer;color:#0753ad;font-weight:700;list-style:none;display:inline-block;padding:6px 0}
  .mt-all>summary::-webkit-details-marker{display:none}
  .mt-all[open] .mt-all-show,.mt-all:not([open]) .mt-all-hide{display:none}
  .mt-block{border-top:1px solid #e3ecf2;padding-top:14px;margin-top:14px}
  .mt-block h3{margin:0 0 6px;font-size:1.12rem}
  .mt-next{border:1px solid #dbe5ec;border-top:4px solid #f26b1d;border-radius:10px;padding:14px 16px}
  .mt-next-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
  .mt-next-head .muted{margin:0 0 8px;font-size:.94rem}
  .mt-status{display:inline-block;background:#e3f5ea;color:#1d6b3a;border-radius:999px;padding:1px 8px;font-weight:700;font-size:.88rem}
  .mt-topics{list-style:none;margin:8px 0;padding:0;display:grid;gap:6px}
  .mt-topic{display:flex;gap:10px;align-items:flex-start;border:1px solid #e3ecf2;border-radius:8px;padding:8px 12px;background:#fff}
  .mt-num{font-weight:700;color:#374151}
  .mt-topic-body{flex:1 1 0;min-width:0}
  .mt-topic-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}
  .mt-dept{display:inline-block;background:#eef4f8;color:#154876;border-radius:4px;padding:1px 7px;font-size:.88rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase}
  .mt-done{color:#1d6b3a;font-size:.9rem;font-weight:600}
  .mt-desc{margin:2px 0 0;font-size:.94rem;white-space:pre-wrap}
  .mt-by{margin:2px 0 0;font-size:.88rem;color:#374151}
  .mt-topic-actions{display:flex;gap:6px;flex:0 0 auto}
  .mt-topic-actions form,.mt-tasks form,.mt-next-head form{margin:0}
  .mt-small{padding:5px 10px;font-size:.9rem;border-radius:6px}
  .mt-ghost{background:#fff!important;color:#0753ad!important;border:1px solid #94b3c7!important}
  .mt-add{margin-top:8px}
  .mt-add>summary{cursor:pointer;color:#0753ad;font-weight:700;list-style:none;display:inline-block}
  .mt-add>summary::-webkit-details-marker{display:none}
  .mt-inline>summary{color:#fff;padding:8px 14px;font-size:1rem}
  .mt-inline>summary.mt-ghost{color:#0753ad}
  .mt-inline[open]{flex:1 1 100%}
  .mt-form{display:grid;gap:10px;margin-top:10px;border:1px solid #dbe5ec;border-radius:10px;padding:12px;background:#fff}
  .mt-form label{font-size:.94rem}
  .mt-form input,.mt-form select,.mt-form textarea{margin-top:4px;padding:8px}
  .mt-wide,.mt-form-actions{grid-column:1/-1}
  .mt-form-actions button{padding:8px 18px}
  .mt-notes>summary{display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer;list-style:none}
  .mt-notes>summary::-webkit-details-marker{display:none}
  .mt-notes>summary h3{margin:0}
  .mt-notes-hint{flex:0 0 auto;font-size:.94rem;font-weight:700;color:#0753ad}
  .mt-notes-hint::after{content:" ▾"}
  .mt-notes[open]>summary{margin-bottom:6px}
  .mt-notes[open] .mt-notes-hint{font-size:0}
  .mt-notes[open] .mt-notes-hint::before{content:"Hide notes";font-size:.94rem}
  .mt-notes[open] .mt-notes-hint::after{content:" ▴";font-size:.94rem}
  .mt-minutes{white-space:pre-wrap;background:#fff;border:1px solid #e3ecf2;border-radius:8px;padding:10px 12px;font-size:1rem}
  .mt-past{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:6px}
  .mt-past summary{cursor:pointer}
  .mt-past .mt-minutes{margin-top:6px}
  .mt-count{display:inline-block;background:#fff4d6;color:#9a5b00;border-radius:999px;padding:1px 9px;font-size:.88rem;margin-left:6px;vertical-align:middle}
  .mt-tasks{list-style:none;margin:0;padding:0}
  .mt-task{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-top:1px solid #e3ecf2}
  .mt-task-body{flex:1 1 0;min-width:0;overflow-wrap:anywhere}
  .mt-task-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;margin:6px 0 0;font-size:.94rem}
  .mt-box{width:22px;height:22px;padding:0;border-radius:5px;background:#fff!important;border:2px solid #94b3c7!important;color:#1d6b3a!important;font-weight:800;line-height:1;font-size:.94rem}
  .mt-box-on{background:#e3f5ea!important;border-color:#1d6b3a!important}
  .mt-row-done{color:#6b7280}
  .mt-row-done strong{text-decoration:line-through}
  .mt-high{display:inline-block;background:#fde8e8;color:#b42318;border-radius:4px;padding:0 6px;font-size:.88rem;font-weight:700}
  .mt-late{color:#b42318;font-weight:700}
  @media(max-width:1100px){.mt-pair{grid-template-columns:minmax(0,1fr)}}
  @media(max-width:760px){
    .mt-pair .mt-form{grid-template-columns:1fr}
    .mt-topic{flex-wrap:wrap}
    .mt-topic-actions{width:100%;justify-content:flex-end}
    .mt-next-head{flex-direction:column}
  }
`;

const clean = (form: URLSearchParams, key: string, max: number, required = false) => {
  const value = (form.get(key) ?? "").trim();
  if (value.length > max) throw new AdminError(`${key.replace(/_/g, " ")} is too long.`);
  if (required && !value) throw new AdminError(`Please fill in ${key.replace(/_/g, " ")}.`);
  return value;
};
const dateField = (form: URLSearchParams, key: string, required: boolean) => {
  const value = (form.get(key) ?? "").trim();
  if (!value && !required) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)))
    throw new AdminError("Enter a valid date.");
  return value;
};
const timeField = (form: URLSearchParams) => {
  const value = (form.get("meeting_time") ?? "").trim();
  if (value && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new AdminError("Enter a valid time.");
  return value;
};
const deptField = (form: URLSearchParams) => {
  const value = (form.get("department") ?? "").trim();
  if (value && !(MEETING_DEPARTMENTS as readonly string[]).includes(value)) throw new AdminError("Pick a department from the list.");
  return value;
};
const idField = (form: URLSearchParams) => {
  const id = form.get("id") ?? "";
  if (!/^[\da-f-]{36}$/i.test(id)) throw new AdminError("Invalid ID.");
  return id;
};

const ALLOWED: Record<string, string[]> = {
  meeting_set: ["meeting_date", "meeting_time", "place", "attendees"],
  meeting_past: ["meeting_date", "meeting_time", "place", "attendees", "minutes"],
  meeting_cancel: ["id"],
  meeting_minutes: ["id", "minutes"],
  meeting_topic_add: ["topic", "description", "department"],
  meeting_topic_discussed: ["id"],
  meeting_topic_remove: ["id"],
  meeting_task_add: ["task", "purpose", "department", "owner_name", "deadline", "priority"],
  meeting_task_done: ["id"],
  meeting_task_remove: ["id"],
};

export const isMeetingAction = (action: string | null) => !!action && action in ALLOWED;

/** Handles one Meetings form post. Returns the ?saved= value for the redirect. */
export async function mutateMeeting(
  db: D1Database,
  form: URLSearchParams,
  user: Pick<AdminUser, "id">,
): Promise<string> {
  const action = form.get("action") ?? "";
  const allowed = new Set(["csrf", "action", ...(ALLOWED[action] ?? [])]);
  for (const key of form.keys()) {
    if (!allowed.has(key) || form.getAll(key).length !== 1) throw new AdminError("Unexpected or repeated form field.");
  }
  const now = new Date().toISOString();

  switch (action) {
    case "meeting_set":
    case "meeting_past": {
      const past = action === "meeting_past";
      const id = randomUUID();
      const date = dateField(form, "meeting_date", true)!;
      const minutes = past ? clean(form, "minutes", 8000, true) : "";
      const stmts = [
        db.prepare(
          `INSERT INTO meetings (id,meeting_date,meeting_time,place,attendees,status,minutes,created_by_admin_user_id,minutes_by_admin_user_id,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        ).bind(id, date, timeField(form), clean(form, "place", 120), clean(form, "attendees", 200), past ? "Held" : "Set", minutes, user.id, past ? user.id : null, now, now),
      ];
      // A newly set meeting takes every waiting topic as its agenda.
      if (!past) {
        const existing = await db.prepare("SELECT 1 FROM meetings WHERE status='Set' LIMIT 1").first();
        if (existing) throw new AdminError("A meeting is already set. Write its minutes or cancel it first.");
        stmts.push(db.prepare("UPDATE meeting_topics SET meeting_id=? WHERE meeting_id IS NULL").bind(id));
      }
      await db.batch(stmts);
      return past ? "minutes" : "meeting";
    }
    case "meeting_cancel": {
      const id = idField(form);
      await db.batch([
        db.prepare("UPDATE meeting_topics SET meeting_id=NULL,discussed=0 WHERE meeting_id=?").bind(id),
        db.prepare("DELETE FROM meetings WHERE id=? AND status='Set'").bind(id),
      ]);
      return "meeting";
    }
    case "meeting_minutes": {
      const id = idField(form);
      const minutes = clean(form, "minutes", 8000, true);
      const res = await db.batch([
        db.prepare("UPDATE meetings SET minutes=?,status='Held',minutes_by_admin_user_id=?,updated_at=? WHERE id=?").bind(minutes, user.id, now, id),
        // Topics not discussed wait for the next meeting.
        db.prepare("UPDATE meeting_topics SET meeting_id=NULL WHERE meeting_id=? AND discussed=0").bind(id),
      ]);
      if (!res[0].meta.changes) throw new AdminError("Meeting not found.", 404);
      return "minutes";
    }
    case "meeting_topic_add": {
      const next = await db.prepare("SELECT id FROM meetings WHERE status='Set' ORDER BY meeting_date,meeting_time,created_at LIMIT 1").first<{ id: string }>();
      await db.prepare(
        `INSERT INTO meeting_topics (id,meeting_id,topic,description,department,discussed,added_by_admin_user_id,created_at) VALUES (?,?,?,?,?,0,?,?)`,
      ).bind(randomUUID(), next?.id ?? null, clean(form, "topic", 160, true), clean(form, "description", 4000), deptField(form), user.id, now).run();
      return "topic";
    }
    case "meeting_topic_discussed":
      await db.prepare("UPDATE meeting_topics SET discussed=1-discussed WHERE id=?").bind(idField(form)).run();
      return "topic";
    case "meeting_topic_remove":
      await db.prepare("DELETE FROM meeting_topics WHERE id=?").bind(idField(form)).run();
      return "topic";
    case "meeting_task_add": {
      const priority = form.get("priority") === "High" ? "High" : "Normal";
      const latest = await db.prepare(
        "SELECT id FROM meetings ORDER BY status='Held' DESC,meeting_date DESC,updated_at DESC LIMIT 1",
      ).first<{ id: string }>();
      await db.prepare(
        `INSERT INTO meeting_tasks (id,meeting_id,task,purpose,department,owner_name,deadline,priority,created_by_admin_user_id,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ).bind(randomUUID(), latest?.id ?? null, clean(form, "task", 160, true), clean(form, "purpose", 500), deptField(form), clean(form, "owner_name", 80), dateField(form, "deadline", false), priority, user.id, now).run();
      return "task";
    }
    case "meeting_task_done":
      await db.prepare(
        `UPDATE meeting_tasks SET done_at=CASE WHEN done_at IS NULL THEN ? ELSE NULL END,
         done_by_admin_user_id=CASE WHEN done_at IS NULL THEN ? ELSE NULL END WHERE id=?`,
      ).bind(now, user.id, idField(form)).run();
      return "task";
    case "meeting_task_remove":
      await db.prepare("DELETE FROM meeting_tasks WHERE id=?").bind(idField(form)).run();
      return "task";
    default:
      throw new AdminError("Unknown meeting action.");
  }
}
