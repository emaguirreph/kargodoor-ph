/** Compact list pages (Invoices & Payments, Expenses): small cards, one filter row, one line per record (Em, 2026-12-22). */
export const compactListCss = `<style>
.compact-list{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.compact-list>*{margin:0!important}
.compact-list>section{padding:12px 16px;animation:none}
.compact-list h2{font-size:1.15rem!important;margin:0}
.compact-list section>p{margin:6px 0 0}
.compact-list .actions{gap:8px;margin:0;align-items:center}
.compact-list section>.table{margin-top:8px}
.compact-list section>.table:first-child{margin-top:0}
.compact-list .table+.actions{margin-top:10px}
.compact-list .actions>a,.compact-list .button,.compact-list .search>button,.compact-list .actions>button{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:7px 16px;font-size:1rem}
.compact-list .actions>a:not(.button){background:#fff!important;color:var(--k-blue);border:1px solid #c5d3ea;box-shadow:none}
.compact-list .search{gap:8px 10px;align-items:end}
.compact-list .search>label{flex:1 1 150px;min-width:130px;margin:0;font-size:1rem}
.compact-list .search>label:has(select){flex:0 1 190px}
.compact-list .search input:not([type=checkbox]),.compact-list .search>label select{height:40px;margin-top:3px;padding:6px 10px}
.compact-list .search>label select{appearance:none;-webkit-appearance:none;width:100%;padding-right:28px;background-image:linear-gradient(45deg,transparent 50%,#3d3d3a 50%),linear-gradient(135deg,#3d3d3a 50%,transparent 50%);background-position:calc(100% - 16px) 50%,calc(100% - 11px) 50%;background-size:5px 5px;background-repeat:no-repeat}
.compact-list .filter-checks>summary{display:flex;align-items:center;gap:5px;height:40px;padding:6px 12px}
.compact-list .search>a:not(.button){display:inline-flex;align-items:center;min-height:40px}
.compact-list .search>.list-add{margin-left:auto}
.compact-list .table th,.compact-list .table td{padding:7px 9px;vertical-align:middle}
.compact-list .table td{font-size:1rem}
.compact-list .table td.inv-num,.compact-list .table td.exp-num{font-size:1rem!important;font-weight:700}
.compact-list .k-pill,.compact-list .status-pill{padding:2px 10px;font-size:1rem;white-space:nowrap}
.compact-list .proofs-waiting{border:2px solid #e5383b!important}
.compact-list .proofs-waiting ul{display:flex;flex-wrap:wrap;gap:4px 28px;margin:6px 0 0;padding:0;list-style:none}
.compact-list .cost-cards{display:grid;gap:10px}
.compact-list .cost-cards .card{padding:10px 14px}
.compact-list .cost-cards .card strong{margin:0;font-size:1.2rem}
@media(min-width:761px) and (max-width:1500px){.compact-list .table th,.compact-list .table td{padding-left:5px;padding-right:5px}}
@media(max-width:760px){.compact-list>section{padding:12px}.compact-list .search>label,.compact-list .search>label:has(select){flex:1 1 calc(50% - 10px);min-width:0}.compact-list .search>label:first-child{flex-basis:100%}.compact-list .search>.filter-checks{flex:1 1 calc(50% - 10px)}.compact-list .search>.list-add{margin-left:0}
.compact-list .actions>a,.compact-list .actions>.button{flex:1 1 calc(50% - 8px);width:auto}
.compact-list .cost-cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
.compact-list th.exp-num,.compact-list .expense-list th.exp-num,.compact-list .table th.inv-num{white-space:normal}
.compact-list .cost-cards{margin:0!important}
.compact-list .cards{gap:10px}.compact-list .cards .card{padding:10px 14px}.compact-list .cards .card strong{margin-top:2px;font-size:1.25rem}
.compact-list section>.cards{margin:8px 0 0}
.compact-list h2 .notice{display:inline-block;margin:0 0 0 6px;padding:1px 10px;font-size:1rem}
.compact-list section>:not(:first-child):is(.search,ul,.actions){margin-top:8px}
.clamp-2{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
</style>`;

/**
 * Long lists show the newest rows first, the rest behind one button (Em, 2026-12-22: "build all").
 * Works without JavaScript. Put `before` right before the .table, `after` right after it,
 * and `rowClass(index)` on each row.
 */
export function showMore(id: string, total: number, limit: number, noun: string) {
  if (total <= limit) return { before: "", after: "", rowClass: () => "" };
  return {
    before: `<input id="${id}" class="show-more-box" type="checkbox" aria-label="Show all ${noun}"><style>.show-more-box{position:absolute;inline-size:1px;block-size:1px;opacity:0;margin:0}.show-more-box:not(:checked)~.table tr.show-more-row,.show-more-box:checked~.show-more .more,.show-more-box:not(:checked)~.show-more .less{display:none}.show-more-box:focus-visible~.show-more{outline:3px solid #0099cf;outline-offset:3px}.show-more{margin-top:10px;font-size:1rem;cursor:pointer}</style>`,
    after: `<label class="button show-more" for="${id}"><span class="more">Show ${total - limit} more ${noun}</span><span class="less">Show fewer ${noun}</span></label>`,
    rowClass: (index: number) => (index >= limit ? " show-more-row" : ""),
  };
}

/** Compact Add / Edit forms and record pages (Edit expense, Add customer, bookings, proofs): four short fields a row. */
export const compactFormCss = `<style>
.compact-form{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.compact-form>*{margin:0!important}
.compact-form section{padding:14px 16px;animation:none}
.compact-form h2{font-size:1.15rem!important;margin:0 0 6px}
.compact-form h3{font-size:1.06rem;margin:12px 0 4px}
.compact-form p{margin:0 0 8px}
.compact-form .grid{grid-template-columns:repeat(4,minmax(0,1fr))!important;gap:8px 12px!important}
.compact-form .grid>.wide{grid-column:span 2}
.compact-form .grid>:is(fieldset,.full,p.actions){grid-column:1/-1}
.compact-form :is(label,.grid label){font-size:1rem;font-weight:500;color:#3d3d3a}
.compact-form .grid :is(input:not([type=checkbox]):not([type=file]),select,textarea){min-height:38px;margin-top:3px;padding:6px 10px;font-size:1rem;font-weight:500;color:#141413}
.compact-form .grid textarea{height:64px;min-height:64px}
.compact-form .actions{gap:8px;margin:8px 0 0;align-items:center}
.compact-form :is(.actions>a,.actions>button,.button,form>button){min-height:40px;padding:7px 16px;font-size:1rem}
.compact-form .actions.booking-back{margin:0 0 10px}.compact-form .actions.booking-back>a{width:auto;flex:none}
.compact-form form+.notice{margin-top:10px}
.compact-form .proof-buttons button{min-height:40px;padding:7px 16px;font-size:1rem}
.compact-list .cards>.card{margin:0}
.compact-form .notice{margin:0 0 8px;padding:8px 12px}
.compact-form .booking-details{grid-template-columns:repeat(4,minmax(0,1fr));gap:4px 20px}
.compact-form .booking-details div{padding:4px 0}
.compact-form .booking-flags{margin:0 0 6px}
@media(max-width:1000px){.compact-form .grid{grid-template-columns:repeat(2,minmax(0,1fr))!important}}
@media(max-width:760px){.compact-form section{padding:12px}.compact-form .booking-details{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:480px){.compact-form .grid{grid-template-columns:minmax(0,1fr)!important}.compact-form .grid>.wide{grid-column:auto}}
</style>`;
