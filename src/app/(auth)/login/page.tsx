import { AccountEntry, type EntrySearchParams } from "../../../presentation/components/AccountEntry";

export const metadata = { title: "로그인 · EUMLOG" };

export default async function Page({ searchParams }: { searchParams: EntrySearchParams }) {
  return <AccountEntry mode="login" params={await searchParams} />;
}
