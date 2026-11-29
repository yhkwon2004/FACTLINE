import { AccountEntry, type EntrySearchParams } from "../presentation/components/AccountEntry";

export const metadata = { title: "이음로그 시작하기 · EUMLOG" };

export default async function Page({ searchParams }: { searchParams: EntrySearchParams }) {
  return <AccountEntry mode="welcome" params={await searchParams} />;
}
