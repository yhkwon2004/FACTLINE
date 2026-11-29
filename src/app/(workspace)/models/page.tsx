import { ModelStatus } from "../../../presentation/components/ModelStatus";
import { redirect } from "next/navigation";
import { currentSession } from "../../api/_utils";
export default async function Page() {
  if ((await currentSession())?.isGuest) redirect("/demo/training");
  return <ModelStatus />;
}
