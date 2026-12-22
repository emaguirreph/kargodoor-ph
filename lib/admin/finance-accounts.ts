import { bankAccountDetails, kargodoorBankAccounts, nihaoBankAccounts, nihaoPayableTo, type BankAccount } from "./bank-accounts";
import { esc, page } from "./ui";

const style = `<style>
.bank-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}
.bank-card h3{margin:0 0 4px;font-size:1.15rem}.bank-card .bank-number{font:700 1.3rem/1.3 ui-monospace,Menlo,monospace;letter-spacing:.03em;margin:12px 0 4px;overflow-wrap:anywhere}
.bank-card .actions{margin-top:14px;gap:10px}.bank-card .actions button{padding:8px 14px}
.bank-name{margin:0;font-weight:700}.bank-hidden{display:none}
</style>`;

function accountCard(account: BankAccount) {
  const numberId = `bank-number-${account.id}`;
  const detailsId = `bank-details-${account.id}`;
  return `<div class="card bank-card">
    <h3>${esc(account.bank)}</h3><p class="muted" style="margin:0">${esc(account.branch)}</p>
    <p class="bank-number" id="${numberId}">${esc(account.accountNumber)}</p>
    <p class="bank-name">${esc(account.accountName)}</p>
    <pre class="bank-hidden" id="${detailsId}">${esc(bankAccountDetails(account))}</pre>
    <div class="actions"><button type="button" data-copy-source="${numberId}">Copy number</button><button type="button" data-copy-source="${detailsId}">Copy all details</button></div>
  </div>`;
}

/**
 * Account numbers to copy, nothing else (Em, 2026-12-22). Balances and
 * activity are on the Money page, which also counts invoice payments.
 */
export function financeAccountsPage(user: string, canWrite = true) {
  return page("Account numbers", `${style}<script src="/admin-copy.js" defer></script>
    <section><h2>KargoDoor accounts</h2><p class="muted">Customers pay into these.</p>
    <div class="bank-cards">${kargodoorBankAccounts.map(accountCard).join("")}</div></section>
    <section><h2>Ni Hao accounts</h2><p class="muted">All payments are addressed to <strong>${esc(nihaoPayableTo)}</strong>.</p>
    <div class="bank-cards">${nihaoBankAccounts.map(accountCard).join("")}</div></section>`, user, 200, {}, canWrite);
}
