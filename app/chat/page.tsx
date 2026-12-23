import { redirect } from "next/navigation";

// Short link to share: opens the home page with the chat assistant already open.
// Link tags (utm_…, ref) are carried over so we still know where the visitor came from.
export default async function ChatLink({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) if (typeof value === "string") query.set(key, value.slice(0, 300));
  query.set("chat", "1");
  redirect(`/?${query}`);
}
