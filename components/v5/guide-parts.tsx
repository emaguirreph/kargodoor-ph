import type { ReactNode } from "react";
import Link from "next/link";
import { MessengerLink } from "@/components/messenger-link";

/** Simple table that scrolls sideways inside its own box on a phone. */
export function GuideTable({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="gtable" role="region" aria-label={caption} tabIndex={0}>
      <table>
        <caption>{caption}</caption>
        <thead><tr>{head.map((cell) => <th scope="col" key={cell}>{cell}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>{row.map((cell, j) => (j === 0 ? <th scope="row" key={j}>{cell}</th> : <td key={j}>{cell}</td>))}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GuideFaq({ items }: { items: { q: string; a: ReactNode }[] }) {
  return (
    <div className="acc">
      {items.map((item) => (
        <details key={item.q}>
          <summary><span>{item.q}</span><span className="pl" aria-hidden="true">+</span></summary>
          <div className="ans"><p>{item.a}</p></div>
        </details>
      ))}
    </div>
  );
}

export function GuideCta({ title, body }: { title: string; body: string }) {
  return (
    <section className="band" aria-label={title}>
      <div className="wrap">
        <div className="cta rv">
          <h2>{title}</h2>
          <p>{body}</p>
          <div className="ctas">
            <MessengerLink className="btn btn-green glow" target="_blank" rel="noopener noreferrer">
              GET A QUOTE <span className="arr">→</span>
            </MessengerLink>
            <Link className="btn btn-line" href="/rates-calculator">CALCULATOR</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
