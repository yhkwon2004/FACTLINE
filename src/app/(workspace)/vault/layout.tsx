import { requireSession } from "../../api/_utils";
import { DeviceVaultProvider } from "../../../presentation/components/DeviceWorkspace";
export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireSession({ allowGuest: true });
  return (
    <DeviceVaultProvider key={user.userId} userId={user.userId} isGuest={user.isGuest}>
      {children}
    </DeviceVaultProvider>
  );
}
