import { ProtectedRoute } from "@/components/auth/protected-route";
import { StatementImportScreen } from "@/screens";

export default function StatementImportsRoute() {
  return (
    <ProtectedRoute>
      <StatementImportScreen />
    </ProtectedRoute>
  );
}
