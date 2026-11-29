import { AccountEntry, type EntrySearchParams } from "../../../presentation/components/AccountEntry";

export const metadata = { title: "회원가입 · EUMLOG" };

export default async function Page({ searchParams }: { searchParams: EntrySearchParams }) {
  return <AccountEntry mode="register" params={await searchParams} />;
}
